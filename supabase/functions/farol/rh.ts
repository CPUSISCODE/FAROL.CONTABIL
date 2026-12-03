// Farol Contábil — RH: colaboradores, escalas e ponto eletrônico (REP-P, Portaria MTP 671/2021).
// Etapa 1 (03/12/2026): empresas, escalas (já com a 5x2 da EC 141/2026) e colaboradores. Só a equipe CPUSIS.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';
import { cfgHoras, apurarColaborador, periodoBanco, mesAnterior, lancamentos, fmtH, type CfgHoras } from './horas.ts';
const sha256Hex = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))).map((b) => b.toString(16).padStart(2, '0')).join('');

type Sessao = { login: string; nome: string; contabs: string[]; empresa?: { contabilidade: string; cliente: string } | null; perfil?: string };
type Ctx = {
  db: SupabaseClient;
  sessao: (t: unknown) => Promise<Sessao>;
  perfilDe: (s: Sessao) => string;
  logAcesso: (login: string, acao: string, detalhe: string) => Promise<void>;
  normal: (s: unknown) => string;
  novoHash: (senha: string) => Promise<string>;
  inativos: () => Promise<Set<string>>;
};

// ---------------------------------------------------------------- regras de jornada por data
// EC 141/2026 (promulgada em 16/10/2026): 5x2 com 42 h semanais a partir de 16/12/2026; 40 h a partir de 16/12/2027.
// Divisores do salário-hora do decreto regulamentador: 220 (44 h), 210 (42 h), 200 (40 h).
export const FASES = [
  { ate: '2026-12-15', limiteSemMin: 44 * 60, divisor: 220, folgasSem: 1, nome: '44 horas semanais (antes da EC 141/2026)' },
  { ate: '2027-12-15', limiteSemMin: 42 * 60, divisor: 210, folgasSem: 2, nome: '42 horas semanais e escala 5x2 (EC 141/2026, 1ª etapa, desde 16/12/2026)' },
  { ate: '9999-12-31', limiteSemMin: 40 * 60, divisor: 200, folgasSem: 2, nome: '40 horas semanais e escala 5x2 (EC 141/2026, 2ª etapa, desde 16/12/2027)' },
];
export function regraJornada(data: string) {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(data) ? data : new Date().toISOString().slice(0, 10);
  return FASES.find((f) => d <= f.ate)!;
}
const hoje = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);   // horário do Acre
// as escalas são conferidas pela regra da 5x2 desde já: ela vale a partir de 16/12/2026
const refEscalas = () => (hoje() < '2026-12-16' ? '2026-12-16' : hoje());

// ---------------------------------------------------------------- escalas
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const min = (h: string) => (HHMM.test(h || '') ? Number(h.slice(0, 2)) * 60 + Number(h.slice(3)) : NaN);
const fmt = (m: number) => Math.floor(m / 60) + 'h' + String(Math.round(m % 60)).padStart(2, '0');
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
type Dia = { trabalha: boolean; e1?: string; s1?: string; e2?: string; s2?: string };

// minutos trabalhados e intervalo de um dia (aceita virar a meia-noite)
function contaDia(d: Dia) {
  if (!d.trabalha) return { trab: 0, intervalo: 0, inicio: NaN, fim: NaN };
  const span = (a: number, b: number) => (b >= a ? b - a : b + 1440 - a);
  const e1 = min(d.e1!), s1 = min(d.s1!), e2 = min(d.e2 || ''), s2 = min(d.s2 || '');
  if (isNaN(e1) || isNaN(s1)) throw new Error('Informe entrada e saída de cada dia trabalhado (HH:MM).');
  let trab = span(e1, s1), intervalo = 0, fim = s1;
  if (!isNaN(e2) && !isNaN(s2)) { intervalo = span(s1, e2); trab += span(e2, s2); fim = s2; }
  else if (!isNaN(e2) || !isNaN(s2)) throw new Error('Preencha a volta do intervalo e a saída, ou deixe as duas em branco.');
  return { trab, intervalo, inicio: e1, fim: e1 + span(e1, s1) + (isNaN(e2) ? 0 : span(s1, e2) + span(e2, s2)) };
}

export function validarEscala(e: any, dataRef = refEscalas()) {
  const erros: string[] = [], avisos: string[] = [];
  const f = regraJornada(dataRef), prox = FASES[FASES.indexOf(f) + 1];
  let semanal = 0, diasTrab = 0;
  if (e.tipo === 'ciclo') {
    const c = e.ciclo || {};
    const t = Number(c.trabalho_h), fo = Number(c.folga_h);
    if (!(t > 0 && fo > 0)) erros.push('Informe as horas de trabalho e de folga do ciclo (ex.: 12 e 36).');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c.data_base || '')) erros.push('Informe a data de início do ciclo (primeiro dia de trabalho).');
    const d = contaDia({ trabalha: true, e1: c.e1, s1: c.s1, e2: c.e2, s2: c.s2 });
    if (t && Math.abs(d.trab + d.intervalo - t * 60) > 1) avisos.push('O horário do turno (' + fmt(d.trab + d.intervalo) + ') não bate com as ' + t + ' horas do ciclo.');
    if (d.trab > 6 * 60 && d.intervalo < 60) avisos.push('Turno acima de 6 horas sem intervalo de 1 hora: na 12x36 o intervalo pode ser indenizado, se o acordo prever (art. 59-A da CLT).');
    if (!e.regime_especial) erros.push('Escala em ciclo (como a 12x36) é regime especial: marque "previsto em acordo ou convenção coletiva" e informe a base legal.');
    const horasCiclo = t + fo; semanal = horasCiclo ? d.trab * (168 / horasCiclo) : 0;
    if (semanal > f.limiteSemMin) avisos.push('Média semanal de ' + fmt(semanal) + ' acima de ' + fmt(f.limiteSemMin) + ': a compensação precisa estar no acordo coletivo.');
    return { erros, avisos, semanalMin: Math.round(semanal), diasTrab: 0, fase: f.nome };
  }
  // semanas da escala: 1 (fixa) ou várias em rodízio (ciclo.semanas, semana A começa na segunda-feira ciclo.data_base)
  const rod = Array.isArray(e.ciclo?.semanas) && e.ciclo.semanas.length > 1;
  const semanas: Dia[][] = rod ? e.ciclo.semanas : [e.dias];
  if (semanas.some((s) => !Array.isArray(s) || s.length !== 7)) { erros.push('A escala precisa dos 7 dias de cada semana.'); return { erros, avisos, semanalMin: 0, diasTrab: 0, fase: f.nome }; }
  if (semanas.length > 8) erros.push('O rodízio pode ter no máximo 8 semanas.');
  if (rod) {
    const b = String(e.ciclo.data_base || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b)) erros.push('Informe a segunda-feira em que começa a semana A do rodízio.');
    else if (new Date(b + 'T12:00:00Z').getUTCDay() !== 1) erros.push('A semana A do rodízio precisa começar numa segunda-feira.');
  }
  const SEM = (k: number) => (rod ? ' (semana ' + String.fromCharCode(65 + k) + ')' : '');
  const acima8: string[] = [];
  let maxSem = 0, maxDias = 0, domingosTrab = 0;
  const seq: { d: Dia; c: ReturnType<typeof contaDia>; nome: string }[] = [];   // segunda → domingo, semana após semana
  semanas.forEach((dias, k) => {
    let semanal = 0, diasTrab = 0;
    const contas = dias.map((d, i) => { try { return contaDia(d); } catch (x) { erros.push(DIAS[i] + SEM(k) + ': ' + (x as Error).message); return { trab: 0, intervalo: 0, inicio: NaN, fim: NaN }; } });
    contas.forEach((c, i) => {
      if (!dias[i].trabalha) return;
      diasTrab++; semanal += c.trab;
      const n = DIAS[i] + SEM(k);
      if (c.trab > 6 * 60 && c.intervalo < 60) erros.push(n + ': jornada acima de 6 horas precisa de intervalo de pelo menos 1 hora (art. 71 da CLT).');
      else if (c.trab > 4 * 60 && c.trab <= 6 * 60 && c.intervalo < 15) erros.push(n + ': jornada de 4 a 6 horas precisa de intervalo de 15 minutos (art. 71, § 1º, da CLT).');
      if (c.intervalo > 120) avisos.push(n + ': intervalo acima de 2 horas só vale com acordo escrito ou convenção coletiva (art. 71 da CLT).');
      if (c.trab > 10 * 60) erros.push(n + ': mais de 10 horas no dia não é permitido nem com compensação (art. 59 da CLT).');
      else if (c.trab > 8 * 60 && !acima8.includes(fmt(c.trab))) acima8.push(fmt(c.trab));
    });
    [1, 2, 3, 4, 5, 6, 0].forEach((i) => seq.push({ d: dias[i], c: contas[i], nome: DIAS[i] + SEM(k) }));
    if (dias[0].trabalha) domingosTrab++;
    if (!e.regime_especial) {
      if (f.folgasSem >= 2 && diasTrab > 5) erros.push('Desde 16/12/2026 a escala precisa ter 2 folgas por semana (EC 141/2026).' + (rod ? ' A semana ' + String.fromCharCode(65 + k) : ' Esta') + ' tem ' + diasTrab + ' dias de trabalho. Só um regime especial em acordo ou convenção coletiva permite outra distribuição.');
      if (semanal > f.limiteSemMin) erros.push((rod ? 'A semana ' + String.fromCharCode(65 + k) : 'A escala') + ' soma ' + fmt(semanal) + ' por semana; o limite é ' + fmt(f.limiteSemMin) + ' (' + f.nome + ').');
    }
    maxSem = Math.max(maxSem, semanal); maxDias = Math.max(maxDias, diasTrab);
  });
  if (acima8.length) avisos.push('Jornada de ' + acima8.join(' / ') + ' no dia (acima de 8 horas): exige acordo de compensação de jornada (art. 7º, XIII, da Constituição e art. 59 da CLT).');
  // descanso entre um dia e o próximo (11 h, art. 66 da CLT), inclusive da última semana do rodízio para a primeira
  for (let i = 0; i < seq.length; i++) {
    const a = seq[i], b = seq[(i + 1) % seq.length];
    if (!a.d.trabalha || !b.d.trabalha) continue;
    const desc = b.c.inicio + 1440 - a.c.fim;
    if (desc < 11 * 60) erros.push('Entre ' + a.nome + ' e ' + b.nome + ' o descanso é de ' + fmt(desc) + '; o mínimo é 11 horas (art. 66 da CLT).');
  }
  if (e.regime_especial) {
    if (!String(e.base_legal || '').trim()) erros.push('Informe a base legal do regime especial (número do acordo ou convenção coletiva).');
    if (maxDias > 5) avisos.push('Regime especial com até ' + maxDias + ' dias de trabalho na semana: a média de 2 folgas por semana precisa fechar dentro do mês (EC 141/2026).');
  }
  if (prox && maxSem > prox.limiteSemMin && !e.regime_especial) avisos.push('Em 16/12/2027 o limite cai para ' + fmt(prox.limiteSemMin) + ' por semana: esta escala vai precisar de ajuste.');
  // comércio: folga em pelo menos 1 domingo a cada 3 semanas (Lei 10.101/2000, art. 6º, parágrafo único)
  const n = semanas.length;
  const semFolgaDom = semanas.map((s) => s[0].trabalha);
  let violaDom = false;
  for (let k = 0; k < Math.max(n, 3); k++) if (semFolgaDom[k % n] && semFolgaDom[(k + 1) % n] && semFolgaDom[(k + 2) % n]) violaDom = true;
  if (violaDom) avisos.push(domingosTrab === n ? 'Trabalha todos os domingos: no comércio a folga precisa cair num domingo pelo menos uma vez a cada 3 semanas (Lei 10.101/2000, art. 6º). Faça o rodízio dos domingos ou monte a escala em semanas A/B/C.' : 'Há 3 semanas seguidas sem folga no domingo: no comércio a folga precisa cair num domingo pelo menos uma vez a cada 3 semanas (Lei 10.101/2000, art. 6º).');
  else if (domingosTrab) avisos.push('Inclui domingos de trabalho: abrir no domingo depende da convenção coletiva do comércio e da lei municipal.');
  return { erros, avisos, semanalMin: maxSem, diasTrab: maxDias, semanas: n, fase: f.nome };
}

// ---------------------------------------------------------------- folgas da semana
// A semana vai de segunda a domingo. As folgas devidas são as da escala naquela semana (na 5x2, 2).
// Folga é todo dia sem batida que seja folga da escala OU dia em que a empresa fechou (folga coletiva)
// OU folga compensatória aprovada. Se o colaborador bate ponto num dia de folga, a folga "fica devendo":
// precisa sair outra na mesma semana; uma folga coletiva da empresa naquela semana já cobre.
// Semana encerrada com folga faltando = folga não concedida (compensar ou pagar em dobro: Lei 605/1949, art. 9º; Súmula 146 do TST).
export const addDias = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const diaSemana = (iso: string) => new Date(iso + 'T12:00:00Z').getUTCDay();
export const segundaDe = (iso: string) => addDias(iso, -((diaSemana(iso) + 6) % 7));
// o que a escala prevê para uma data
export function diaPrevisto(esc: any, iso: string): Dia {
  if (!esc) return { trabalha: false };
  if (esc.tipo === 'ciclo') {
    const c = esc.ciclo || {}, t = Number(c.trabalho_h), f = Number(c.folga_h);
    if (!(t > 0 && f > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(c.data_base || '')) return { trabalha: false };
    const horas = (Date.parse(iso + 'T00:00:00Z') - Date.parse(c.data_base + 'T00:00:00Z')) / 3600e3;
    const pos = ((horas % (t + f)) + (t + f)) % (t + f);
    return pos < t ? { trabalha: true, e1: c.e1, s1: c.s1, e2: c.e2, s2: c.s2 } : { trabalha: false };
  }
  const ws = Array.isArray(esc.ciclo?.semanas) && esc.ciclo.semanas.length > 1 ? esc.ciclo.semanas : [esc.dias || []];
  let k = 0;
  if (ws.length > 1 && /^\d{4}-\d{2}-\d{2}$/.test(esc.ciclo.data_base || '')) {
    const sem = Math.floor((Date.parse(segundaDe(iso) + 'T00:00:00Z') - Date.parse(esc.ciclo.data_base + 'T00:00:00Z')) / (7 * 86400e3));
    k = ((sem % ws.length) + ws.length) % ws.length;
  }
  return (ws[k] || [])[diaSemana(iso)] || { trabalha: false };
}
export type DiaApurado = { data: string; previsto: boolean; trabalhou: boolean; fechado: string; situacao: 'trabalho' | 'trabalho_em_folga' | 'folga' | 'folga_coletiva' | 'folga_compensatoria' | 'falta' | 'futuro' | 'feriado' };
export function apurarFolgasSemana(p: { segunda: string; escala: any; trabalhou: Set<string>; coletivas: Map<string, string>; feriados?: Map<string, string>; compensatorias?: Set<string>; hoje: string; folgasMin?: number }) {
  const dias: DiaApurado[] = [];
  let devidas = 0, gozadas = 0, futurasPossiveis = 0;
  for (let i = 0; i < 7; i++) {
    const data = addDias(p.segunda, i), prev = diaPrevisto(p.escala, data).trabalha;
    const trab = p.trabalhou.has(data), col = p.coletivas.get(data) || '', fer = p.feriados?.get(data) || '';
    if (!prev) devidas++;
    let situacao: DiaApurado['situacao'];
    if (trab) situacao = prev && !col ? 'trabalho' : 'trabalho_em_folga';
    else if (data > p.hoje || (data === p.hoje && prev)) { situacao = 'futuro'; if (!prev || col) futurasPossiveis++; }
    else if (col) { situacao = 'folga_coletiva'; gozadas++; }
    else if (p.compensatorias?.has(data)) { situacao = 'folga_compensatoria'; gozadas++; }
    else if (!prev) { situacao = 'folga'; gozadas++; }
    else if (fer) situacao = 'feriado';
    else situacao = 'falta';
    dias.push({ data, previsto: prev, trabalhou: trab, fechado: col, situacao });
  }
  devidas = Math.max(devidas, p.folgasMin ?? 0);
  const encerrada = addDias(p.segunda, 6) < p.hoje;
  const faltam = Math.max(0, devidas - gozadas);
  const status = faltam === 0 ? 'ok' : encerrada ? 'nao_concedida' : faltam > futurasPossiveis ? 'pendente' : 'previsto';
  const msg = status === 'ok' ? 'Folgas da semana cumpridas (' + gozadas + ' de ' + devidas + ').'
    : status === 'previsto' ? 'Faltam ' + faltam + ' folga(s), já previstas nos próximos dias da semana.'
    : status === 'pendente' ? 'Precisa tirar mais ' + (faltam - futurasPossiveis) + ' folga(s) até domingo ' + addDias(p.segunda, 6).split('-').reverse().join('/') + ': trabalhou em dia de folga.'
    : 'Folga não concedida na semana (' + faltam + '): compensar ou pagar em dobro (Lei 605/1949, art. 9º; Súmula 146 do TST).';
  return { segunda: p.segunda, domingo: addDias(p.segunda, 6), devidas, gozadas, faltam, status, msg, dias };
}

// ---------------------------------------------------------------- pendências do ponto (dia a dia)
// Dia de trabalho previsto precisa das 4 batidas (entrada, saída e volta do intervalo, saída) — ou 2, se a escala não tem intervalo.
// Batidas a menos ou nenhuma batida = pendência: o colaborador justifica (esquecimento, atestado, falta justificada) e o gestor aceita ou recusa.
// Pendência não trava o fechamento: só fica registrada e aparece até ser resolvida.
// Batidas efetivas = originais − desconsideradas (ajuste aprovado) + inclusões aprovadas. As originais nunca mudam.
export const NOMES_BATIDA = ['Entrada', 'Saída para o intervalo', 'Volta do intervalo', 'Saída'];
export type AjusteDia = { id?: number; protocolo?: string; tipo: string; status: string; data: string; data_fim?: string | null; hora?: string | null; marcacao_id?: number | null };
export function apurarDiaPonto(p: { data: string; previsto: Dia; coletiva?: string; feriado?: string; batidas: { id: number; hora: string }[]; ajustes: AjusteDia[]; hoje: string }) {
  const cobre = (a: AjusteDia) => a.data <= p.data && p.data <= (a.data_fim || a.data);
  const aprov = p.ajustes.filter((a) => a.status === 'aprovado' && cobre(a));
  const aguard = p.ajustes.filter((a) => a.status === 'pendente' && cobre(a));
  const descons = new Set(aprov.filter((a) => a.tipo === 'desconsiderar').map((a) => a.marcacao_id));
  const efetivas = [...p.batidas.filter((b) => !descons.has(b.id)).map((b) => ({ hora: b.hora, origem: 'original' as const, id: b.id })),
    ...aprov.filter((a) => a.tipo === 'inclusao' && a.hora).map((a) => ({ hora: String(a.hora), origem: 'inclusao' as const, id: a.id }))]
    .sort((a, b) => a.hora.localeCompare(b.hora));
  const justificado = aprov.find((a) => ['atestado', 'abono', 'falta_justificada', 'folga', 'ferias'].includes(a.tipo));
  const temIntervalo = !!(p.previsto.e2 && p.previsto.s2);
  const esperadas = p.previsto.trabalha ? (temIntervalo ? 4 : 2) : 0;
  let status: 'ok' | 'incompleto' | 'ausente' | 'justificado' | 'aguardando' | 'folga' | 'em_andamento' | 'futuro';
  let msg = '';
  if (p.data > p.hoje) status = 'futuro';
  else if (justificado) { status = 'justificado'; msg = 'Justificado: ' + justificado.tipo.replace('_', ' ') + (justificado.protocolo ? ' (' + justificado.protocolo + ')' : '') + '.'; }
  else if (!p.previsto.trabalha || p.coletiva) {
    // folga, folga coletiva: só vira pendência se bateu e ficou ímpar (entrou e não saiu)
    if (efetivas.length % 2 === 1 && p.data < p.hoje) { status = 'incompleto'; msg = 'Bateu ' + efetivas.length + ' vez(es) em dia de folga: falta a saída.'; }
    else status = 'folga';
  } else if (p.data === p.hoje) status = 'em_andamento';
  else if (!efetivas.length) { status = p.feriado ? 'folga' : 'ausente'; msg = p.feriado ? '' : 'Não bateu o ponto. Justifique a ausência (atestado, falta justificada) ou informe as batidas esquecidas.'; }
  else if (efetivas.length < esperadas || efetivas.length % 2 === 1) {
    status = 'incompleto';
    msg = 'Fez ' + efetivas.length + ' de ' + esperadas + ' batidas. Falta' + (esperadas - efetivas.length > 1 ? 'm' : '') + ': ' + NOMES_BATIDA.slice(0, esperadas).filter((_, i) => i >= efetivas.length).join(', ').toLowerCase() + '.';
  } else status = 'ok';
  if ((status === 'incompleto' || status === 'ausente') && aguard.length) { msg = 'Aguardando o gestor: ' + aguard.map((a) => a.protocolo || a.tipo).join(', ') + '. ' + msg; status = 'aguardando'; }
  return { data: p.data, status, msg, esperadas, feitas: efetivas.length, efetivas, aguardando: aguard.map((a) => a.protocolo || '') };
}
export const PENDENTE = (s: string) => s === 'incompleto' || s === 'ausente' || s === 'aguardando';
// dia "local" (Acre) e hora HH:MM de uma marcação
export const diaLocal = (iso: string) => new Date(Date.parse(iso) - 5 * 3600e3).toISOString().slice(0, 10);
export const horaLocal = (iso: string) => new Date(Date.parse(iso) - 5 * 3600e3).toISOString().slice(11, 16);

const d5 = (e1: string, s1: string, e2: string, s2: string, quais: number[]): Dia[] =>
  [0, 1, 2, 3, 4, 5, 6].map((i) => (quais.includes(i) ? { trabalha: true, e1, s1, e2, s2 } : { trabalha: false }));
export const MODELOS = [
  { chave: '5x2_42', nome: '5x2 · 42 h · segunda a sexta', tipo: 'semanal', dias: d5('08:00', '12:00', '13:00', '17:24', [1, 2, 3, 4, 5]),
    nota: 'Padrão da EC 141/2026 até 15/12/2027: 8h24 por dia, que exige acordo de compensação.' },
  { chave: '5x2_42_sab', nome: '5x2 · 42 h · terça a sábado (comércio)', tipo: 'semanal', dias: d5('08:00', '12:00', '13:00', '17:24', [2, 3, 4, 5, 6]),
    nota: 'Folgas no domingo e na segunda.' },
  { chave: '5x2_40', nome: '5x2 · 40 h · segunda a sexta', tipo: 'semanal', dias: d5('08:00', '12:00', '13:00', '17:00', [1, 2, 3, 4, 5]),
    nota: 'Já pronta para a 2ª etapa da EC 141/2026 (16/12/2027): 8 horas por dia.' },
  { chave: '5x2_20', nome: '5x2 · 20 h · meio período (manhã)', tipo: 'semanal', dias: d5('08:00', '12:00', '', '', [1, 2, 3, 4, 5]), nota: '4 horas por dia, sem intervalo obrigatório.' },
  { chave: '12x36', nome: '12x36 · dia (regime especial)', tipo: 'ciclo', regime_especial: true,
    ciclo: { trabalho_h: 12, folga_h: 36, data_base: '', e1: '07:00', s1: '12:00', e2: '13:00', s2: '19:00' },
    nota: 'Só com acordo individual escrito ou convenção coletiva (art. 59-A da CLT).' },
];

// ---------------------------------------------------------------- utilidades
const soDig = (s: unknown) => String(s ?? '').replace(/\D/g, '');
export function cpfValido(c: string): boolean {
  const d = soDig(c);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const dv = (n: number) => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}
// senha inicial: 5 letras, 1 caractere especial e 2 números (ex.: kmrta@47); o colaborador troca no primeiro acesso
function senhaTemporaria(): string {
  const a = 'abcdefghjkmnpqrstuvwxyz', n = '23456789', e = '@.#', b = new Uint8Array(8); crypto.getRandomValues(b);
  return Array.from(b).map((x, i) => (i < 5 ? a[x % a.length] : i === 5 ? e[x % e.length] : n[x % n.length])).join('');
}
// senha que o colaborador escolhe: pelo menos 6 caracteres, com letra, número e um caractere especial (@ . # ! $ etc.)
export function senhaValida(s: string): string | null {
  if (String(s || '').length < 6) return 'A senha precisa de pelo menos 6 caracteres.';
  if (!/[A-Za-zÀ-ÿ]/.test(s)) return 'A senha precisa de pelo menos uma letra.';
  if (!/\d/.test(s)) return 'A senha precisa de pelo menos um número.';
  if (!/[^A-Za-zÀ-ÿ0-9\s]/.test(s)) return 'A senha precisa de um caractere especial, como @ . # ! ou $.';
  return null;
}
const dataOk = (d: unknown) => d == null || d === '' || /^\d{4}-\d{2}-\d{2}$/.test(String(d));
const txt = (s: unknown, n = 200) => String(s ?? '').trim().slice(0, n);

export function criarRh(ctx: Ctx) {
  const { db, sessao, perfilDe, logAcesso, normal } = ctx;
  const erroDb = (e: { message: string } | null) => { if (e) throw new Error('Banco: ' + e.message); };
  async function cpusis(token: unknown) {
    const s = await sessao(token);
    if (!['admin', 'cpusis'].includes(perfilDe(s))) throw new Error('O RH ainda está liberado só para a equipe da CPUSIS.');
    return s;
  }
  async function empresa(id: unknown) {
    const { data, error } = await db.from('rh_empresas').select('*').eq('id', Number(id)).maybeSingle(); erroDb(error);
    if (!data) throw new Error('Empresa não encontrada no RH.');
    return data;
  }
  // CNPJ do emitente que o portal já tem nos XML (resumo mais recente de cada pasta do cliente)
  async function cnpjsDosXml() {
    const { data: unis, error: e1 } = await db.from('unidades').select('id, contabilidade, cliente, subpasta, contab_n, cliente_n'); erroDb(e1);
    const rs: any[] = [];
    for (let de = 0; ; de += 1000) {
      const { data, error } = await db.from('resumos').select('unidade_id, mes, cnpj:dados->>cnpj').order('mes', { ascending: false }).range(de, de + 999);
      erroDb(error); rs.push(...(data || [])); if (!data || data.length < 1000) break;
    }
    const ult: Record<number, string> = {};
    rs.forEach((r) => { if (!ult[r.unidade_id] && r.cnpj) ult[r.unidade_id] = soDig(r.cnpj); });
    return (unis || []).map((u: any) => ({ ...u, cnpj: ult[u.id] || '' }));
  }
  // dados públicos do CNPJ (BrasilAPI); sem resposta em 8 s segue sem eles
  async function consultaCnpj(cnpj: string) {
    const c = soDig(cnpj); if (c.length !== 14) return null;
    try {
      const r = await fetch('https://brasilapi.com.br/api/cnpj/v1/' + c, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) return null;
      const j = await r.json();
      const end = [j.descricao_tipo_de_logradouro, j.logradouro].filter(Boolean).join(' ') + (j.numero ? ', ' + j.numero : '') + (j.bairro ? ' — ' + j.bairro : '') + (j.municipio ? ' — ' + j.municipio + '/' + (j.uf || '') : '') + (j.cep ? ' — CEP ' + j.cep : '');
      return { cnpj: c, razao: String(j.razao_social || '').trim(), fantasia: String(j.nome_fantasia || '').trim(), endereco: end.trim(), situacao: String(j.descricao_situacao_cadastral || '') };
    } catch { return null; }
  }
  const fmtCnpj = (c: string) => (c.length === 14 ? c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : c);
  // completa CNPJ, razão social e endereço de uma empresa do RH que ainda está sem eles
  async function completarEmpresa(e: any) {
    if (e.cnpj && e.razao && e.razao !== e.cliente && e.config?.endereco) return e;
    let cnpj = soDig(e.cnpj);
    if (!cnpj) {
      const lista = await cnpjsDosXml(), cn = normal(e.contabilidade), cl = normal(e.cliente);
      const achou = lista.find((u: any) => u.contab_n === cn && (u.cliente_n === cl || normal(u.cliente + ' / ' + u.subpasta) === cl) && u.cnpj);
      cnpj = achou ? achou.cnpj : '';
    }
    if (!cnpj) return e;
    const pub = await consultaCnpj(cnpj);
    const upd: any = { cnpj: fmtCnpj(cnpj), atualizado_em: new Date().toISOString() };
    if (pub?.razao && (!e.razao || e.razao === e.cliente)) upd.razao = pub.razao;
    if (pub?.endereco && !e.config?.endereco) upd.config = { ...(e.config || {}), endereco: pub.endereco };
    erroDb((await db.from('rh_empresas').update(upd).eq('id', e.id)).error);
    return { ...e, ...upd };
  }

  const limpaColab = (c: any) => { const { senha_hash, pin_hash, ...r } = c; return { ...r, nome_completo: [c.nome, c.sobrenome].filter(Boolean).join(' '), tem_senha: !!senha_hash, tem_pin: !!pin_hash }; };
  // CBO: busca pelo código (números) ou por palavras do nome da ocupação
  async function portalRhCbo(token: unknown, q: unknown) {
    await cpusis(token);
    const t = String(q || '').trim(), dig = t.replace(/\D/g, '');
    let qb = db.from('rh_cbo').select('codigo, titulo');
    if (dig && dig.length === t.replace(/[\s.\-]/g, '').length) qb = qb.like('codigo', dig + '%');
    else normal(t).split(/\s+/).filter((w) => w.length > 1).slice(0, 4).forEach((w) => { qb = qb.like('titulo_n', '%' + w + '%'); });
    const { data, error } = await qb.order('titulo').limit(30); erroDb(error);
    return data || [];
  }
  async function titulosCbo(cods: string[]) {
    const u = Array.from(new Set(cods.filter(Boolean))); if (!u.length) return {} as Record<string, string>;
    const { data } = await db.from('rh_cbo').select('codigo, titulo').in('codigo', u);
    return Object.fromEntries((data || []).map((x: any) => [x.codigo, x.titulo]));
  }

  // empresas no RH + clientes do portal que ainda podem entrar
  async function portalRhEmpresas(token: unknown) {
    await cpusis(token);
    const [{ data: emps, error: e1 }, unis, ina] = await Promise.all([
      db.from('rh_empresas').select('id, contabilidade, cliente, razao, cnpj, ativo, config').order('cliente'),
      cnpjsDosXml(),
      ctx.inativos(),
    ]);
    erroDb(e1);
    const { data: cont } = await db.from('rh_colaboradores').select('empresa_id').eq('ativo', true);
    const nCol: Record<number, number> = {}; (cont || []).forEach((c: any) => (nCol[c.empresa_id] = (nCol[c.empresa_id] || 0) + 1));
    const ja = new Set((emps || []).map((e: any) => normal(e.contabilidade) + '|' + normal(e.cliente)));
    const jaCnpj = new Set((emps || []).map((e: any) => soDig(e.cnpj)).filter(Boolean));
    // CNPJs diferentes no mesmo cliente (matriz e filiais) viram empregadores separados: "CLIENTE / PASTA"
    const porCli: Record<string, any[]> = {};
    unis.forEach((u: any) => { const k = u.contab_n + '|' + u.cliente_n; (porCli[k] = porCli[k] || []).push(u); });
    const vistos = new Set<string>(), disponiveis: any[] = [];
    Object.entries(porCli).forEach(([k, us]) => {
      if (ina.has(k)) return;
      const cnpjs = Array.from(new Set(us.map((u) => u.cnpj).filter(Boolean)));
      const varios = cnpjs.length > 1;
      (varios ? cnpjs.map((c) => us.find((u) => u.cnpj === c)) : [us.find((u) => u.cnpj) || us[0]]).forEach((u: any) => {
        const cliente = varios ? u.cliente + ' / ' + u.subpasta : u.cliente;
        const chave = u.contab_n + '|' + normal(cliente);
        if (ja.has(chave) || vistos.has(chave) || (u.cnpj && jaCnpj.has(u.cnpj))) return;
        vistos.add(chave); disponiveis.push({ contabilidade: u.contabilidade, cliente, cnpj: u.cnpj ? fmtCnpj(u.cnpj) : '' });
      });
    });
    disponiveis.sort((a, b) => a.cliente.localeCompare(b.cliente, 'pt-BR'));
    const { data: pend } = await db.from('rh_ajustes').select('empresa_id').eq('status', 'pendente');
    const nPend: Record<number, number> = {}; (pend || []).forEach((a: any) => (nPend[a.empresa_id] = (nPend[a.empresa_id] || 0) + 1));
    return { empresas: (emps || []).map((e: any) => ({ ...e, colaboradores: nCol[e.id] || 0, aguardando: nPend[e.id] || 0, responsavel: e.config?.responsavel || '' })), disponiveis, regra: regraJornada(hoje()), fases: FASES };
  }

  async function portalRhAtivarEmpresa(token: unknown, d: any) {
    const s = await cpusis(token);
    const contabilidade = txt(d?.contabilidade), cliente = txt(d?.cliente);
    if (!contabilidade || !cliente) throw new Error('Escolha o cliente.');
    const cnpj = soDig(d?.cnpj);
    if (cnpj && cnpj.length !== 14 && cnpj.length !== 11) throw new Error('CNPJ (ou CPF do empregador) inválido.');
    const { data, error } = await db.from('rh_empresas').upsert({ contabilidade, cliente, razao: txt(d?.razao) || cliente, cnpj, ativo: true, atualizado_em: new Date().toISOString() },
      { onConflict: 'contab_n,cliente_n' }).select('id').single();
    erroDb(error);
    const { data: nova } = await db.from('rh_empresas').select('*').eq('id', data!.id).single();
    await completarEmpresa(nova);
    await logAcesso(s.login, 'rh-empresa', cliente);
    return { id: data!.id };
  }

  async function portalRhEmpresa(token: unknown, id: unknown) {
    await cpusis(token);
    const e = await completarEmpresa(await empresa(id));
    const [{ data: esc, error: e1 }, { data: col, error: e2 }] = await Promise.all([
      db.from('rh_escalas').select('*').eq('empresa_id', e.id).order('nome'),
      db.from('rh_colaboradores').select('*').eq('empresa_id', e.id).order('nome'),
    ]);
    erroDb(e1); erroDb(e2);
    const escalas = (esc || []).map((x: any) => ({ ...x, analise: validarEscala(x) }));
    const tit = await titulosCbo((col || []).map((c: any) => c.cbo));
    const { data: pend } = await db.from('rh_ajustes').select('id').eq('empresa_id', e.id).eq('status', 'pendente');
    return { aguardando: (pend || []).length, horas: cfgHoras(e.config?.horas), empresa: e, escalas, colaboradores: (col || []).map((c: any) => ({ ...limpaColab(c), cbo_titulo: tit[c.cbo] || '' })), modelos: MODELOS, regra: regraJornada(hoje()), regraEscalas: regraJornada(refEscalas()), fases: FASES, hoje: hoje() };
  }

  async function portalRhSalvarEmpresa(token: unknown, id: unknown, d: any) {
    const s = await cpusis(token);
    const e = await empresa(id);
    const cnpj = soDig(d?.cnpj);
    if (cnpj && cnpj.length !== 14 && cnpj.length !== 11) throw new Error('CNPJ (ou CPF do empregador) inválido.');
    const c = d?.config || {};
    if (d?.responsavel && !(await operadores()).some((u: any) => u.login === String(d.responsavel))) throw new Error('Responsável inválido: escolha um operador da CPUSIS.');
    const config = {
      ...(e.config || {}),
      endereco: txt(d?.endereco ?? e.config?.endereco, 300),
      responsavel: txt(d?.responsavel ?? e.config?.responsavel, 60),
      inicio_ponto: /^\d{4}-\d{2}-\d{2}$/.test(String(c.inicio_ponto ?? e.config?.inicio_ponto ?? '')) ? String(c.inicio_ponto ?? e.config?.inicio_ponto) : '',
      tolerancia_min: Math.max(0, Math.min(10, Number(c.tolerancia_min ?? 5))),
      exige_rosto: c.exige_rosto !== false, permite_pin: c.permite_pin !== false,
      geocerca: c.geocerca && isFinite(+c.geocerca.lat) && isFinite(+c.geocerca.lng) ? { lat: +c.geocerca.lat, lng: +c.geocerca.lng, raio_m: Math.max(30, Math.min(2000, +c.geocerca.raio_m || 100)) } : null,
    };
    erroDb((await db.from('rh_empresas').update({ razao: txt(d?.razao) || e.razao, cnpj, cei_caepf_cno: txt(d?.cei_caepf_cno, 20), config, atualizado_em: new Date().toISOString() }).eq('id', e.id)).error);
    await logAcesso(s.login, 'rh-empresa-config', e.cliente);
    return true;
  }

  async function portalRhConsultarCnpj(token: unknown, cnpj: unknown) {
    await cpusis(token);
    const r = await consultaCnpj(String(cnpj || ''));
    if (!r) throw new Error('Não encontrei este CNPJ na consulta pública. Confira os números ou preencha à mão.');
    return { ...r, cnpj: fmtCnpj(r.cnpj) };
  }

  // feriados e folgas coletivas: nacionais (empresa_id nulo) + os da empresa
  async function diasSemExpediente(empresaId: number, de: string, ate: string) {
    const { data, error } = await db.from('rh_feriados').select('id, empresa_id, data, nome, tipo').or('empresa_id.is.null,empresa_id.eq.' + empresaId).gte('data', de).lte('data', ate).order('data');
    erroDb(error); return data || [];
  }
  async function portalRhFeriados(token: unknown, empresaId: unknown, ano: unknown) {
    await cpusis(token);
    const e = await empresa(empresaId), a = /^\d{4}$/.test(String(ano)) ? String(ano) : hoje().slice(0, 4);
    return { ano: a, dias: await diasSemExpediente(e.id, a + '-01-01', a + '-12-31') };
  }
  async function portalRhSalvarFeriado(token: unknown, empresaId: unknown, d: any) {
    const s = await cpusis(token);
    const e = await empresa(empresaId);
    const data = String(d?.data || ''), nome = txt(d?.nome, 80), tipo = d?.tipo === 'folga_coletiva' ? 'folga_coletiva' : 'feriado';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) throw new Error('Informe a data.');
    if (!nome) throw new Error('Informe a descrição (ex.: Aniversário da cidade, Inventário, Natal).');
    const { data: ja } = await db.from('rh_feriados').select('id, empresa_id').eq('data', data).or('empresa_id.is.null,empresa_id.eq.' + e.id);
    if ((ja || []).some((x: any) => x.empresa_id === null)) throw new Error(tipo === 'feriado' ? 'Esta data já é feriado nacional.'
      : 'Esta data já é feriado nacional: o feriado é um descanso à parte e não conta como folga da semana (Lei 605/1949). Escolha outro dia para a folga coletiva.');
    if ((ja || []).some((x: any) => x.empresa_id === e.id)) erroDb((await db.from('rh_feriados').update({ nome, tipo }).eq('empresa_id', e.id).eq('data', data)).error);
    else erroDb((await db.from('rh_feriados').insert({ empresa_id: e.id, data, nome, tipo, criado_por: s.login })).error);
    await logAcesso(s.login, 'rh-feriado', e.cliente + ' · ' + data + ' · ' + tipo);
    return true;
  }
  async function portalRhExcluirFeriado(token: unknown, id: unknown) {
    const s = await cpusis(token);
    const { data: f } = await db.from('rh_feriados').select('id, empresa_id, data').eq('id', Number(id)).maybeSingle();
    if (!f) throw new Error('Data não encontrada.');
    if (f.empresa_id === null) throw new Error('Feriado nacional não pode ser removido.');
    erroDb((await db.from('rh_feriados').delete().eq('id', f.id)).error);
    await logAcesso(s.login, 'rh-feriado-excluir', String(f.data));
    return true;
  }
  // folgas da semana de cada colaborador (segunda a domingo)
  async function portalRhFolgasSemana(token: unknown, empresaId: unknown, data: unknown) {
    await cpusis(token);
    const e = await empresa(empresaId);
    const seg = segundaDe(/^\d{4}-\d{2}-\d{2}$/.test(String(data)) ? String(data) : hoje()), dom = addDias(seg, 6);
    const [{ data: col, error: e1 }, { data: esc, error: e2 }, dias] = await Promise.all([
      db.from('rh_colaboradores').select('id, nome, cargo, escala_id, admissao, demissao').eq('empresa_id', e.id).eq('ativo', true).order('nome'),
      db.from('rh_escalas').select('*').eq('empresa_id', e.id),
      diasSemExpediente(e.id, seg, dom),
    ]);
    erroDb(e1); erroDb(e2);
    const ids = (col || []).map((c: any) => c.id);
    const { data: marc, error: e3 } = ids.length ? await db.from('rh_marcacoes').select('colaborador_id, data_hora').in('colaborador_id', ids)
      .gte('data_hora', seg + 'T05:00:00Z').lt('data_hora', addDias(dom, 1) + 'T05:00:00Z') : { data: [], error: null };
    erroDb(e3);
    const { data: aj } = ids.length ? await db.from('rh_ajustes').select('colaborador_id, data').in('colaborador_id', ids).eq('tipo', 'folga').eq('status', 'aprovado').gte('data', seg).lte('data', dom) : { data: [] };
    const coletivas = new Map<string, string>(), feriados = new Map<string, string>();
    dias.forEach((d: any) => (d.tipo === 'folga_coletiva' ? coletivas : feriados).set(d.data, d.nome));
    const regra = regraJornada(seg);
    const lista = (col || []).map((c: any) => {
      const trabalhou = new Set<string>(), comp = new Set<string>();
      (marc || []).forEach((m: any) => { if (m.colaborador_id === c.id) trabalhou.add(new Date(Date.parse(m.data_hora) - 5 * 3600e3).toISOString().slice(0, 10)); });
      (aj || []).forEach((a: any) => { if (a.colaborador_id === c.id) comp.add(a.data); });
      const escala = (esc || []).find((x: any) => x.id === c.escala_id);
      const r = apurarFolgasSemana({ segunda: seg, escala, trabalhou, coletivas, feriados, compensatorias: comp, hoje: hoje(), folgasMin: escala?.regime_especial ? 0 : regra.folgasSem });
      return { id: c.id, nome: c.nome, cargo: c.cargo, escala: escala?.nome || '', ...r };
    });
    return { segunda: seg, domingo: dom, hoje: hoje(), regra, coletivas: Object.fromEntries(coletivas), feriados: Object.fromEntries(feriados), colaboradores: lista };
  }

  // escala e folgas do mês inteiro: dia a dia, quem trabalha (e o horário) e quem folga, mais a situação das folgas de cada semana
  async function portalRhMes(token: unknown, empresaId: unknown, mes: unknown) {
    await cpusis(token);
    const e = await empresa(empresaId);
    const m = /^\d{4}-\d{2}$/.test(String(mes)) ? String(mes) : hoje().slice(0, 7);
    const ini = m + '-01', fim = addDias(addDias(ini, 32).slice(0, 7) + '-01', -1);
    const s0 = segundaDe(ini), s1 = addDias(segundaDe(fim), 6);       // semanas inteiras que tocam o mês
    const [{ data: col, error: e1 }, { data: esc, error: e2 }, dias] = await Promise.all([
      db.from('rh_colaboradores').select('id, nome, sobrenome, cargo, escala_id, admissao, demissao, inicio_ponto, ativo').eq('empresa_id', e.id).order('nome'),
      db.from('rh_escalas').select('*').eq('empresa_id', e.id),
      diasSemExpediente(e.id, s0, s1),
    ]);
    erroDb(e1); erroDb(e2);
    const ativos = (col || []).filter((c: any) => c.ativo || (c.demissao && c.demissao >= ini));
    const ids = ativos.map((c: any) => c.id);
    const { data: marc, error: e3 } = ids.length ? await db.from('rh_marcacoes').select('colaborador_id, data_hora').in('colaborador_id', ids)
      .gte('data_hora', s0 + 'T05:00:00Z').lt('data_hora', addDias(s1, 1) + 'T05:00:00Z') : { data: [], error: null };
    erroDb(e3);
    const { data: aj } = ids.length ? await db.from('rh_ajustes').select('colaborador_id, data').in('colaborador_id', ids).eq('tipo', 'folga').eq('status', 'aprovado').gte('data', s0).lte('data', s1) : { data: [] };
    const coletivas = new Map<string, string>(), feriados = new Map<string, string>(), idDia: Record<string, number> = {};
    dias.forEach((d: any) => { if (d.tipo === 'folga_coletiva') { coletivas.set(d.data, d.nome); if (d.empresa_id) idDia[d.data] = d.id; } else feriados.set(d.data, d.nome); });
    const ip = String(e.config?.inicio_ponto || '');
    // até o início do ponto (do colaborador ou, sem ele, da empresa) o mês é projeção da escala
    const hojeDe = (c: any) => { const i = String(c.inicio_ponto || ip || ''); return /^\d{4}-\d{2}-\d{2}$/.test(i) && i <= hoje() ? hoje() : '0000-00-00'; };
    const lista = ativos.map((c: any) => {
      const trabalhou = new Set<string>(), comp = new Set<string>();
      (marc || []).forEach((x: any) => { if (x.colaborador_id === c.id) trabalhou.add(new Date(Date.parse(x.data_hora) - 5 * 3600e3).toISOString().slice(0, 10)); });
      (aj || []).forEach((x: any) => { if (x.colaborador_id === c.id) comp.add(x.data); });
      const escala = (esc || []).find((x: any) => x.id === c.escala_id);
      const out: Record<string, any> = {}, semanas: any[] = [];
      for (let seg = s0; seg <= s1; seg = addDias(seg, 7)) {
        const r = apurarFolgasSemana({ segunda: seg, escala, trabalhou, coletivas, feriados, compensatorias: comp, hoje: hojeDe(c), folgasMin: escala?.regime_especial ? 0 : regraJornada(seg).folgasSem });
        semanas.push({ segunda: seg, status: r.status, msg: r.msg, devidas: r.devidas, gozadas: r.gozadas, faltam: r.faltam });
        r.dias.forEach((d) => {
          const p = diaPrevisto(escala, d.data);
          const fora = (c.admissao && d.data < c.admissao) || (c.demissao && d.data > c.demissao);
          out[d.data] = { s: fora ? 'fora' : d.situacao, p: p.trabalha, h: p.trabalha ? (p.e1 || '') + '–' + (p.s2 || p.s1 || '') : '' };
        });
      }
      return { id: c.id, nome: [c.nome, c.sobrenome].filter(Boolean).join(' '), cargo: c.cargo, escala_id: c.escala_id, escala: escala?.nome || '', inicioPonto: c.inicio_ponto || ip, dias: out, semanas };
    });
    return { mes: m, inicio: ini, fim, semanaIni: s0, semanaFim: s1, hoje: hoje(), inicioPonto: ip, projecao: ativos.every((c: any) => hojeDe(c) === '0000-00-00'), coletivas: Object.fromEntries(coletivas), coletivasId: idDia, feriados: Object.fromEntries(feriados), colaboradores: lista };
  }

  // ---------- ponto: batidas, pendências e solicitações (gestor)
  const TIPOS_AJ: Record<string, string> = { inclusao: 'Batida esquecida', desconsiderar: 'Desconsiderar batida', atestado: 'Atestado médico', falta_justificada: 'Falta justificada', abono: 'Abono', folga: 'Folga compensatória', ferias: 'Férias' };
  async function portalRhPontoMes(token: unknown, empresaId: unknown, mes: unknown) {
    await cpusis(token);
    const e = await empresa(empresaId);
    const m = /^\d{4}-\d{2}$/.test(String(mes)) ? String(mes) : hoje().slice(0, 7);
    const de = m + '-01', ate = addDias(addDias(de, 32).slice(0, 7) + '-01', -1), h = hoje(), cfg = cfgDe(e);
    const d = await carregarApuracao(e, de, ate);
    const ipE = String(e.config?.inicio_ponto || '');
    const { data: f } = await db.from('rh_fechamentos').select('status, fechado_em, fechado_por').eq('empresa_id', e.id).eq('mes', m).maybeSingle();
    const lista = apurarTodos(e, d, de, ate, cfg, h).map((x: any) => ({
      id: x.c.id, nome: nomeC(x.c), cargo: x.c.cargo, inicioPonto: String(x.c.inicio_ponto || ipE || ''), login: x.c.login, biometria: x.c.biometria, regime: x.regime,
      dias: x.dias.map((y: any) => ({ data: y.data, status: y.status, msg: y.msg, esperadas: y.esperadas, feitas: y.feitas, batidas: y.batidas, previsto: y.previsto,
        efetivas: (y.efetivas || []).map((z: any) => z.hora + (z.origem === 'inclusao' ? '(I)' : '')), jornada: y.jornada })),
      pendentes: x.tot.pendentes.length, tot: { previsto: x.tot.previsto, trabalhado: x.tot.trabalhado, extra: x.tot.extra + x.tot.extraDescanso, debito: x.tot.debito, alertas: x.tot.alertas.length } }));
    return { mes: m, inicio: de, fim: ate, hoje: h, colaboradores: lista, fechamento: f || null };
  }
  async function portalRhSolicitacoes(token: unknown, empresaId: unknown, filtro: unknown) {
    await cpusis(token);
    const e = await empresa(empresaId);
    let q = db.from('rh_ajustes').select('*').eq('empresa_id', e.id).order('criado_em', { ascending: false }).limit(300);
    if (filtro === 'pendente') q = q.eq('status', 'pendente');
    const { data, error } = await q; erroDb(error);
    const { data: col } = await db.from('rh_colaboradores').select('id, nome, sobrenome').eq('empresa_id', e.id);
    const nome = (id: number) => { const c = (col || []).find((x: any) => x.id === id); return c ? [c.nome, c.sobrenome].filter(Boolean).join(' ') : '?'; };
    return (data || []).map((a: any) => ({ id: a.id, protocolo: a.protocolo, colaborador: nome(a.colaborador_id), colaborador_id: a.colaborador_id, tipo: a.tipo, tipoNome: TIPOS_AJ[a.tipo] || a.tipo,
      data: a.data, data_fim: a.data_fim, hora: a.hora, motivo: a.motivo, anexo: a.anexo_nome || '', status: a.status, origem: a.origem, criado_em: a.criado_em,
      decidido_por: a.decidido_por, decidido_em: a.decidido_em, observacao: a.observacao_gestor }));
  }
  async function ajusteDaEmpresa(id: unknown) {
    const { data: a } = await db.from('rh_ajustes').select('*').eq('id', Number(id)).maybeSingle();
    if (!a) throw new Error('Solicitação não encontrada.');
    return a;
  }
  async function portalRhDecidir(token: unknown, id: unknown, aprovar: unknown, obs: unknown) {
    const s = await cpusis(token);
    return decidirUm(s, id, aprovar, obs);
  }
  // aceitar (ou recusar) várias solicitações de uma vez: cada uma é decidida e registrada no histórico como se fosse sozinha
  async function portalRhDecidirVarios(token: unknown, ids: unknown, aprovar: unknown, obs: unknown) {
    const s = await cpusis(token);
    const lista = Array.isArray(ids) ? Array.from(new Set(ids.map(Number).filter((n) => n > 0))) : [];
    if (!lista.length) throw new Error('Selecione ao menos uma solicitação.');
    if (lista.length > 200) throw new Error('Selecione no máximo 200 de cada vez.');
    if (aprovar !== true && txt(obs, 500).length < 5) throw new Error('Para recusar, escreva o motivo da recusa: ele vai para todas as selecionadas e o colaborador vê.');
    const feitas: string[] = [], erros: string[] = [];
    for (const id of lista) {
      try { feitas.push(await decidirUm(s, id, aprovar, obs, true)); } catch (e) { erros.push((e as Error).message); }
    }
    await logAcesso(s.login, 'rh-ajuste-lote', feitas.length + ' ' + (aprovar === true ? 'aprovadas' : 'recusadas') + (erros.length ? ', ' + erros.length + ' com erro' : ''));
    return { feitas: feitas.length, protocolos: feitas, erros };
  }
  async function decidirUm(s: any, id: unknown, aprovar: unknown, obs: unknown, lote = false): Promise<any> {
    const a = await ajusteDaEmpresa(id);
    if (a.status !== 'pendente') throw new Error('Esta solicitação já foi decidida (' + a.status + ').');
    const observacao = txt(obs, 500);
    if (aprovar !== true && observacao.length < 5) throw new Error('Para recusar, escreva o motivo da recusa: ele fica no histórico e o colaborador vê.');
    erroDb((await db.from('rh_ajustes').update({ status: aprovar === true ? 'aprovado' : 'recusado', decidido_por: s.login, decidido_em: new Date().toISOString(), observacao_gestor: observacao || (lote ? 'Aceita em lote' : '') }).eq('id', a.id)).error);
    if (lote) return a.protocolo;
    await logAcesso(s.login, 'rh-ajuste', a.protocolo + ' ' + (aprovar === true ? 'aprovado' : 'recusado'));
    return true;
  }
  // operadores da CPUSIS que podem ser responsáveis por uma empresa
  async function operadores() {
    const { data } = await db.from('usuarios').select('login, nome, perfil, ativo').in('perfil', ['admin', 'cpusis']);
    return (data || []).filter((u: any) => u.ativo !== false).map((u: any) => ({ login: u.login, nome: u.nome || u.login }));
  }
  async function portalRhOperadores(token: unknown) { await cpusis(token); return operadores(); }
  // avisos: solicitações aguardando decisão, por empresa; "minhas" = empresas em que sou o responsável (ou sem responsável)
  async function portalRhAvisos(token: unknown) {
    const s = await cpusis(token);
    const [{ data: aj }, { data: emps }] = await Promise.all([
      db.from('rh_ajustes').select('empresa_id, criado_em').eq('status', 'pendente'),
      db.from('rh_empresas').select('id, cliente, config, ativo'),
    ]);
    const por: Record<number, { n: number; desde: string }> = {};
    for (const a of aj || []) { const x = por[a.empresa_id] = por[a.empresa_id] || { n: 0, desde: a.criado_em }; x.n++; if (a.criado_em < x.desde) x.desde = a.criado_em; }
    const empresas = (emps || []).filter((e: any) => por[e.id]).map((e: any) => {
      const resp = String(e.config?.responsavel || '');
      return { id: e.id, cliente: e.cliente, n: por[e.id].n, desde: por[e.id].desde, responsavel: resp, minha: !resp || resp === s.login };
    }).sort((a: any, b: any) => Number(b.minha) - Number(a.minha) || b.n - a.n);
    return { total: empresas.reduce((t: number, e: any) => t + e.n, 0), minhas: empresas.filter((e: any) => e.minha).reduce((t: number, e: any) => t + e.n, 0), empresas };
  }
  // lançamento do próprio RH (ex.: atestado entregue em papel): fica registrado como pedido do gestor e já aprovado, com o histórico das duas etapas
  async function portalRhLancarAjuste(token: unknown, empresaId: unknown, x: any) {
    const s = await cpusis(token);
    const e = await empresa(empresaId);
    const tipo = String(x?.tipo || '');
    if (!TIPOS_AJ[tipo]) throw new Error('Tipo inválido.');
    const { data: c } = await db.from('rh_colaboradores').select('id, empresa_id').eq('id', Number(x?.colaborador_id)).maybeSingle();
    if (!c || c.empresa_id !== e.id) throw new Error('Colaborador não encontrado.');
    const data = String(x?.data || ''), fim = String(x?.data_fim || data), motivo = txt(x?.motivo, 500);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !/^\d{4}-\d{2}-\d{2}$/.test(fim) || fim < data) throw new Error('Datas inválidas.');
    if (motivo.length < 5) throw new Error('Explique o motivo.');
    if (tipo === 'inclusao' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(x?.hora || ''))) throw new Error('Informe o horário (HH:MM).');
    const linha: any = { empresa_id: e.id, colaborador_id: c.id, tipo, data, data_fim: ['atestado', 'falta_justificada', 'abono', 'ferias', 'folga'].includes(tipo) ? fim : null,
      hora: tipo === 'inclusao' ? x.hora : null, motivo, origem: 'gestor', pedido_por: s.login, status: 'pendente', ip: '' };
    const { data: r, error } = await db.from('rh_ajustes').insert(linha).select('id, protocolo').single(); erroDb(error);
    erroDb((await db.from('rh_ajustes').update({ status: 'aprovado', decidido_por: s.login, decidido_em: new Date().toISOString(), observacao_gestor: 'Lançado pelo RH' }).eq('id', r!.id)).error);
    await logAcesso(s.login, 'rh-ajuste', r!.protocolo + ' lançado pelo RH');
    return { protocolo: r!.protocolo };
  }
  async function portalRhAnexo(token: unknown, id: unknown) {
    await cpusis(token);
    const a = await ajusteDaEmpresa(id);
    if (!a.anexo) throw new Error('Esta solicitação não tem anexo.');
    const { data, error } = await db.storage.from('rh-anexos').createSignedUrl(a.anexo, 300);
    if (error) throw new Error('Não foi possível abrir o anexo: ' + error.message);
    return { url: data!.signedUrl, nome: a.anexo_nome, tipo: a.anexo_tipo, sha256: a.anexo_hash };
  }
  async function portalRhHistorico(token: unknown, id: unknown) {
    await cpusis(token);
    const a = await ajusteDaEmpresa(id);
    const { data } = await db.from('rh_ajustes_log').select('evento, por, em, detalhe').eq('ajuste_id', a.id).order('em');
    return { protocolo: a.protocolo, eventos: data || [] };
  }

  // ---------- horas extras, banco de horas e fechamento do mês
  const cfgDe = (e: any) => cfgHoras(e.config?.horas);
  async function portalRhSalvarHoras(token: unknown, empresaId: unknown, x: any) {
    const s = await cpusis(token);
    const e = await empresa(empresaId);
    const novo = cfgHoras(x, true), antigo = cfgDe(e);
    // o período do banco não muda no meio: só se nenhum mês dele estiver fechado
    if (antigo.regime === 'banco_horas' && antigo.banco.inicio && (antigo.banco.inicio !== novo.banco.inicio || antigo.banco.meses !== novo.banco.meses)) {
      const { data: f } = await db.from('rh_fechamentos').select('mes').eq('empresa_id', e.id).eq('status', 'fechado').gte('mes', antigo.banco.inicio.slice(0, 7)).limit(1);
      if ((f || []).length) throw new Error('O banco de horas já tem mês fechado neste período. Para mudar o início ou a duração, reabra os meses ou espere o fim do período.');
    }
    erroDb((await db.from('rh_empresas').update({ config: { ...(e.config || {}), horas: novo }, atualizado_em: new Date().toISOString() }).eq('id', e.id)).error);
    await logAcesso(s.login, 'rh-horas-config', e.cliente + ' · ' + novo.regime);
    return novo;
  }
  // carrega tudo o que a apuração precisa (com folga de uma semana antes e depois, para a conta da troca de folga)
  async function carregarApuracao(e: any, de: string, ate: string, colabIds?: number[]) {
    let qc = db.from('rh_colaboradores').select('*').eq('empresa_id', e.id).order('nome');
    if (colabIds) qc = qc.in('id', colabIds);
    const [{ data: col }, { data: esc }] = await Promise.all([qc, db.from('rh_escalas').select('*').eq('empresa_id', e.id)]);
    const ids = (col || []).map((c: any) => c.id);
    const de2 = segundaDe(de), ate2 = addDias(segundaDe(ate), 6);
    const [{ data: marc }, { data: aj }, diasEsp] = ids.length ? await Promise.all([
      db.from('rh_marcacoes').select('id, colaborador_id, nsr, data_hora, metodo, origem, dist_m').in('colaborador_id', ids).gte('data_hora', de2 + 'T05:00:00Z').lt('data_hora', addDias(ate2, 1) + 'T05:00:00Z').order('data_hora'),
      db.from('rh_ajustes').select('*').in('colaborador_id', ids).gte('data', addDias(de2, -31)).lte('data', ate2),
      diasSemExpediente(e.id, de2, ate2),
    ]) : [{ data: [] }, { data: [] }, []];
    return { col: col || [], esc: esc || [], marc: marc || [], aj: aj || [], diasEsp };
  }
  function apurarTodos(e: any, d: any, de: string, ate: string, cfg: CfgHoras, h = hoje()) {
    return d.col.filter((c: any) => c.ativo || (c.demissao && c.demissao >= de)).map((c: any) => {
      const r = apurarColaborador({ colab: c, empresa: e, escala: d.esc.find((x: any) => x.id === c.escala_id), de, ate,
        marc: d.marc.filter((m: any) => m.colaborador_id === c.id), ajustes: d.aj.filter((a: any) => a.colaborador_id === c.id), diasEsp: d.diasEsp, hoje: h, cfg });
      return { c, ...r };
    });
  }
  const fimDoMes = (m: string) => addDias(addDias(m + '-01', 32).slice(0, 7) + '-01', -1);
  const nomeC = (c: any) => [c.nome, c.sobrenome].filter(Boolean).join(' ');
  // saldo do banco de horas já fechado (lançamentos gravados) por colaborador
  async function saldosBanco(ids: number[], ateMes?: string) {
    if (!ids.length) return new Map<number, number>();
    let q = db.from('rh_banco_horas').select('colaborador_id, minutos, competencia').in('colaborador_id', ids);
    if (ateMes) q = q.lte('competencia', ateMes);
    const { data } = await q;
    const m = new Map<number, number>();
    for (const l of data || []) m.set(l.colaborador_id, (m.get(l.colaborador_id) || 0) + l.minutos);
    return m;
  }
  // monta o fechamento de um mês (prévia ou para gravar)
  async function montarFechamento(e: any, mes: string) {
    const cfg = cfgDe(e), de = mes + '-01', ate = fimDoMes(mes), h = hoje();
    const d = await carregarApuracao(e, de, ate);
    const lista = apurarTodos(e, d, de, ate, cfg, h);
    const per = periodoBanco(cfg, mes);
    const saldoAnt = await saldosBanco(lista.map((x: any) => x.c.id), mesAnterior(mes));
    // ajustes de meses já fechados que foram aceitos depois do fechamento (vão como retroativos)
    const { data: fAnt } = await db.from('rh_fechamentos').select('mes, fechado_em').eq('empresa_id', e.id).eq('status', 'fechado').lt('mes', mes).order('mes', { ascending: false }).limit(3);
    const retro: any[] = [];
    for (const f of fAnt || []) {
      const { data: aj } = await db.from('rh_ajustes').select('*').eq('empresa_id', e.id).eq('status', 'aprovado').gte('data', f.mes + '-01').lte('data', fimDoMes(f.mes)).gt('decidido_em', f.fechado_em);
      for (const a of aj || []) { const c = d.col.find((x: any) => x.id === a.colaborador_id); retro.push({ colaborador: c ? nomeC(c) : '?', protocolo: a.protocolo, tipo: a.tipo, data: a.data, data_fim: a.data_fim, hora: a.hora, mesFechado: f.mes }); }
    }
    const colaboradores = lista.map((x: any) => {
      const t = x.tot, demitido = x.c.demissao && x.c.demissao <= ate;
      let banco: any = null;
      if (x.regime === 'banco_horas') {
        const anterior = saldoAnt.get(x.c.id) || 0, liquidacao: any[] = [];
        let final = anterior + t.bancoCredito - t.bancoDebito;
        const lim = cfg.banco.limite_credito_h * 60;
        if (lim && final > lim) { liquidacao.push({ tipo: 'excedente', min: final - lim }); final = lim; }
        if ((per?.ultimoMes || demitido) && final !== 0) {
          if (final > 0) liquidacao.push({ tipo: 'pagamento', min: final });
          else liquidacao.push({ tipo: cfg.banco.saldo_negativo === 'perdoar' ? 'perdao' : 'desconto', min: -final });
          final = 0;
        }
        banco = { anterior, credito: t.bancoCredito, debito: t.bancoDebito, liquidacao, final, periodo: per, semPeriodo: !per };
      }
      return {
        id: x.c.id, nome: nomeC(x.c), cpf: x.c.cpf, cargo: x.c.cargo, cbo: x.c.cbo, regime: x.regime, admissao: x.c.admissao, demissao: x.c.demissao,
        totais: { previsto: t.previsto, trabalhado: t.trabalhado, he50: t.he50, he100: t.he100, desconto: t.desconto, faltas: t.faltas, atestados: t.atestados, justificadas: t.justificadas, suprimido: t.suprimido, diasTrabalhados: t.diasTrabalhados },
        pendencias: t.pendentes.map((p: any) => ({ ...p, tratamento: p.status === 'ausente' || (p.status === 'aguardando' && /Não bateu/.test(p.msg)) ? 'Entra como falta' : 'Conta só as horas com par de batidas' })),
        alertas: t.alertas, banco, lancamentos: lancamentos(t, x.regime, cfg, banco || undefined),
      };
    });
    return { mes, de, ate, hoje: h, terminou: ate < h, empresa: { id: e.id, razao: e.razao || e.cliente, cliente: e.cliente, cnpj: e.cnpj, contabilidade: e.contabilidade }, cfg, regra: regraJornada(ate),
      colaboradores, retroativos: retro, pendencias: colaboradores.reduce((s: number, c: any) => s + c.pendencias.length, 0) };
  }
  async function portalRhFechamento(token: unknown, empresaId: unknown, mes: unknown) {
    await cpusis(token);
    const e = await empresa(empresaId);
    const m = /^\d{4}-\d{2}$/.test(String(mes)) ? String(mes) : mesAnterior(hoje().slice(0, 7));
    const { data: f } = await db.from('rh_fechamentos').select('*').eq('empresa_id', e.id).eq('mes', m).maybeSingle();
    const { data: hist } = await db.from('rh_fechamentos').select('mes, status, fechado_em, fechado_por, pendencias').eq('empresa_id', e.id).order('mes', { ascending: false }).limit(12);
    if (f && f.status === 'fechado') return { fechado: true, fechamento: f.dados, fechado_por: f.fechado_por, fechado_em: f.fechado_em, hash: f.hash, historico: f.historico || [], meses: hist || [] };
    return { fechado: false, previa: await montarFechamento(e, m), historico: f?.historico || [], meses: hist || [] };
  }
  async function portalRhFecharMes(token: unknown, empresaId: unknown, mes: unknown, comPendencias: unknown) {
    const s = await cpusis(token);
    const e = await empresa(empresaId);
    const m = String(mes || '');
    if (!/^\d{4}-\d{2}$/.test(m)) throw new Error('Mês inválido.');
    const { data: f } = await db.from('rh_fechamentos').select('*').eq('empresa_id', e.id).eq('mes', m).maybeSingle();
    if (f?.status === 'fechado') throw new Error('Este mês já está fechado.');
    const { data: aberto } = await db.from('rh_fechamentos').select('mes').eq('empresa_id', e.id).eq('status', 'reaberto').lt('mes', m).limit(1);
    if ((aberto || []).length) throw new Error('O mês ' + aberto![0].mes.split('-').reverse().join('/') + ' foi reaberto e precisa ser fechado antes.');
    const dados = await montarFechamento(e, m);
    if (!dados.terminou) throw new Error('O mês ainda não terminou: só dá para fechar a partir de ' + addDias(dados.ate, 1).split('-').reverse().join('/') + '.');
    if (dados.pendencias && comPendencias !== true) throw new Error('PENDENCIAS');
    const agora = new Date().toISOString();
    const snap = { ...dados, fechado_por: s.login, fechado_em: agora };
    const hash = await sha256Hex(JSON.stringify(snap));
    const historico = [...(f?.historico || []), { evento: 'fechado', por: s.login, em: agora, pendencias: dados.pendencias }];
    erroDb((await db.from('rh_fechamentos').upsert({ empresa_id: e.id, mes: m, status: 'fechado', dados: snap, fechado_por: s.login, fechado_em: agora, pendencias: dados.pendencias, hash, historico, atualizado_em: agora })).error);
    // banco de horas: grava o movimento do mês e a liquidação
    const linhas: any[] = [];
    for (const c of dados.colaboradores) {
      if (!c.banco) continue;
      const b = c.banco, base = { empresa_id: e.id, colaborador_id: c.id, competencia: m, criado_por: s.login };
      if (b.credito) linhas.push({ ...base, tipo: 'credito', minutos: b.credito, descricao: 'Horas a mais no mês' });
      if (b.debito) linhas.push({ ...base, tipo: 'debito', minutos: -b.debito, descricao: 'Horas a menos no mês (atrasos, saídas, folgas compensadas)' });
      for (const l of b.liquidacao) linhas.push({ ...base, tipo: l.tipo === 'excedente' ? 'pagamento' : l.tipo, minutos: l.tipo === 'excedente' || l.tipo === 'pagamento' ? -l.min : l.min,
        descricao: l.tipo === 'excedente' ? 'Acima do limite do banco: pago como hora extra' : l.tipo === 'pagamento' ? 'Saldo positivo pago como hora extra' : l.tipo === 'desconto' ? 'Saldo negativo descontado na folha' : 'Saldo negativo perdoado' });
    }
    if (linhas.length) erroDb((await db.from('rh_banco_horas').insert(linhas)).error);
    await logAcesso(s.login, 'rh-fechamento', e.cliente + ' ' + m + (dados.pendencias ? ' com ' + dados.pendencias + ' pendência(s)' : ''));
    return { hash, pendencias: dados.pendencias };
  }
  async function portalRhReabrirMes(token: unknown, empresaId: unknown, mes: unknown, motivo: unknown) {
    const s = await cpusis(token);
    if (perfilDe(s) !== 'admin') throw new Error('Só o administrador pode reabrir um mês fechado.');
    const e = await empresa(empresaId);
    const m = String(mes || ''), mot = txt(motivo, 300);
    if (mot.length < 5) throw new Error('Escreva o motivo da reabertura (fica no histórico).');
    const { data: f } = await db.from('rh_fechamentos').select('*').eq('empresa_id', e.id).eq('mes', m).maybeSingle();
    if (!f || f.status !== 'fechado') throw new Error('Este mês não está fechado.');
    const { data: depois } = await db.from('rh_fechamentos').select('mes').eq('empresa_id', e.id).eq('status', 'fechado').gt('mes', m).limit(1);
    if ((depois || []).length) throw new Error('Reabra antes o mês mais recente (' + depois![0].mes.split('-').reverse().join('/') + ').');
    // estorna o banco de horas daquele fechamento (os lançamentos nunca são apagados)
    const { data: lb } = await db.from('rh_banco_horas').select('colaborador_id, minutos').eq('empresa_id', e.id).eq('competencia', m);
    const soma = new Map<number, number>(); for (const l of lb || []) soma.set(l.colaborador_id, (soma.get(l.colaborador_id) || 0) + l.minutos);
    const est = [...soma].filter(([, v]) => v).map(([cid, v]) => ({ empresa_id: e.id, colaborador_id: cid, competencia: m, tipo: 'estorno', minutos: -v, descricao: 'Estorno: mês reaberto (' + mot + ')', criado_por: s.login }));
    if (est.length) erroDb((await db.from('rh_banco_horas').insert(est)).error);
    const agora = new Date().toISOString();
    erroDb((await db.from('rh_fechamentos').update({ status: 'reaberto', historico: [...(f.historico || []), { evento: 'reaberto', por: s.login, em: agora, motivo: mot, hashAnterior: f.hash }], atualizado_em: agora }).eq('empresa_id', e.id).eq('mes', m)).error);
    await logAcesso(s.login, 'rh-reabertura', e.cliente + ' ' + m + ' · ' + mot);
    return true;
  }
  // banco de horas: saldo de cada colaborador (fechado + prévia dos meses ainda abertos do período)
  async function portalRhBanco(token: unknown, empresaId: unknown) {
    await cpusis(token);
    const e = await empresa(empresaId);
    const cfg = cfgDe(e), h = hoje(), mesAtual = h.slice(0, 7);
    const { data: col } = await db.from('rh_colaboradores').select('id, nome, sobrenome, cargo, regime_horas, ativo, demissao').eq('empresa_id', e.id).order('nome');
    const doBanco = (col || []).filter((c: any) => c.ativo && (c.regime_horas || cfg.regime) === 'banco_horas');
    const saldos = await saldosBanco(doBanco.map((c: any) => c.id));
    const { data: ult } = await db.from('rh_fechamentos').select('mes').eq('empresa_id', e.id).eq('status', 'fechado').order('mes', { ascending: false }).limit(1).maybeSingle();
    const per = periodoBanco(cfg, mesAtual);
    // prévia: meses depois do último fechado (dentro do período atual) até hoje
    let desde = ult ? addDias(fimDoMes(ult.mes), 1) : (per ? per.inicio + '-01' : mesAtual + '-01');
    if (per && desde < per.inicio + '-01') desde = per.inicio + '-01';
    const previa = new Map<number, { credito: number; debito: number }>();
    if (doBanco.length && desde <= h) {
      const d = await carregarApuracao(e, desde, h, doBanco.map((c: any) => c.id));
      for (const x of apurarTodos(e, d, desde, h, cfg, h)) previa.set(x.c.id, { credito: x.tot.bancoCredito, debito: x.tot.bancoDebito });
    }
    return {
      cfg, periodo: per, hoje: h, ultimoFechado: ult?.mes || null, previaDesde: desde,
      colaboradores: doBanco.map((c: any) => { const fe = saldos.get(c.id) || 0, p = previa.get(c.id) || { credito: 0, debito: 0 };
        return { id: c.id, nome: nomeC(c), cargo: c.cargo, fechado: fe, credito: p.credito, debito: p.debito, projetado: fe + p.credito - p.debito, proprio: !!c.regime_horas }; }),
      foraDoBanco: (col || []).filter((c: any) => c.ativo && (c.regime_horas || cfg.regime) !== 'banco_horas').map((c: any) => nomeC(c)),
    };
  }
  async function portalRhBancoExtrato(token: unknown, colabId: unknown) {
    await cpusis(token);
    const { data: c } = await db.from('rh_colaboradores').select('id, nome, sobrenome, empresa_id').eq('id', Number(colabId)).maybeSingle();
    if (!c) throw new Error('Colaborador não encontrado.');
    const { data } = await db.from('rh_banco_horas').select('competencia, tipo, minutos, descricao, criado_por, criado_em').eq('colaborador_id', c.id).order('criado_em');
    return { nome: nomeC(c), lancamentos: data || [] };
  }
  async function portalRhBancoAjuste(token: unknown, colabId: unknown, minutos: unknown, motivo: unknown) {
    const s = await cpusis(token);
    const { data: c } = await db.from('rh_colaboradores').select('id, nome, empresa_id').eq('id', Number(colabId)).maybeSingle();
    if (!c) throw new Error('Colaborador não encontrado.');
    const mnt = Math.round(Number(minutos)), mot = txt(motivo, 300);
    if (!isFinite(mnt) || !mnt || Math.abs(mnt) > 500 * 60) throw new Error('Informe as horas do ajuste (positivo para crédito, negativo para débito).');
    if (mot.length < 5) throw new Error('Explique o motivo (ex.: saldo trazido do sistema anterior).');
    erroDb((await db.from('rh_banco_horas').insert({ empresa_id: c.empresa_id, colaborador_id: c.id, competencia: hoje().slice(0, 7), tipo: 'ajuste', minutos: mnt, descricao: mot, criado_por: s.login })).error);
    await logAcesso(s.login, 'rh-banco-ajuste', c.nome + ' ' + fmtH(mnt, true) + ' · ' + mot);
    return true;
  }

  async function portalRhSalvarEscala(token: unknown, empresaId: unknown, x: any) {
    const s = await cpusis(token);
    const e = await empresa(empresaId);
    const nome = txt(x?.nome, 80);
    if (!nome) throw new Error('Dê um nome para a escala.');
    const tipo = x?.tipo === 'ciclo' ? 'ciclo' : 'semanal';
    const linha: any = {
      empresa_id: e.id, nome, tipo, regime_especial: !!x?.regime_especial, base_legal: txt(x?.base_legal, 300),
      tolerancia_min: Math.max(0, Math.min(10, Number(x?.tolerancia_min ?? 5))), ativo: x?.ativo !== false, atualizado_em: new Date().toISOString(),
      dias: tipo === 'semanal' ? ((Array.isArray(x?.ciclo?.semanas) && x.ciclo.semanas.length > 1 ? x.ciclo.semanas[0] : x?.dias) || []).slice(0, 7).map((d: any) => (d?.trabalha ? { trabalha: true, e1: txt(d.e1, 5), s1: txt(d.s1, 5), e2: txt(d.e2, 5), s2: txt(d.s2, 5) } : { trabalha: false })) : [],
      ciclo: tipo === 'semanal' && Array.isArray(x?.ciclo?.semanas) && x.ciclo.semanas.length > 1
        ? { semanas: x.ciclo.semanas.slice(0, 8).map((w: any) => (Array.isArray(w) ? w : []).slice(0, 7).map((d: any) => (d?.trabalha ? { trabalha: true, e1: txt(d.e1, 5), s1: txt(d.s1, 5), e2: txt(d.e2, 5), s2: txt(d.s2, 5) } : { trabalha: false }))), data_base: txt(x?.ciclo?.data_base, 10) }
        : tipo === 'ciclo' ? { trabalho_h: Number(x?.ciclo?.trabalho_h) || 0, folga_h: Number(x?.ciclo?.folga_h) || 0, data_base: txt(x?.ciclo?.data_base, 10), e1: txt(x?.ciclo?.e1, 5), s1: txt(x?.ciclo?.s1, 5), e2: txt(x?.ciclo?.e2, 5), s2: txt(x?.ciclo?.s2, 5) } : {},
    };
    const analise = validarEscala(linha);
    if (analise.erros.length) return { ok: false, analise };
    let id = Number(x?.id) || 0;
    if (id) {
      const { data: atual } = await db.from('rh_escalas').select('empresa_id').eq('id', id).maybeSingle();
      if (!atual || atual.empresa_id !== e.id) throw new Error('Escala não encontrada.');
      erroDb((await db.from('rh_escalas').update(linha).eq('id', id)).error);
    } else {
      const { data, error } = await db.from('rh_escalas').insert(linha).select('id').single(); erroDb(error); id = data!.id;
    }
    await logAcesso(s.login, 'rh-escala', e.cliente + ' · ' + nome);
    return { ok: true, id, analise };
  }

  async function portalRhSalvarColaborador(token: unknown, empresaId: unknown, x: any) {
    const s = await cpusis(token);
    const e = await empresa(empresaId);
    const nome = txt(x?.nome, 60), sobrenome = txt(x?.sobrenome, 100), cpf = soDig(x?.cpf);
    if (nome.length < 2) throw new Error('Informe o nome.');
    if (!sobrenome) throw new Error('Informe o sobrenome.');
    if (!cpfValido(cpf)) throw new Error('CPF inválido.');
    if (!dataOk(x?.admissao) || !dataOk(x?.demissao) || !dataOk(x?.inicio_ponto)) throw new Error('Data inválida (use o calendário).');
    if (!x?.admissao) throw new Error('Informe a data do registro em carteira.');
    if (x?.inicio_ponto && x.inicio_ponto < x.admissao) throw new Error('O início do ponto não pode ser antes do registro em carteira.');
    const cbo = soDig(x?.cbo);
    if (!cbo) throw new Error('Escolha o cargo pela lista do CBO (código ou nome da função).');
    { const { data: k } = await db.from('rh_cbo').select('codigo').eq('codigo', cbo).maybeSingle(); if (!k) throw new Error('Código CBO não encontrado na tabela oficial.'); }
    const acesso = x?.acesso_ponto !== false;
    const pis = soDig(x?.pis);
    if (pis && pis.length !== 11) throw new Error('PIS/NIS com 11 números, ou deixe em branco.');
    let escala_id: number | null = Number(x?.escala_id) || null;
    if (escala_id) { const { data: es } = await db.from('rh_escalas').select('empresa_id').eq('id', escala_id).maybeSingle(); if (!es || es.empresa_id !== e.id) throw new Error('Escala inválida.'); }
    const ap = (Array.isArray(x?.aparelhos) ? x.aparelhos : []).filter((a: string) => ['celular', 'tablet', 'pc'].includes(a));
    const linha: any = {
      empresa_id: e.id, nome, sobrenome, cpf, pis, cbo, cargo: txt(x?.cargo, 80), admissao: x?.admissao || null, inicio_ponto: x?.inicio_ponto || null, acesso_ponto: acesso, regime_horas: ['hora_extra', 'banco_horas'].includes(x?.regime_horas) ? x.regime_horas : null, celular: soDig(x?.celular).slice(0, 13), email: txt(x?.email, 120).toLowerCase(),
      escala_id, aparelhos: ap.length ? ap : ['celular'], so_no_local: x?.so_no_local !== false, externo: !!x?.externo, atualizado_em: new Date().toISOString(),
    };
    if (x?.biometria === 'recusou') linha.biometria = 'recusou';
    let id = Number(x?.id) || 0, senha: string | null = null;
    if (id) {
      const { data: atual } = await db.from('rh_colaboradores').select('empresa_id, biometria, login').eq('id', id).maybeSingle();
      if (!atual || atual.empresa_id !== e.id) throw new Error('Colaborador não encontrado.');
      if (x?.biometria === 'pendente' && atual.biometria === 'recusou') linha.biometria = 'pendente';
      // ganhou acesso ao ponto (ou foi cadastrado antes sem CPF): login = CPF e senha inicial; perdeu o acesso: login e senha apagados
      if (acesso && !atual.login) { senha = senhaTemporaria(); linha.login = await loginLivre(cpf); linha.senha_hash = await ctx.novoHash(senha); linha.trocar_senha = true; }
      if (!acesso && atual.login) { linha.login = null; linha.senha_hash = ''; linha.trocar_senha = true; }
      const { error } = await db.from('rh_colaboradores').update(linha).eq('id', id);
      if (error && /duplicate|unique/i.test(error.message)) throw new Error('Já existe um colaborador com este CPF nesta empresa.');
      erroDb(error);
    } else {
      if (acesso) { senha = senhaTemporaria(); linha.login = await loginLivre(cpf); linha.senha_hash = await ctx.novoHash(senha); linha.trocar_senha = true; }
      const { data, error } = await db.from('rh_colaboradores').insert(linha).select('id, login').single();
      if (error && /rh_colaboradores_empresa_id_cpf_key|duplicate key.*cpf/i.test(error.message)) throw new Error('Já existe um colaborador com este CPF nesta empresa.');
      erroDb(error); id = data!.id;
    }
    await logAcesso(s.login, 'rh-colaborador', e.cliente + ' · ' + nome + ' ' + sobrenome);
    const { data: c } = await db.from('rh_colaboradores').select('*').eq('id', id).single();
    const tit = await titulosCbo([c.cbo]);
    return { colaborador: { ...limpaColab(c), cbo_titulo: tit[c.cbo] || '' }, senha };
  }
  // login do app de ponto: o CPF; se o mesmo CPF já trabalha em outra empresa do portal, CPF + sufixo
  async function loginLivre(cpf: string) {
    for (let i = 0; i < 50; i++) {
      const l = i ? cpf + '-' + (i + 1) : cpf;
      const { data } = await db.from('rh_colaboradores').select('id').eq('login', l).maybeSingle();
      if (!data) return l;
    }
    throw new Error('Não foi possível gerar o login.');
  }

  async function portalRhNovaSenha(token: unknown, colabId: unknown) {
    const s = await cpusis(token);
    const { data: c } = await db.from('rh_colaboradores').select('id, nome, login, empresa_id').eq('id', Number(colabId)).maybeSingle();
    if (!c) throw new Error('Colaborador não encontrado.');
    if (!c.login) throw new Error('Este colaborador não tem acesso ao ponto. Marque "Tem acesso ao app de ponto" e salve.');
    const senha = senhaTemporaria();
    erroDb((await db.from('rh_colaboradores').update({ senha_hash: await ctx.novoHash(senha), trocar_senha: true, atualizado_em: new Date().toISOString() }).eq('id', c.id)).error);
    await logAcesso(s.login, 'rh-senha', c.nome);
    return { login: c.login, senha };
  }

  // desligamento: o colaborador sai do ponto e o modelo do rosto é apagado (LGPD); as marcações ficam guardadas
  async function portalRhDesligar(token: unknown, colabId: unknown, data: unknown) {
    const s = await cpusis(token);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data))) throw new Error('Informe a data do desligamento.');
    const { data: c } = await db.from('rh_colaboradores').select('id, nome').eq('id', Number(colabId)).maybeSingle();
    if (!c) throw new Error('Colaborador não encontrado.');
    erroDb((await db.from('rh_colaboradores').update({ ativo: false, demissao: data, biometria: 'pendente', atualizado_em: new Date().toISOString() }).eq('id', c.id)).error);
    erroDb((await db.from('rh_biometria').delete().eq('colaborador_id', c.id)).error);
    await logAcesso(s.login, 'rh-desligar', c.nome + ' · ' + data);
    return true;
  }
  async function portalRhReativar(token: unknown, colabId: unknown) {
    const s = await cpusis(token);
    const { data: c } = await db.from('rh_colaboradores').select('id, nome').eq('id', Number(colabId)).maybeSingle();
    if (!c) throw new Error('Colaborador não encontrado.');
    erroDb((await db.from('rh_colaboradores').update({ ativo: true, demissao: null, atualizado_em: new Date().toISOString() }).eq('id', c.id)).error);
    await logAcesso(s.login, 'rh-reativar', c.nome);
    return true;
  }

  return { portalRhEmpresas, portalRhAtivarEmpresa, portalRhEmpresa, portalRhConsultarCnpj, portalRhCbo, portalRhPontoMes, portalRhSolicitacoes, portalRhDecidirVarios, portalRhOperadores, portalRhAvisos, portalRhSalvarHoras, portalRhFechamento, portalRhFecharMes, portalRhReabrirMes, portalRhBanco, portalRhBancoExtrato, portalRhBancoAjuste, portalRhDecidir, portalRhLancarAjuste, portalRhAnexo, portalRhHistorico, portalRhFeriados, portalRhSalvarFeriado, portalRhExcluirFeriado, portalRhFolgasSemana, portalRhMes, portalRhSalvarEmpresa, portalRhSalvarEscala, portalRhSalvarColaborador, portalRhNovaSenha, portalRhDesligar, portalRhReativar };
}
