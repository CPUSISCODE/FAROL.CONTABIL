-- RH: ponto eletrônico (REP-P, Portaria MTP 671/2021) e gestão de colaboradores dos clientes.
-- Só a função "farol" (service role) lê e grava: RLS ligado e nada liberado para anon/authenticated.
-- Marcações originais nunca são alteradas nem apagadas: correções entram em rh_ajustes (tratamento de ponto).

-- empresa (cliente da contabilidade) que usa o RH
create table public.rh_empresas (
  id bigint generated always as identity primary key,
  contabilidade text not null, cliente text not null,
  contab_n text generated always as (public.normal(contabilidade)) stored,
  cliente_n text generated always as (public.normal(cliente)) stored,
  razao text not null default '', cnpj text not null default '', cei_caepf_cno text not null default '',
  ativo boolean not null default true,
  -- tolerância, geocerca (lat, lng, raio_m), exige_rosto, permite_pin, ...
  config jsonb not null default '{}'::jsonb,
  criado_em timestamptz not null default now(), atualizado_em timestamptz not null default now(),
  unique (contab_n, cliente_n)
);

-- escalas de trabalho
-- tipo: semanal (dias da semana fixos, ex. 5x2), ciclo (ex. 12x36: trabalha/folga em sequência a partir de data_base)
-- dias: 7 itens (0 = domingo ... 6 = sábado) { trabalha, e1, s1, e2, s2 } em "HH:MM"
create table public.rh_escalas (
  id bigint generated always as identity primary key,
  empresa_id bigint not null references public.rh_empresas(id) on delete cascade,
  nome text not null,
  tipo text not null default 'semanal' check (tipo in ('semanal', 'ciclo')),
  dias jsonb not null default '[]'::jsonb,
  ciclo jsonb not null default '{}'::jsonb,           -- { trabalho_h, folga_h, data_base, e1, s1, e2, s2 }
  regime_especial boolean not null default false,     -- previsto em acordo/convenção coletiva (ex. 12x36)
  base_legal text not null default '',
  tolerancia_min int not null default 5,
  ativo boolean not null default true,
  criado_em timestamptz not null default now(), atualizado_em timestamptz not null default now()
);
create index on public.rh_escalas (empresa_id);

-- colaboradores
create table public.rh_colaboradores (
  id bigint generated always as identity primary key,
  empresa_id bigint not null references public.rh_empresas(id) on delete cascade,
  nome text not null, cpf text not null, pis text not null default '',
  cargo text not null default '', admissao date, demissao date,
  celular text not null default '', email text not null default '',
  escala_id bigint references public.rh_escalas(id) on delete set null,
  login text unique,                                   -- para o app de ponto (padrão: CPF só com números)
  senha_hash text not null default '', trocar_senha boolean not null default true,
  pin_hash text not null default '',                   -- alternativa sem rosto
  aparelhos text[] not null default '{celular}',       -- celular, tablet, pc
  so_no_local boolean not null default true,           -- exige estar na geocerca da empresa
  externo boolean not null default false,              -- trabalho externo autorizado
  biometria text not null default 'pendente' check (biometria in ('pendente', 'cadastrado', 'recusou')),
  termo_lgpd_em timestamptz,
  ativo boolean not null default true,
  criado_em timestamptz not null default now(), atualizado_em timestamptz not null default now(),
  unique (empresa_id, cpf)
);
create index on public.rh_colaboradores (empresa_id);

-- modelo do rosto (vetor numérico, nunca a foto). Apagado no desligamento.
create table public.rh_biometria (
  colaborador_id bigint primary key references public.rh_colaboradores(id) on delete cascade,
  modelo real[] not null, versao text not null default '', criado_em timestamptz not null default now()
);

-- NSR: número sequencial de registro, por empresa
create table public.rh_nsr (empresa_id bigint primary key references public.rh_empresas(id) on delete cascade, ultimo bigint not null default 0);
create or replace function public.rh_proximo_nsr(p_empresa bigint) returns bigint language plpgsql set search_path = '' as $$
declare n bigint;
begin
  insert into public.rh_nsr (empresa_id, ultimo) values (p_empresa, 1)
  on conflict (empresa_id) do update set ultimo = public.rh_nsr.ultimo + 1
  returning ultimo into n;
  return n;
end $$;

-- marcações (imutáveis)
create table public.rh_marcacoes (
  id bigint generated always as identity primary key,
  empresa_id bigint not null references public.rh_empresas(id) on delete restrict,
  colaborador_id bigint not null references public.rh_colaboradores(id) on delete restrict,
  nsr bigint not null,
  data_hora timestamptz not null default now(),
  fuso text not null default '-0500',
  origem text not null default 'app' check (origem in ('app', 'tablet', 'pc', 'offline')),
  metodo text not null default 'rosto' check (metodo in ('rosto', 'pin')),
  lat double precision, lng double precision, precisao_m real, dist_m real,
  rosto_score real, prova_vida boolean not null default false,
  ip text not null default '', aparelho text not null default '',
  hash text not null,                                  -- encadeado com a marcação anterior da empresa (integridade)
  criado_em timestamptz not null default now(),
  unique (empresa_id, nsr)
);
create index on public.rh_marcacoes (colaborador_id, data_hora);
create index on public.rh_marcacoes (empresa_id, data_hora);
create or replace function public.rh_marcacao_imutavel() returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'Marcações de ponto não podem ser alteradas nem apagadas. Use um ajuste.'; end $$;
create trigger rh_marcacoes_imutavel before update or delete on public.rh_marcacoes for each row execute function public.rh_marcacao_imutavel();

-- tratamento de ponto: inclusões, desconsiderações, abonos, atestados, faltas justificadas
create table public.rh_ajustes (
  id bigint generated always as identity primary key,
  empresa_id bigint not null references public.rh_empresas(id) on delete cascade,
  colaborador_id bigint not null references public.rh_colaboradores(id) on delete cascade,
  data date not null,
  tipo text not null check (tipo in ('inclusao', 'desconsiderar', 'abono', 'atestado', 'falta_justificada', 'folga', 'ferias')),
  hora text, marcacao_id bigint references public.rh_marcacoes(id),
  minutos int,                                         -- para abono parcial
  motivo text not null default '', anexo text not null default '',
  status text not null default 'pendente' check (status in ('pendente', 'aprovado', 'recusado')),
  pedido_por text not null default '', decidido_por text not null default '', decidido_em timestamptz,
  criado_em timestamptz not null default now()
);
create index on public.rh_ajustes (colaborador_id, data);

-- feriados (empresa_id nulo = vale para todas)
create table public.rh_feriados (
  id bigint generated always as identity primary key,
  empresa_id bigint references public.rh_empresas(id) on delete cascade,
  data date not null, nome text not null
);
create unique index on public.rh_feriados (coalesce(empresa_id, 0), data);

-- fechamento do mês (trava o período)
create table public.rh_fechamentos (
  empresa_id bigint not null references public.rh_empresas(id) on delete cascade,
  mes text not null check (mes ~ '^\d{4}-\d{2}$'),
  status text not null default 'aberto' check (status in ('aberto', 'conferido', 'aprovado', 'enviado')),
  dados jsonb not null default '{}'::jsonb,
  conferido_por text not null default '', aprovado_por text not null default '', enviado_por text not null default '',
  atualizado_em timestamptz not null default now(),
  primary key (empresa_id, mes)
);

-- segurança: só a função (service role) acessa
do $$ declare t text; begin
  foreach t in array array['rh_empresas','rh_escalas','rh_colaboradores','rh_biometria','rh_nsr','rh_marcacoes','rh_ajustes','rh_feriados','rh_fechamentos'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;
revoke execute on function public.rh_proximo_nsr(bigint) from anon, authenticated, public;
revoke execute on function public.rh_marcacao_imutavel() from anon, authenticated, public;

-- feriados nacionais de 2026 e 2027 (Lei 662/1949, Lei 6.802/1980, Lei 14.759/2023)
insert into public.rh_feriados (empresa_id, data, nome) values
  (null, '2026-01-01', 'Confraternização Universal'), (null, '2026-04-03', 'Sexta-feira Santa'), (null, '2026-04-21', 'Tiradentes'),
  (null, '2026-05-01', 'Dia do Trabalho'), (null, '2026-09-07', 'Independência'), (null, '2026-10-12', 'Nossa Senhora Aparecida'),
  (null, '2026-11-02', 'Finados'), (null, '2026-11-15', 'Proclamação da República'), (null, '2026-11-20', 'Dia Nacional de Zumbi e da Consciência Negra'),
  (null, '2026-12-25', 'Natal'),
  (null, '2027-01-01', 'Confraternização Universal'), (null, '2027-03-26', 'Sexta-feira Santa'), (null, '2027-04-21', 'Tiradentes'),
  (null, '2027-05-01', 'Dia do Trabalho'), (null, '2027-09-07', 'Independência'), (null, '2027-10-12', 'Nossa Senhora Aparecida'),
  (null, '2027-11-02', 'Finados'), (null, '2027-11-15', 'Proclamação da República'), (null, '2027-11-20', 'Dia Nacional de Zumbi e da Consciência Negra'),
  (null, '2027-12-25', 'Natal');
