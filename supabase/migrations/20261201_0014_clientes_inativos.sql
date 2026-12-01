-- clientes desativados pela CPUSIS: somem de todas as telas do portal até serem reativados (os dados continuam guardados)
create table if not exists clientes_inativos (contab_n text not null, cliente_n text not null, contabilidade text not null, cliente text not null, motivo text, por text, em timestamptz default now(), primary key (contab_n, cliente_n));
alter table clientes_inativos enable row level security; revoke all on clientes_inativos from anon, authenticated;
