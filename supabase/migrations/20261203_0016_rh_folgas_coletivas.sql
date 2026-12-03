-- dias sem expediente da empresa: feriado (estadual/municipal) ou folga coletiva (a empresa não abre e o dia conta como folga da semana)
alter table public.rh_feriados add column if not exists tipo text not null default 'feriado' check (tipo in ('feriado', 'folga_coletiva'));
alter table public.rh_feriados add column if not exists criado_por text not null default '';
alter table public.rh_feriados add column if not exists criado_em timestamptz not null default now();
