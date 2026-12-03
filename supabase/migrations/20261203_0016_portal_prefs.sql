-- Preferências do portal guardadas no banco (nada fica no navegador).
-- dono = 'u:<login>' (do usuário) ou 'c:<contab>|<cliente>|<subpasta>' (do cliente, ex.: RBT12 informada).
create table if not exists public.portal_prefs (
  dono text not null,
  chave text not null,
  valor jsonb,
  atualizado_em timestamptz not null default now(),
  atualizado_por text,
  primary key (dono, chave)
);
alter table public.portal_prefs enable row level security;
