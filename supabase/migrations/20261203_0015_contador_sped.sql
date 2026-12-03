-- Dados do contador para o SPED Fiscal (registro 0100), um por contabilidade.
-- Só a função farol (service role) lê e grava: RLS ligado, sem políticas.
create table if not exists public.contador_sped (
  contab_n text primary key,
  contabilidade text not null,
  dados jsonb not null default '{}'::jsonb,
  atualizado_em timestamptz not null default now(),
  atualizado_por text
);
alter table public.contador_sped enable row level security;
