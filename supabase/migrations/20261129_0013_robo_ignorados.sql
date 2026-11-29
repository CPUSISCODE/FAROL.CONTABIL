-- Clientes que o Robô do Avante deve pular (marcados no portal pela equipe CPUSIS).
create table if not exists public.robo_ignorados (
  contab_n text not null, cliente_n text not null, subpasta_n text not null default '',
  contabilidade text, cliente text, subpasta text,
  obs text, por text not null, em timestamptz not null default now(),
  primary key (contab_n, cliente_n, subpasta_n)
);
alter table public.robo_ignorados enable row level security;
revoke all on public.robo_ignorados from anon, authenticated;
