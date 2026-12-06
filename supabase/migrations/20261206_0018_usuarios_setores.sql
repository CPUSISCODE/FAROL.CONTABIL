-- Setores do colaborador da contabilidade (fiscal, rh, financeiro). A carteira de clientes usa a coluna "clientes" (contab|cliente).
alter table public.usuarios add column if not exists setores text[];
