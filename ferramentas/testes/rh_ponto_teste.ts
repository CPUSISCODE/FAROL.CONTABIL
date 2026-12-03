import { criarPonto } from '../../supabase/functions/farol/ponto.ts';
import { fakeDb } from './rh_fakedb.ts';
import { criarRh } from '../../supabase/functions/farol/rh.ts';
const TA = { trabalha: true, e1: '09:06', s1: '13:00', e2: '15:00', s2: '19:30' }, F = { trabalha: false };
const hoje = new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
const add = (d: string, n: number) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const tab: any = {
  rh_empresas: [{ id: 2, contabilidade: 'ELO', cliente: 'MERCANTIL', razao: 'L. S. VASCONCELOS COSTA LTDA', cnpj: '30.778.431/0001-44', config: { exige_rosto: true, permite_pin: true, geocerca: { lat: -10.65, lng: -68.5, raio_m: 100 }, endereco: 'Rua X' } }],
  rh_escalas: [{ id: 1, empresa_id: 2, nome: 'Caixa · João', tipo: 'semanal', dias: [TA, TA, TA, TA, TA, TA, TA] }],
  rh_colaboradores: [{ id: 3, empresa_id: 2, nome: 'João', sobrenome: 'Lopes', cpf: '52998224725', login: '52998224725', senha_hash: 'S:kmrta@47', trocar_senha: true, ativo: true, acesso_ponto: true, biometria: 'pendente', escala_id: 1, so_no_local: true, externo: false, inicio_ponto: add(hoje, -5), admissao: add(hoje, -30) }],
  rh_sessoes: [], rh_biometria: [], rh_marcacoes: [], rh_ajustes: [], rh_feriados: [],
};
// batidas de dias anteriores: há 3 dias fez 3 batidas; há 2 dias nenhuma; ontem 4
const em = (d: string, h: string) => new Date(Date.parse(d + 'T' + h + ':00Z') + 5 * 3600e3).toISOString();
let id = 100; const pb = (d: string, h: string) => tab.rh_marcacoes.push({ id: id++, empresa_id: 2, colaborador_id: 3, nsr: id, data_hora: em(d, h), hash: 'x' });
pb(add(hoje, -3), '09:05'); pb(add(hoje, -3), '13:01'); pb(add(hoje, -3), '15:02');
['09:04', '13:00', '15:00', '19:31'].forEach((h) => pb(add(hoje, -1), h));
const P = criarPonto({ db: fakeDb(tab) as any, novoHash: async (s: string) => 'S:' + s, confereSenha: async (g: string, s: string) => ({ ok: g === 'S:' + s, refazer: false }), logAcesso: async () => {}, ip: () => '1.2.3.4', agente: () => 'teste' });
const run = async (fn: string, ...args: any[]) => { const r: any = await P.rodar({ fn, args }); if (!r.ok) throw new Error(r.erro); return r.r; };
const tenta = async (t: string, f: () => Promise<any>) => { try { await f(); console.log('  ', t, '-> ACEITOU'); } catch (e) { console.log('  ', t, '->', (e as Error).message); } };
console.log('login errado:', (await P.rodar({ fn: 'pontoLogin', args: ['529.982.247-25', 'errada'] }) as any).r.erro);
const L = await run('pontoLogin', '529.982.247-25', 'kmrta@47', 'teste'); const T = L.token; console.log('login ok, etapa:', L.perfil.etapa);
await tenta('senha fraca', () => run('pontoTrocarSenha', T, 'kmrta@47', 'abc123'));
console.log('etapa após senha:', (await run('pontoTrocarSenha', T, 'kmrta@47', 'Joao@2026')).etapa);
await tenta('bater antes do rosto', () => run('pontoBater', T, {}));
console.log('etapa após termo:', (await run('pontoAceitarTermo', T, true)).etapa);
const v = Array.from({ length: 128 }, (_, i) => Math.sin(i) * 0.1);
await tenta('rosto com amostras diferentes', () => run('pontoCadastrarRosto', T, [v, v.map((x) => -x), v]));
console.log('etapa após rosto:', (await run('pontoCadastrarRosto', T, [v, v.map((x) => x + 0.005), v])).etapa);
await tenta('fora da loja', () => run('pontoBater', T, { rosto: v, prova_vida: true, lat: -10.66, lng: -68.5, precisao: 10 }));
await tenta('sem prova de vida', () => run('pontoBater', T, { rosto: v, prova_vida: false, lat: -10.65, lng: -68.5 }));
await tenta('outro rosto', () => run('pontoBater', T, { rosto: v.map((x) => x + 0.08), prova_vida: true, lat: -10.65, lng: -68.5 }));
const c1 = await run('pontoBater', T, { rosto: v.map((x) => x + 0.01), prova_vida: true, lat: -10.6503, lng: -68.5002, precisao: 12 });
console.log('BATEU:', c1.titulo, 'NSR', c1.nsr, c1.empregador, c1.cnpj, c1.trabalhador, c1.data, c1.hora);
await tenta('bater de novo em seguida', () => run('pontoBater', T, { rosto: v, prova_vida: true, lat: -10.65, lng: -68.5 }));
const H = await run('pontoHoje', T);
console.log('hoje: batidas', H.batidasHoje.length, 'próxima:', H.proxima, '| pendências:', H.pendencias.map((p: any) => p.data.slice(5) + ' ' + p.status + ' — ' + p.msg).join(' || '));
const s1 = await run('pontoSolicitar', T, { tipo: 'inclusao', data: add(hoje, -3), hora: '19:30', motivo: 'Esqueci de bater a saída' });
const fotoB64 = btoa('fakejpg'); const s2 = await run('pontoSolicitar', T, { tipo: 'atestado', data: add(hoje, -2), data_fim: add(hoje, -2), motivo: 'Acidente, atestado de 1 dia', anexo: { nome: 'atestado.jpg', tipo: 'image/jpeg', base64: fotoB64 } });
await tenta('atestado sem anexo', () => run('pontoSolicitar', T, { tipo: 'atestado', data: add(hoje, -2), motivo: 'sem anexo aqui' }));
console.log('solicitações:', s1.protocolo, s1.status, '|', s2.protocolo, s2.anexo);
const H2 = await run('pontoHoje', T);
console.log('pendências agora:', H2.pendencias.map((p: any) => p.data.slice(5) + ' ' + p.status).join(', '));
// gestor aprova as duas (direto no banco falso)
const R = criarRh({ db: fakeDb(tab) as any, sessao: async () => ({ login: 'jose' }), perfilDe: () => 'admin', logAcesso: async () => {}, normal: (x: string) => x.toLowerCase() } as any);
const lista = await R.portalRhSolicitacoes('t', 2, 'pendente');
console.log('gestor vê:', lista.map((a: any) => a.protocolo + ' ' + a.tipoNome + ' ' + a.colaborador + ' anexo=' + a.anexo).join(' | '));
console.log('anexo:', (await R.portalRhAnexo('t', lista.find((a: any) => a.anexo).id)).url);
await tenta('recusar sem motivo', () => R.portalRhDecidir('t', lista[0].id, false, ''));
for (const a of lista) await R.portalRhDecidir('t', a.id, true, 'ok');
await tenta('decidir de novo', () => R.portalRhDecidir('t', lista[0].id, false, 'mudei de ideia'));
const PM = await R.portalRhPontoMes('t', 2, hoje.slice(0, 7));
console.log('painel mês:', PM.colaboradores.map((c: any) => c.nome + ' pendentes=' + c.pendentes + ' ' + c.dias.filter((d: any) => d.status !== 'fora' && d.status !== 'futuro').slice(-6).map((d: any) => d.data.slice(8) + ':' + d.status).join(' ')).join(''));
console.log('lançado pelo RH:', (await R.portalRhLancarAjuste('t', 2, { tipo: 'abono', colaborador_id: 3, data: add(hoje, -4), motivo: 'Reunião externa' })).protocolo);
const H3 = await run('pontoHoje', T);
console.log('após aprovar:', H3.pendencias.length ? H3.pendencias.map((p: any) => p.data + ' ' + p.status).join(', ') : 'nenhuma pendência');
const E = await run('pontoEspelho', T, hoje.slice(0, 7));
console.log('espelho:', E.dias.slice(-6).map((d: any) => d.data.slice(8) + ':' + d.status + '(' + d.feitas + '/' + d.esperadas + ')').join(' '));
