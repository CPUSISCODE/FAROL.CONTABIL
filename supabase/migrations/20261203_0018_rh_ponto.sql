-- Farol Ponto: sessões do colaborador, registro de marcação (NSR + hash encadeado),
-- protocolo e histórico imutável das solicitações de ajuste, anexos (atestados) no Storage.

-- sessões do app de ponto (guarda só o hash do token)
create table if not exists public.rh_sessoes (
  token_hash text primary key,
  colaborador_id bigint not null references public.rh_colaboradores(id) on delete cascade,
  criado_em timestamptz not null default now(),
  expira_em timestamptz not null,
  visto_em timestamptz not null default now(),
  ip text not null default '', agente text not null default ''
);
create index if not exists rh_sessoes_colab on public.rh_sessoes (colaborador_id);

-- PIN para quem recusou a biometria
alter table public.rh_colaboradores add column if not exists pin_em timestamptz;

-- registra uma marcação: NSR sequencial por empresa e hash encadeado com a marcação anterior da empresa
create or replace function public.rh_registrar_marcacao(
  p_empresa bigint, p_colab bigint, p_origem text, p_metodo text,
  p_lat double precision, p_lng double precision, p_precisao real, p_dist real,
  p_score real, p_prova boolean, p_ip text, p_aparelho text
) returns public.rh_marcacoes language plpgsql set search_path = '' as $$
declare n bigint; ant text; agora timestamptz := date_trunc('second', now()); r public.rh_marcacoes;
begin
  n := public.rh_proximo_nsr(p_empresa);    -- trava a linha da empresa em rh_nsr até o fim da transação
  select m.hash into ant from public.rh_marcacoes m where m.empresa_id = p_empresa order by m.nsr desc limit 1;
  insert into public.rh_marcacoes (empresa_id, colaborador_id, nsr, data_hora, origem, metodo, lat, lng, precisao_m, dist_m, rosto_score, prova_vida, ip, aparelho, hash)
  values (p_empresa, p_colab, n, agora, p_origem, p_metodo, p_lat, p_lng, p_precisao, p_dist, p_score, coalesce(p_prova, false), coalesce(p_ip, ''), coalesce(p_aparelho, ''),
          encode(sha256(convert_to(coalesce(ant, '') || '|' || n || '|' || p_empresa || '|' || p_colab || '|' || to_char(agora at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'UTF8')), 'hex'))
  returning * into r;
  return r;
end $$;
revoke execute on function public.rh_registrar_marcacao(bigint, bigint, text, text, double precision, double precision, real, real, real, boolean, text, text) from anon, authenticated, public;

-- solicitações de ajuste: protocolo, período (atestado de vários dias), anexo, origem, observação do gestor, cancelamento
create sequence if not exists public.rh_protocolo_seq;
alter table public.rh_ajustes add column if not exists protocolo text unique;
alter table public.rh_ajustes add column if not exists data_fim date;
alter table public.rh_ajustes add column if not exists anexo_nome text not null default '';
alter table public.rh_ajustes add column if not exists anexo_tipo text not null default '';
alter table public.rh_ajustes add column if not exists anexo_hash text not null default '';
alter table public.rh_ajustes add column if not exists origem text not null default 'gestor' check (origem in ('colaborador', 'gestor'));
alter table public.rh_ajustes add column if not exists observacao_gestor text not null default '';
alter table public.rh_ajustes add column if not exists ip text not null default '';
alter table public.rh_ajustes drop constraint if exists rh_ajustes_status_check;
alter table public.rh_ajustes add constraint rh_ajustes_status_check check (status in ('pendente', 'aprovado', 'recusado', 'cancelado'));
create or replace function public.rh_ajuste_protocolo() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.protocolo is null then
    new.protocolo := 'AJ' || to_char(now() at time zone 'America/Rio_Branco', 'YYYY') || '-' || lpad(nextval('public.rh_protocolo_seq')::text, 6, '0');
  end if;
  return new;
end $$;
drop trigger if exists rh_ajustes_protocolo on public.rh_ajustes;
create trigger rh_ajustes_protocolo before insert on public.rh_ajustes for each row execute function public.rh_ajuste_protocolo();

-- histórico imutável de cada solicitação (para fiscalização e Justiça do Trabalho)
create table if not exists public.rh_ajustes_log (
  id bigint generated always as identity primary key,
  ajuste_id bigint not null references public.rh_ajustes(id) on delete restrict,
  protocolo text not null,
  evento text not null,                       -- criado, aprovado, recusado, cancelado
  por text not null default '',
  em timestamptz not null default now(),
  detalhe jsonb not null default '{}'::jsonb
);
create index if not exists rh_ajustes_log_aj on public.rh_ajustes_log (ajuste_id);
create or replace function public.rh_imutavel() returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'Registro do histórico do ponto não pode ser alterado nem apagado.'; end $$;
drop trigger if exists rh_ajustes_log_imutavel on public.rh_ajustes_log;
create trigger rh_ajustes_log_imutavel before update or delete on public.rh_ajustes_log for each row execute function public.rh_imutavel();

-- a solicitação: nunca apagada; depois de criada só muda a decisão (pendente -> aprovado/recusado/cancelado), uma única vez
create or replace function public.rh_ajuste_guarda() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'Solicitações de ajuste não podem ser apagadas.'; end if;
  if tg_op = 'UPDATE' then
    if old.status <> 'pendente' then raise exception 'Solicitação % já foi decidida (%).', old.protocolo, old.status; end if;
    if (new.empresa_id, new.colaborador_id, new.data, new.data_fim, new.tipo, new.hora, new.marcacao_id, new.minutos, new.motivo, new.anexo, new.anexo_hash, new.protocolo, new.criado_em, new.pedido_por)
       is distinct from (old.empresa_id, old.colaborador_id, old.data, old.data_fim, old.tipo, old.hora, old.marcacao_id, old.minutos, old.motivo, old.anexo, old.anexo_hash, old.protocolo, old.criado_em, old.pedido_por)
    then raise exception 'Só a decisão da solicitação % pode mudar.', old.protocolo; end if;
  end if;
  return new;
end $$;
drop trigger if exists rh_ajustes_guarda on public.rh_ajustes;
create trigger rh_ajustes_guarda before update or delete on public.rh_ajustes for each row execute function public.rh_ajuste_guarda();
create or replace function public.rh_ajuste_log() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.rh_ajustes_log (ajuste_id, protocolo, evento, por, detalhe)
    values (new.id, new.protocolo, 'criado', new.pedido_por, jsonb_build_object('tipo', new.tipo, 'data', new.data, 'data_fim', new.data_fim, 'hora', new.hora, 'motivo', new.motivo,
            'anexo', new.anexo_nome, 'anexo_sha256', new.anexo_hash, 'origem', new.origem, 'status', new.status, 'ip', new.ip));
  elsif new.status is distinct from old.status then
    insert into public.rh_ajustes_log (ajuste_id, protocolo, evento, por, detalhe)
    values (new.id, new.protocolo, new.status, new.decidido_por, jsonb_build_object('observacao', new.observacao_gestor, 'decidido_em', new.decidido_em));
  end if;
  return null;
end $$;
drop trigger if exists rh_ajustes_log_ins on public.rh_ajustes;
create trigger rh_ajustes_log_ins after insert or update on public.rh_ajustes for each row execute function public.rh_ajuste_log();

do $$ declare t text; begin
  foreach t in array array['rh_sessoes','rh_ajustes_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;
revoke execute on function public.rh_ajuste_protocolo() from anon, authenticated, public;
revoke execute on function public.rh_imutavel() from anon, authenticated, public;
revoke execute on function public.rh_ajuste_guarda() from anon, authenticated, public;
revoke execute on function public.rh_ajuste_log() from anon, authenticated, public;

-- anexos (atestados e comprovantes): bucket privado, só a função acessa
insert into storage.buckets (id, name, public, file_size_limit) values ('rh-anexos', 'rh-anexos', false, 5242880) on conflict (id) do nothing;
