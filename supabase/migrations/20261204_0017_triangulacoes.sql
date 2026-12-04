-- Triangulação (relatórios da Sefaz × XML do portal × SPED): guarda só o resultado de cada conferência.
-- dono = 'c:<contab>|<cliente>|<subpasta>' (mesma chave das preferências do cliente).
create table if not exists public.triangulacoes (
  id bigint generated always as identity primary key,
  dono text not null,
  mes text not null,
  resultado jsonb not null,
  criado_por text not null,
  criado_em timestamptz not null default now()
);
create index if not exists triangulacoes_dono_mes on public.triangulacoes (dono, mes, criado_em desc);
alter table public.triangulacoes enable row level security;
