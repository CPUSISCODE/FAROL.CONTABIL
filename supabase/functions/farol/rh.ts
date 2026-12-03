// Farol Contábil — RH: colaboradores, escalas e ponto eletrônico (REP-P, Portaria MTP 671/2021).
// Etapa 1 (03/12/2026): empresas, escalas (já com a 5x2 da EC 141/2026) e colaboradores. Só a equipe CPUSIS.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';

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
function senhaTemporaria(): string {
  const a = 'abcdefghjkmnpqrstuvwxyz', n = '23456789', b = new Uint8Array(8); crypto.getRandomValues(b);
  return Array.from(b).map((x, i) => (i < 5 ? a[x % a.length] : n[x % n.length])).join('');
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

  const limpaColab = (c: any) => { const { senha_hash, pin_hash, ...r } = c; return { ...r, tem_senha: !!senha_hash, tem_pin: !!pin_hash }; };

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
    return { empresas: (emps || []).map((e: any) => ({ ...e, colaboradores: nCol[e.id] || 0 })), disponiveis, regra: regraJornada(hoje()), fases: FASES };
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
    return { empresa: e, escalas, colaboradores: (col || []).map(limpaColab), modelos: MODELOS, regra: regraJornada(hoje()), regraEscalas: regraJornada(refEscalas()), fases: FASES, hoje: hoje() };
  }

  async function portalRhSalvarEmpresa(token: unknown, id: unknown, d: any) {
    const s = await cpusis(token);
    const e = await empresa(id);
    const cnpj = soDig(d?.cnpj);
    if (cnpj && cnpj.length !== 14 && cnpj.length !== 11) throw new Error('CNPJ (ou CPF do empregador) inválido.');
    const c = d?.config || {};
    const config = {
      endereco: txt(d?.endereco ?? e.config?.endereco, 300),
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
    const nome = txt(x?.nome, 120), cpf = soDig(x?.cpf);
    if (nome.length < 3) throw new Error('Informe o nome completo.');
    if (!cpfValido(cpf)) throw new Error('CPF inválido.');
    if (!dataOk(x?.admissao) || !dataOk(x?.demissao)) throw new Error('Data inválida (use o calendário).');
    const pis = soDig(x?.pis);
    if (pis && pis.length !== 11) throw new Error('PIS/NIS com 11 números, ou deixe em branco.');
    let escala_id: number | null = Number(x?.escala_id) || null;
    if (escala_id) { const { data: es } = await db.from('rh_escalas').select('empresa_id').eq('id', escala_id).maybeSingle(); if (!es || es.empresa_id !== e.id) throw new Error('Escala inválida.'); }
    const ap = (Array.isArray(x?.aparelhos) ? x.aparelhos : []).filter((a: string) => ['celular', 'tablet', 'pc'].includes(a));
    const linha: any = {
      empresa_id: e.id, nome, cpf, pis, cargo: txt(x?.cargo, 80), admissao: x?.admissao || null, celular: soDig(x?.celular).slice(0, 13), email: txt(x?.email, 120).toLowerCase(),
      escala_id, aparelhos: ap.length ? ap : ['celular'], so_no_local: x?.so_no_local !== false, externo: !!x?.externo, atualizado_em: new Date().toISOString(),
    };
    if (x?.biometria === 'recusou') linha.biometria = 'recusou';
    let id = Number(x?.id) || 0, senha: string | null = null;
    if (id) {
      const { data: atual } = await db.from('rh_colaboradores').select('empresa_id, biometria, login').eq('id', id).maybeSingle();
      if (!atual || atual.empresa_id !== e.id) throw new Error('Colaborador não encontrado.');
      if (x?.biometria === 'pendente' && atual.biometria === 'recusou') linha.biometria = 'pendente';
      // cadastrado antes sem CPF (dados de teste ou importados): ao completar o CPF, ganha o login e a senha inicial
      if (!atual.login) { senha = senhaTemporaria(); linha.login = await loginLivre(cpf); linha.senha_hash = await ctx.novoHash(senha); linha.trocar_senha = true; }
      const { error } = await db.from('rh_colaboradores').update(linha).eq('id', id);
      if (error && /duplicate|unique/i.test(error.message)) throw new Error('Já existe um colaborador com este CPF nesta empresa.');
      erroDb(error);
    } else {
      senha = senhaTemporaria();
      linha.login = await loginLivre(cpf);
      linha.senha_hash = await ctx.novoHash(senha); linha.trocar_senha = true;
      const { data, error } = await db.from('rh_colaboradores').insert(linha).select('id, login').single();
      if (error && /rh_colaboradores_empresa_id_cpf_key|duplicate key.*cpf/i.test(error.message)) throw new Error('Já existe um colaborador com este CPF nesta empresa.');
      erroDb(error); id = data!.id;
    }
    await logAcesso(s.login, 'rh-colaborador', e.cliente + ' · ' + nome);
    const { data: c } = await db.from('rh_colaboradores').select('*').eq('id', id).single();
    return { colaborador: limpaColab(c), senha };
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

  return { portalRhEmpresas, portalRhAtivarEmpresa, portalRhEmpresa, portalRhConsultarCnpj, portalRhSalvarEmpresa, portalRhSalvarEscala, portalRhSalvarColaborador, portalRhNovaSenha, portalRhDesligar, portalRhReativar };
}
