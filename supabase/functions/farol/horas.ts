// Farol Ponto — apuração das horas do dia e do mês, hora extra e banco de horas (funções puras, sem banco de dados).
//
// Regras:
// • Jornada flexível: o que vale é cumprir as horas do dia previstas na escala, com o intervalo; o horário exato de entrada e saída não importa.
// • Tolerância (CLT, art. 58, § 1º): diferença de até 10 minutos no dia não conta como extra nem como débito (configurável de 0 a 10).
// • Intervalo: "escala" = exige o mesmo intervalo da escala (ex.: 2 horas); "legal" = mínimo da lei (1 hora acima de 6 horas; 15 minutos de 4 a 6 horas).
//   Intervalo abaixo do mínimo da lei gera "intervalo suprimido" (CLT, art. 71, § 4º: indenização com 50%). Acima de 2 horas só com acordo (art. 71).
// • Hora extra: percentual mínimo 50% (CF, art. 7º, XVI); domingo, feriado e folga não compensada na semana: 100% (Lei 605/1949, art. 9º; Súmula 146 do TST).
// • Banco de horas (CLT, art. 59): acordo individual escrito = compensação em até 6 meses (§ 5º); acordo ou convenção coletiva = até 12 meses (§ 2º);
//   compensação no mesmo mês = acordo tácito ou escrito (§ 6º). No fim do período, saldo positivo é pago como hora extra (§ 3º);
//   saldo negativo é descontado ou perdoado, conforme o acordo. Na rescisão, o saldo é acertado (§ 3º).
import { apurarDiaPonto, diaPrevisto, diaLocal, horaLocal, addDias, segundaDe, PENDENTE } from './rh.ts';

export type CfgHoras = {
  regime: 'hora_extra' | 'banco_horas'; tolerancia_dia: number; intervalo: 'escala' | 'legal';
  he_util: number; he_descanso: number; he_limite_dia: number;
  banco: { acordo: 'individual' | 'coletivo' | 'mensal'; inicio: string; meses: number; limite_credito_h: number; saldo_positivo: 'pagar'; saldo_negativo: 'descontar' | 'perdoar'; descanso: 'pagar' | 'banco' };
};
export const HORAS_PADRAO: CfgHoras = {
  regime: 'hora_extra', tolerancia_dia: 10, intervalo: 'escala', he_util: 50, he_descanso: 100, he_limite_dia: 120,
  banco: { acordo: 'individual', inicio: '', meses: 6, limite_credito_h: 0, saldo_positivo: 'pagar', saldo_negativo: 'descontar', descanso: 'pagar' },
};
const num = (v: unknown, d: number, min: number, max: number) => { const n = Number(v); return isFinite(n) && v !== '' && v != null ? Math.max(min, Math.min(max, Math.round(n))) : d; };
// valida e completa a configuração (o que vier inválido volta ao padrão ou dá erro com explicação)
export function cfgHoras(x: any, validar = false): CfgHoras {
  const b = x?.banco || {}, P = HORAS_PADRAO;
  const acordo = ['individual', 'coletivo', 'mensal'].includes(b.acordo) ? b.acordo : P.banco.acordo;
  const maxMeses = acordo === 'coletivo' ? 12 : acordo === 'individual' ? 6 : 1;
  const c: CfgHoras = {
    regime: x?.regime === 'banco_horas' ? 'banco_horas' : 'hora_extra',
    tolerancia_dia: num(x?.tolerancia_dia, P.tolerancia_dia, 0, 10),
    intervalo: x?.intervalo === 'legal' ? 'legal' : 'escala',
    he_util: num(x?.he_util, P.he_util, 50, 200), he_descanso: num(x?.he_descanso, P.he_descanso, 100, 300), he_limite_dia: num(x?.he_limite_dia, P.he_limite_dia, 0, 600),
    banco: {
      acordo, inicio: /^\d{4}-\d{2}-\d{2}$/.test(String(b.inicio || '')) ? String(b.inicio).slice(0, 7) + '-01' : '',
      meses: acordo === 'mensal' ? 1 : num(b.meses, Math.min(P.banco.meses, maxMeses), 1, maxMeses),
      limite_credito_h: num(b.limite_credito_h, 0, 0, 500), saldo_positivo: 'pagar',
      saldo_negativo: b.saldo_negativo === 'perdoar' ? 'perdoar' : 'descontar', descanso: b.descanso === 'banco' ? 'banco' : 'pagar',
    },
  };
  if (validar) {
    if (Number(x?.he_util) < 50) throw new Error('A hora extra é de no mínimo 50% (Constituição, art. 7º, XVI).');
    if (Number(x?.he_descanso) < 100) throw new Error('Trabalho em domingo, feriado ou folga não compensada é pago em dobro: no mínimo 100%.');
    if (Number(b.meses) > maxMeses && acordo !== 'mensal') throw new Error(acordo === 'individual' ? 'Com acordo individual o banco de horas compensa em no máximo 6 meses (CLT, art. 59, § 5º). Para até 12 meses é preciso acordo ou convenção coletiva.' : 'O banco de horas compensa em no máximo 12 meses (CLT, art. 59, § 2º).');
    if (c.regime === 'banco_horas' && !c.banco.inicio) throw new Error('Informe o mês de início do banco de horas.');
  }
  return c;
}
export const mi = (h?: string | null) => { if (!h) return 0; const [a, b] = String(h).split(':').map(Number); return a * 60 + (b || 0); };
export const fmtH = (m: number, sinal = false) => { const s = m < 0 ? '-' : sinal && m > 0 ? '+' : ''; m = Math.abs(Math.round(m)); return s + Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0'); };
export const minutosPrevistos = (p: { trabalha: boolean; e1?: string; s1?: string; e2?: string; s2?: string }) => {
  if (!p?.trabalha) return 0;
  const d = (a?: string, b?: string) => (a && b ? ((mi(b) - mi(a)) + 1440) % 1440 : 0);
  return d(p.e1, p.s1) + d(p.e2, p.s2);
};
const intervaloPrevisto = (p: any) => (p?.trabalha && p.s1 && p.e2 ? ((mi(p.e2) - mi(p.s1)) + 1440) % 1440 : 0);

// ---------------------------------------------------------------- um dia
export type Jornada = {
  previsto: number; trabalhado: number; intervalo: number | null; extra: number; extraDescanso: number; debito: number; falta: boolean; abonado: number;
  compensacao: number; suprimido: number; alertas: string[]; tipoDia: 'normal' | 'descanso' | 'troca' | 'nenhum';
};
export function jornadaDia(p: { previsto: any; efetivas: string[]; status: string; feriado?: string; coletiva?: string; justificativa?: string; tipicoMin: number; troca: boolean; cfg: CfgHoras }): Jornada {
  const cfg = p.cfg, tol = cfg.tolerancia_dia;
  const h = p.efetivas.map(mi);
  let trab = 0;
  for (let i = 0; i + 1 < h.length; i += 2) trab += ((h[i + 1] - h[i]) + 1440) % 1440;
  const interv = h.length >= 4 ? ((h[2] - h[1]) + 1440) % 1440 : null;
  const descansoDia = !p.previsto?.trabalha || !!p.feriado || !!p.coletiva;
  const prev = descansoDia ? 0 : minutosPrevistos(p.previsto);
  const r: Jornada = { previsto: prev, trabalhado: trab, intervalo: interv, extra: 0, extraDescanso: 0, debito: 0, falta: false, abonado: 0, compensacao: 0, suprimido: 0, alertas: [], tipoDia: 'normal' };
  if (p.status === 'futuro') { r.tipoDia = 'nenhum'; return r; }
  if (p.status === 'em_andamento') { r.tipoDia = 'nenhum'; return r; }
  // justificativas aprovadas
  const j = p.justificativa || '';
  if (p.status === 'justificado') {
    if (j === 'folga') { r.compensacao = Math.max(0, prev - trab); }          // folga compensatória / troca de folga
    else r.abonado = Math.max(0, prev - trab);                                  // atestado, abono, falta justificada, férias
    if (trab > prev + tol) r.extra = trab - prev;
    return r;
  }
  if (p.status === 'ausente') { r.falta = true; return r; }
  // trabalho em dia de descanso
  if (descansoDia) {
    r.tipoDia = 'descanso';
    if (!trab) { r.tipoDia = 'nenhum'; return r; }
    if (p.troca && !p.feriado) {
      // trocou a folga dentro da semana: vale como dia normal (as horas do dia típico da escala)
      r.tipoDia = 'troca';
      const dif = trab - p.tipicoMin;
      if (dif > tol) r.extra = dif;
    } else r.extraDescanso = trab;
  } else {
    const dif = trab - prev;
    if (Math.abs(dif) > tol) { if (dif > 0) r.extra = dif; else r.debito = -dif; }
  }
  // alertas da jornada
  const ip = intervaloPrevisto(p.previsto);
  if (trab > 360) {
    if (interv == null || interv < 60) { r.suprimido = 60 - (interv || 0); r.alertas.push(interv == null ? 'Sem intervalo registrado (mínimo de 1 hora — CLT, art. 71).' : 'Intervalo de ' + fmtH(interv) + ', menor que 1 hora (CLT, art. 71).'); }
    else if (cfg.intervalo === 'escala' && ip && interv < ip - tol) r.alertas.push('Intervalo de ' + fmtH(interv) + ', menor que o da escala (' + fmtH(ip) + ').');
  } else if (trab > 240 && (interv ?? 0) < 15 && h.length >= 2) { r.suprimido = 15 - (interv || 0); r.alertas.push('Intervalo menor que 15 minutos (CLT, art. 71, § 1º).'); }
  if (interv != null && interv > 120 + tol) r.alertas.push('Intervalo de ' + fmtH(interv) + ', acima de 2 horas: só com acordo escrito (CLT, art. 71).');
  if (trab > 600) r.alertas.push('Jornada de ' + fmtH(trab) + ', acima de 10 horas.');
  if (cfg.he_limite_dia && r.extra > cfg.he_limite_dia) r.alertas.push('Mais de ' + fmtH(cfg.he_limite_dia) + ' de hora extra no dia (CLT, art. 59).');
  if (p.status === 'incompleto') r.alertas.push('Batidas incompletas: as horas sem par de batidas não foram contadas.');
  return r;
}

// ---------------------------------------------------------------- um colaborador num período
export type DiaPeriodo = ReturnType<typeof apurarDiaPonto> & { previsto: any; batidas: any[]; jornada: Jornada; feriado?: string; coletiva?: string; fora?: boolean };
export function apurarColaborador(p: {
  colab: any; empresa: any; escala: any; de: string; ate: string; marc: any[]; ajustes: any[]; diasEsp: any[]; hoje: string; cfg: CfgHoras;
}) {
  const c = p.colab, ini = String(c.inicio_ponto || p.empresa?.config?.inicio_ponto || '');
  const regime: CfgHoras['regime'] = c.regime_horas === 'banco_horas' || c.regime_horas === 'hora_extra' ? c.regime_horas : p.cfg.regime;
  // dia típico da escala (para troca de folga): o maior dia previsto da semana
  let tipico = 0;
  for (let i = 0; i < 7; i++) tipico = Math.max(tipico, minutosPrevistos(diaPrevisto(p.escala, addDias(segundaDe(p.de), i))));
  const out: DiaPeriodo[] = [];
  const base = (x: string) => {
    const col = p.diasEsp.find((f: any) => f.data === x && f.tipo === 'folga_coletiva'), fer = p.diasEsp.find((f: any) => f.data === x && f.tipo !== 'folga_coletiva');
    const batidas = p.marc.filter((m: any) => diaLocal(m.data_hora) === x).map((m: any) => ({ id: m.id, hora: horaLocal(m.data_hora), nsr: m.nsr, metodo: m.metodo, dist: m.dist_m }));
    const previsto = diaPrevisto(p.escala, x);
    const a = apurarDiaPonto({ data: x, previsto, coletiva: col?.nome, feriado: fer?.nome, batidas, ajustes: p.ajustes, hoje: p.hoje });
    return { a, previsto, batidas, col: col?.nome, fer: fer?.nome };
  };
  // semana a semana, para saber se o trabalho em dia de folga foi compensado (troca de folga) ou é folga não concedida
  const semanas = new Map<string, { devidas: number; gozadas: number }>();
  const semana = (x: string) => {
    const seg = segundaDe(x);
    if (!semanas.has(seg)) {
      let devidas = 0, gozadas = 0;
      for (let i = 0; i < 7; i++) {
        const d = addDias(seg, i), b = base(d), trab = b.a.efetivas.length > 0;
        if (!b.previsto.trabalha) devidas++;
        if ((!b.previsto.trabalha || b.col) && !trab) gozadas++;
        else if (b.a.status === 'justificado' && p.ajustes.some((j: any) => j.status === 'aprovado' && j.tipo === 'folga' && j.data <= d && d <= (j.data_fim || j.data))) gozadas++;
      }
      semanas.set(seg, { devidas, gozadas });
    }
    return semanas.get(seg)!;
  };
  let ultimaSaida: number | null = null;
  for (let x = p.de; x <= p.ate; x = addDias(x, 1)) {
    const fora = !ini || x < ini || (c.admissao && x < c.admissao) || (c.demissao && x > c.demissao);
    const b = base(x);
    if (fora) { out.push({ ...b.a, status: 'fora' as any, previsto: b.previsto, batidas: b.batidas, jornada: jornadaDia({ previsto: { trabalha: false }, efetivas: [], status: 'futuro', tipicoMin: 0, troca: false, cfg: p.cfg }), fora: true }); continue; }
    const just = p.ajustes.find((j: any) => j.status === 'aprovado' && ['atestado', 'abono', 'falta_justificada', 'folga', 'ferias'].includes(j.tipo) && j.data <= x && x <= (j.data_fim || j.data));
    const sem = semana(x);
    const jor = jornadaDia({ previsto: b.previsto, efetivas: b.a.efetivas.map((e: any) => e.hora), status: b.a.status, feriado: b.fer, coletiva: b.col, justificativa: just?.tipo,
      tipicoMin: tipico, troca: sem.gozadas >= sem.devidas, cfg: p.cfg });
    // descanso entre jornadas (CLT, art. 66): 11 horas
    const ef = b.a.efetivas.map((e: any) => mi(e.hora));
    if (ef.length && ultimaSaida != null) {
      const desc = 1440 - ultimaSaida + ef[0];
      if (desc < 660) jor.alertas.push('Descanso entre jornadas de ' + fmtH(desc) + ', menor que 11 horas (CLT, art. 66).');
    }
    ultimaSaida = ef.length >= 2 && ef.length % 2 === 0 ? ef[ef.length - 1] : null;
    out.push({ ...b.a, previsto: b.previsto, batidas: b.batidas, jornada: jor, feriado: b.fer, coletiva: b.col });
  }
  return { regime, dias: out, tot: totalizar(out, regime, p.cfg) };
}

export function totalizar(dias: DiaPeriodo[], regime: CfgHoras['regime'], cfg: CfgHoras) {
  const t = { previsto: 0, trabalhado: 0, extra: 0, extraDescanso: 0, debito: 0, faltas: [] as string[], atestados: [] as string[], justificadas: [] as string[],
    compensacao: 0, suprimido: 0, pendentes: [] as { data: string; status: string; msg: string }[], alertas: [] as { data: string; msg: string }[], diasTrabalhados: 0,
    // conforme o regime:
    he50: 0, he100: 0, desconto: 0, bancoCredito: 0, bancoDebito: 0 };
  for (const d of dias) {
    if ((d as any).fora) continue;
    const j = d.jornada;
    t.previsto += j.previsto; t.trabalhado += j.trabalhado; t.extra += j.extra; t.extraDescanso += j.extraDescanso; t.debito += j.debito; t.compensacao += j.compensacao; t.suprimido += j.suprimido;
    if (j.trabalhado > 0) t.diasTrabalhados++;
    if (j.falta) t.faltas.push(d.data);
    if (d.status === 'justificado' && j.abonado) (/(atestado)/.test(d.msg) ? t.atestados : t.justificadas).push(d.data);
    if (PENDENTE(d.status)) t.pendentes.push({ data: d.data, status: d.status, msg: d.msg });
    for (const a of j.alertas) t.alertas.push({ data: d.data, msg: a });
  }
  if (regime === 'banco_horas') {
    t.bancoCredito = t.extra + (cfg.banco.descanso === 'banco' ? t.extraDescanso : 0);
    t.bancoDebito = t.debito + t.compensacao;
    t.he100 = cfg.banco.descanso === 'banco' ? 0 : t.extraDescanso;
  } else { t.he50 = t.extra; t.he100 = t.extraDescanso; t.desconto = t.debito; }
  return t;
}

// ---------------------------------------------------------------- banco de horas: período
const mesIdx = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
const idxMes = (i: number) => Math.floor(i / 12) + '-' + String((i % 12) + 1).padStart(2, '0');
export function periodoBanco(cfg: CfgHoras, mes: string) {
  if (!cfg.banco.inicio) return null;
  const i0 = mesIdx(cfg.banco.inicio.slice(0, 7)), n = cfg.banco.meses, i = mesIdx(mes);
  if (i < i0) return null;
  const k = Math.floor((i - i0) / n), ini = idxMes(i0 + k * n), fim = idxMes(i0 + k * n + n - 1);
  return { inicio: ini, fim, ultimoMes: mes === fim, numero: k + 1 };
}
export const mesesEntre = (a: string, b: string) => { const r: string[] = []; for (let i = mesIdx(a); i <= mesIdx(b); i++) r.push(idxMes(i)); return r; };
export const mesAnterior = (m: string) => idxMes(mesIdx(m) - 1);

// ---------------------------------------------------------------- lançamentos para a folha (o que vai no PDF para a contabilidade)
export function lancamentos(t: ReturnType<typeof totalizar>, regime: CfgHoras['regime'], cfg: CfgHoras, banco?: { anterior: number; liquidacao: { tipo: string; min: number }[]; final: number; periodo: any }) {
  const br = (d: string) => d.slice(8, 10) + '/' + d.slice(5, 7);
  const ev: { evento: string; quantidade: string; detalhe: string }[] = [];
  if (t.he50) ev.push({ evento: 'Horas extras ' + cfg.he_util + '%', quantidade: fmtH(t.he50), detalhe: 'Dias úteis' });
  if (t.he100) ev.push({ evento: 'Horas extras ' + cfg.he_descanso + '%', quantidade: fmtH(t.he100), detalhe: 'Domingo, feriado ou folga não compensada' });
  if (t.desconto) ev.push({ evento: 'Atrasos e saídas antecipadas (desconto)', quantidade: fmtH(t.desconto), detalhe: 'Horas não cumpridas, além da tolerância' });
  if (t.faltas.length) ev.push({ evento: 'Faltas injustificadas', quantidade: t.faltas.length + (t.faltas.length > 1 ? ' dias' : ' dia'), detalhe: t.faltas.map(br).join(', ') + ' · desconto do dia e do DSR da semana' });
  if (t.atestados.length) ev.push({ evento: 'Atestado médico (dias abonados)', quantidade: t.atestados.length + (t.atestados.length > 1 ? ' dias' : ' dia'), detalhe: t.atestados.map(br).join(', ') });
  if (t.justificadas.length) ev.push({ evento: 'Faltas justificadas / abonos (sem desconto)', quantidade: t.justificadas.length + (t.justificadas.length > 1 ? ' dias' : ' dia'), detalhe: t.justificadas.map(br).join(', ') });
  if (t.suprimido) ev.push({ evento: 'Intervalo suprimido (indenização com 50%)', quantidade: fmtH(t.suprimido), detalhe: 'CLT, art. 71, § 4º' });
  if (regime === 'banco_horas' && banco) {
    ev.push({ evento: 'Banco de horas — movimento do mês (informativo)', quantidade: fmtH(t.bancoCredito - t.bancoDebito, true), detalhe: 'Crédito ' + fmtH(t.bancoCredito) + ' · débito ' + fmtH(t.bancoDebito) + ' · saldo ' + fmtH(banco.final, true) });
    for (const l of banco.liquidacao) {
      if (l.tipo === 'pagamento') ev.push({ evento: 'Horas extras ' + cfg.he_util + '% — saldo do banco de horas pago', quantidade: fmtH(l.min), detalhe: banco.periodo ? 'Fim do período ' + banco.periodo.inicio + ' a ' + banco.periodo.fim : 'Acerto do banco' });
      if (l.tipo === 'excedente') ev.push({ evento: 'Horas extras ' + cfg.he_util + '% — acima do limite do banco', quantidade: fmtH(l.min), detalhe: 'Limite de ' + cfg.banco.limite_credito_h + ' h' });
      if (l.tipo === 'desconto') ev.push({ evento: 'Banco de horas negativo (desconto)', quantidade: fmtH(l.min), detalhe: 'Fim do período' });
    }
  }
  return ev;
}
