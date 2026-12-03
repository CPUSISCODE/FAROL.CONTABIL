import { fakeDb } from './rh_fakedb.ts';
import { criarRh } from '../../supabase/functions/farol/rh.ts';
import { criarPonto } from '../../supabase/functions/farol/ponto.ts';
import { fmtH, jornadaDia, cfgHoras } from '../../supabase/functions/farol/horas.ts';
const A = { trabalha: true, e1: '06:30', s1: '10:00', e2: '12:00', s2: '16:54' }, F = { trabalha: false };
const tab: any = {
  rh_empresas: [{ id: 2, cliente: 'MERCANTIL', razao: 'L. S. VASCONCELOS COSTA LTDA', cnpj: '30.778.431/0001-44', contabilidade: 'ELO',
    config: { inicio_ponto: '2026-11-01', horas: { regime: 'hora_extra', banco: { acordo: 'individual', inicio: '2026-11-01', meses: 6 } } } }],
  rh_escalas: [{ id: 1, empresa_id: 2, nome: 'Caixa', tipo: 'semanal', dias: [A, F, F, A, A, A, A] }],
  rh_colaboradores: [
    { id: 1, empresa_id: 2, nome: 'Felipe', sobrenome: 'Silva', cpf: '52998224725', ativo: true, escala_id: 1, admissao: '2025-01-01', login: '52998224725', senha_hash: 'S:x@1234', trocar_senha: false, acesso_ponto: true, biometria: 'recusou', pin_hash: 'S:2580' },
    { id: 2, empresa_id: 2, nome: 'Rafaela', sobrenome: '', cpf: '11144477735', ativo: true, escala_id: 1, admissao: '2025-01-01', regime_horas: 'banco_horas', login: '11144477735', senha_hash: 'S:x@1234', trocar_senha: false, acesso_ponto: true, biometria: 'recusou', pin_hash: 'S:2580' }],
  rh_marcacoes: [], rh_ajustes: [], rh_feriados: [{ id: 1, empresa_id: null, data: '2026-11-15', nome: 'Proclamação da República', tipo: 'feriado' }, { id: 2, empresa_id: null, data: '2026-11-20', nome: 'Consciência Negra', tipo: 'feriado' }],
  rh_fechamentos: [], rh_banco_horas: [], unidades: [], xml_resumo: [], rh_sessoes: [], rh_biometria: [],
};
let id = 1;
const bate = (c: number, d: string, hs: string[]) => hs.forEach((h) => tab.rh_marcacoes.push({ id: id++, empresa_id: 2, colaborador_id: c, nsr: id, data_hora: new Date(Date.parse('2026-11-' + d + 'T' + h + ':00Z') + 5 * 3600e3).toISOString() }));
const ESC = ['06:30', '10:00', '12:00', '16:54'];
// todos os dias de trabalho de novembro com a batida exata, menos os casos de teste
const dow = (d: number) => new Date(Date.UTC(2026, 10, d)).getUTCDay();
for (const c of [1, 2]) for (let d = 1; d <= 30; d++) {
  const dd = String(d).padStart(2, '0');
  if (dow(d) === 1 || dow(d) === 2 || d === 15 || d === 20) continue;           // folgas (seg, ter) e feriados
  if (c === 1 && [1, 4, 5, 6, 7, 8].includes(d)) continue;
  if (c === 2 && [4, 5, 6, 12].includes(d)) continue;
  bate(c, dd, ESC);
}
bate(1, '01', ['08:00', '11:30', '13:30', '18:24']);   // horário diferente, mesma jornada e intervalo de 2 h -> ok
bate(1, '04', ['06:30', '10:00', '11:00', '16:54']);   // intervalo de 1 h -> 1h de extra + alerta
bate(1, '05', ['06:30', '10:00', '12:00', '18:00']);   // 9h30 -> 1:06 extra
bate(1, '06', ['06:30', '10:00', '12:00', '16:30']);   // 8h -> débito 0:24
bate(1, '07', ['06:35', '10:00', '12:00', '16:53']);   // dentro da tolerância
bate(1, '10', ['08:00', '12:00']);                     // terça = folga: trabalhou 4h sem compensar -> 100%
// dia 08 (domingo) sem batida -> falta (pendência)
bate(2, '04', ['06:30', '10:00', '12:00', '18:54']);   // banco: +2h
bate(2, '05', ['06:30', '10:00', '12:00', '18:54']);   // +2h
bate(2, '06', ['06:30', '10:00', '12:00', '15:54']);   // -1h
tab.rh_ajustes.push({ id: 1, empresa_id: 2, colaborador_id: 2, tipo: 'folga', data: '2026-11-12', data_fim: '2026-11-12', status: 'aprovado', protocolo: 'AJ2026-000001', decidido_em: '2026-11-11T12:00:00Z' });
const R = criarRh({ db: fakeDb(tab) as any, sessao: async () => ({ login: 'jose' }), perfilDe: () => 'admin', logAcesso: async () => {}, normal: (x: string) => x.toLowerCase(), inativos: async () => new Set() } as any);
const tenta = async (t: string, f: () => Promise<any>) => { try { await f(); console.log('  ', t, '-> ACEITOU'); } catch (e) { console.log('  ', t, '->', (e as Error).message); } };

// jornada isolada
const cfg = cfgHoras({});
const j = (ef: string[], prev: any = A, extra: any = {}) => { const r = jornadaDia({ previsto: prev, efetivas: ef, status: 'ok', tipicoMin: 504, troca: false, cfg, ...extra }); return fmtH(r.trabalhado) + ' ex ' + fmtH(r.extra) + ' ex100 ' + fmtH(r.extraDescanso) + ' deb ' + fmtH(r.debito) + ' ' + r.alertas.join(' | '); };
console.log('flex 08:00:', j(['08:00', '11:30', '13:30', '18:24']));
console.log('interv 1h:', j(['06:30', '10:00', '11:00', '16:54']));
console.log('sem interv:', j(['06:30', '15:00'], A, { status: 'incompleto' }));
console.log('interv 3h:', j(['06:30', '10:00', '13:00', '17:54']));

const P = await R.portalRhPontoMes('t', 2, '2026-11');
for (const c of P.colaboradores) console.log('mês', c.nome, c.regime, 'prev', fmtH(c.tot.previsto), 'trab', fmtH(c.tot.trabalhado), 'extra', fmtH(c.tot.extra), 'deb', fmtH(c.tot.debito), 'pend', c.pendentes, 'alertas', c.tot.alertas);
const F1 = await R.portalRhFechamento('t', 2, '2026-11');
console.log('prévia fechado?', F1.fechado, 'pendências', F1.previa.pendencias);
for (const c of F1.previa.colaboradores) { console.log(' ', c.nome, c.regime, JSON.stringify(c.lancamentos.map((l: any) => l.evento + ' = ' + l.quantidade))); if (c.banco) console.log('    banco', JSON.stringify(c.banco)); for (const p of c.pendencias) console.log('    pend', p.data, p.status, '->', p.tratamento); }
await tenta('fechar sem confirmar', () => R.portalRhFecharMes('t', 2, '2026-11', false));
await tenta('fechar dezembro (não terminou)', () => R.portalRhFecharMes('t', 2, '2026-12', true));
const fx = await R.portalRhFecharMes('t', 2, '2026-11', true); console.log('fechou:', fx.pendencias, 'pendências, hash', fx.hash.slice(0, 12));
console.log('banco (ledger):', tab.rh_banco_horas.map((l: any) => l.colaborador_id + ' ' + l.tipo + ' ' + fmtH(l.minutos, true)).join(' · '));
await tenta('fechar de novo', () => R.portalRhFecharMes('t', 2, '2026-11', true));
const F2 = await R.portalRhFechamento('t', 2, '2026-11'); console.log('depois: fechado?', F2.fechado, 'por', F2.fechado_por);
const B = await R.portalRhBanco('t', 2); console.log('banco painel:', JSON.stringify(B.colaboradores), 'período', JSON.stringify(B.periodo));
await R.portalRhBancoAjuste('t', 2, 90, 'Saldo trazido do sistema anterior');
console.log('extrato:', (await R.portalRhBancoExtrato('t', 2)).lancamentos.map((l: any) => l.tipo + ' ' + fmtH(l.minutos, true)).join(', '));
await tenta('reabrir sem motivo', () => R.portalRhReabrirMes('t', 2, '2026-11', ''));
await R.portalRhReabrirMes('t', 2, '2026-11', 'Atestado entregue depois');
console.log('após reabrir:', tab.rh_fechamentos[0].status, 'ledger:', tab.rh_banco_horas.map((l: any) => l.tipo + ' ' + fmtH(l.minutos, true)).join(', '));
await tenta('config banco individual 8 meses', () => R.portalRhSalvarHoras('t', 2, { regime: 'banco_horas', he_util: 50, he_descanso: 100, banco: { acordo: 'individual', inicio: '2026-11-01', meses: 8 } }));
await tenta('config hora extra 40%', () => R.portalRhSalvarHoras('t', 2, { regime: 'hora_extra', he_util: 40, he_descanso: 100 }));
console.log('config ok:', JSON.stringify(await R.portalRhSalvarHoras('t', 2, { regime: 'hora_extra', he_util: 60, he_descanso: 100, tolerancia_dia: 10, banco: { acordo: 'coletivo', inicio: '2026-11-01', meses: 12 } })));
// app do colaborador: resumo do banco
(globalThis as any).AGORA = undefined;
const PO = criarPonto({ db: fakeDb(tab) as any, novoHash: async (s: string) => 'S:' + s, confereSenha: async (g: string, s: string) => ({ ok: g === 'S:' + s, refazer: false }), logAcesso: async () => {}, ip: () => '', agente: () => '' });
const L: any = (await PO.rodar({ fn: 'pontoLogin', args: ['11144477735', 'x@1234'] })) as any;
const E: any = await PO.rodar({ fn: 'pontoEspelho', args: [L.r.token, '2026-11'] });
console.log('app espelho:', E.ok, JSON.stringify(E.r.horas), E.r.dias.slice(3, 6).map((d: any) => d.data.slice(8) + ' ' + fmtH(d.horas.trabalhado) + ' +' + fmtH(d.horas.extra) + ' -' + fmtH(d.horas.debito)).join(' | '));
const H: any = await PO.rodar({ fn: 'pontoHoje', args: [L.r.token] });
console.log('app hoje:', H.ok, JSON.stringify(H.r.horas));
const P2 = await R.portalRhPontoMes('t', 2, '2026-11');
for (const c of P2.colaboradores) for (const d of c.dias) for (const a of d.jornada.alertas) console.log('alerta', c.nome, d.data, a);
// ---- solicitações em lote e avisos
tab.usuarios = [{ login: 'jose', nome: 'José', perfil: 'admin', ativo: true }, { login: 'ana', nome: 'Ana', perfil: 'cpusis', ativo: true }];
for (let i = 0; i < 3; i++) tab.rh_ajustes.push({ id: 50 + i, empresa_id: 2, colaborador_id: 1, tipo: 'inclusao', data: '2026-11-0' + (i + 1), hora: '16:54', status: 'pendente', protocolo: 'AJ2026-00005' + i, criado_em: '2026-12-01T12:00:00Z', motivo: 'esqueci' });
console.log('avisos:', JSON.stringify(await R.portalRhAvisos('t')));
await tenta('responsável inválido', () => R.portalRhSalvarEmpresa('t', 2, { responsavel: 'fulano' }));
await R.portalRhSalvarEmpresa('t', 2, { responsavel: 'ana' });
console.log('avisos com ana responsável:', JSON.stringify(await R.portalRhAvisos('t')), 'horas preservadas:', !!tab.rh_empresas[0].config.horas);
await tenta('recusar em lote sem motivo', () => R.portalRhDecidirVarios('t', [50, 51], false, ''));
console.log('lote:', JSON.stringify(await R.portalRhDecidirVarios('t', [50, 51, 52, 1], true, '')));
console.log('status:', tab.rh_ajustes.filter((a: any) => a.id >= 50).map((a: any) => a.protocolo + ' ' + a.status + ' ' + a.observacao_gestor).join(' | '));
console.log('lista empresas:', (await R.portalRhEmpresas('t')).empresas.map((e: any) => e.cliente + ' aguardando=' + e.aguardando + ' resp=' + e.responsavel).join(', '));
