-- RH: hora extra x banco de horas, fechamento do mês e banco de horas (lançamentos imutáveis)
-- regime do colaborador: nulo = segue a configuração da empresa (rh_empresas.config.horas)
alter table public.rh_colaboradores add column if not exists regime_horas text check (regime_horas in ('hora_extra', 'banco_horas'));

-- fechamento do mês: fechado (com a "foto" dos lançamentos em dados) ou reaberto pelo administrador
alter table public.rh_fechamentos drop constraint if exists rh_fechamentos_status_check;
alter table public.rh_fechamentos add constraint rh_fechamentos_status_check check (status in ('aberto', 'conferido', 'aprovado', 'enviado', 'fechado', 'reaberto'));
alter table public.rh_fechamentos add column if not exists fechado_por text not null default '';
alter table public.rh_fechamentos add column if not exists fechado_em timestamptz;
alter table public.rh_fechamentos add column if not exists pendencias int not null default 0;
alter table public.rh_fechamentos add column if not exists hash text not null default '';
alter table public.rh_fechamentos add column if not exists historico jsonb not null default '[]'::jsonb;

-- banco de horas: extrato de lançamentos; nunca alterado nem apagado (reabertura de mês = lançamento de estorno)
create table if not exists public.rh_banco_horas (
  id bigint generated always as identity primary key,
  empresa_id bigint not null references public.rh_empresas(id) on delete cascade,
  colaborador_id bigint not null references public.rh_colaboradores(id) on delete cascade,
  competencia text not null check (competencia ~ '^\d{4}-\d{2}$'),
  tipo text not null check (tipo in ('credito', 'debito', 'pagamento', 'desconto', 'perdao', 'ajuste', 'estorno')),
  minutos int not null,
  descricao text not null default '',
  criado_por text not null default '',
  criado_em timestamptz not null default now()
);
create index if not exists rh_banco_horas_colab on public.rh_banco_horas (colaborador_id, competencia);
drop trigger if exists rh_banco_horas_imutavel on public.rh_banco_horas;
create trigger rh_banco_horas_imutavel before update or delete on public.rh_banco_horas for each row execute function public.rh_imutavel();
alter table public.rh_banco_horas enable row level security;
revoke all on public.rh_banco_horas from anon, authenticated;
