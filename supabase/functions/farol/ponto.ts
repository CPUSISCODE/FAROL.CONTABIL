// Farol Ponto — API do colaborador (app de ponto, REP-P): login, troca de senha, termo da biometria, cadastro do rosto,
// batida (rosto com prova de vida + GPS), comprovante, pendências e solicitações de ajuste com protocolo e histórico.
// Entra pela ação "ponto" da função farol; não usa a sessão do portal.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';
import { senhaValida, diaPrevisto, PENDENTE, diaLocal, horaLocal, addDias, segundaDe, NOMES_BATIDA } from './rh.ts';
import { cfgHoras, apurarColaborador, periodoBanco } from './horas.ts';

type Ctx = {
  db: SupabaseClient;
  novoHash: (s: string) => Promise<string>;
  confereSenha: (guardado: string, senha: string) => Promise<{ ok: boolean; refazer: boolean }>;
  logAcesso: (login: string, acao: string, detalhe: string) => Promise<void>;
  ip: () => string;
  agente: () => string;
};

export const TERMO_BIOMETRIA_VERSAO = '2026-12-03';
export const TERMO_BIOMETRIA = [
  'Termo de ciência e consentimento — uso da biometria facial no ponto eletrônico',
  'Para registrar o ponto, o sistema compara a imagem do seu rosto, captada pela câmera na hora da batida, com um modelo numérico do seu rosto guardado no cadastro.',
  'Não guardamos fotos: guardamos só esse modelo numérico, usado apenas para confirmar que é você quem está batendo o ponto.',
  'O modelo é apagado quando você deixar a empresa. Você pode pedir a qualquer momento para usar um PIN no lugar do reconhecimento facial, sem prejuízo nenhum.',
  'Base legal: Lei 13.709/2018 (LGPD), art. 11, e Portaria MTP 671/2021 (registro eletrônico de ponto).',
];
const HORAS_SESSAO = 24 * 30;            // o app fica logado por até 30 dias no aparelho
const LIMIAR_ROSTO = 0.5;                 // distância euclidiana máxima entre o rosto da batida e o do cadastro
const hojeAc = () => new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
const soDig = (s: unknown) => String(s ?? '').replace(/\D/g, '');
const txt = (s: unknown, n = 300) => String(s ?? '').trim().slice(0, n);
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, '0')).join('');
const sha = async (t: string | Uint8Array) => hex(await crypto.subtle.digest('SHA-256', (typeof t === 'string' ? new TextEncoder().encode(t) : t) as BufferSource));
const distancia = (a: number[], b: number[]) => Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0));
function metros(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000, r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function vetor(v: unknown): number[] | null {
  if (!Array.isArray(v) || v.length !== 128) return null;
  const n = v.map(Number); return n.every((x) => isFinite(x) && Math.abs(x) < 2) ? n : null;
}

export function criarPonto(ctx: Ctx) {
  const { db } = ctx;
  const erroDb = (e: { message: string } | null) => { if (e) throw new Error('Banco: ' + e.message); };

  async function sessao(token: unknown) {
    const t = String(token || '');
    if (t.length < 20) throw new Error('SESSAO_EXPIRADA');
    const { data: s } = await db.from('rh_sessoes').select('colaborador_id, expira_em').eq('token_hash', await sha(t)).maybeSingle();
    if (!s || Date.parse(s.expira_em) < Date.now()) throw new Error('SESSAO_EXPIRADA');
    const { data: c } = await db.from('rh_colaboradores').select('*').eq('id', s.colaborador_id).maybeSingle();
    if (!c || !c.ativo || c.acesso_ponto === false || !c.login) throw new Error('SESSAO_EXPIRADA');
    const { data: e } = await db.from('rh_empresas').select('*').eq('id', c.empresa_id).single();
    await db.from('rh_sessoes').update({ visto_em: new Date().toISOString() }).eq('token_hash', await sha(t));
    return { c, e };
  }
  const nomeDe = (c: any) => [c.nome, c.sobrenome].filter(Boolean).join(' ');
  const exigeRosto = (e: any, c: any) => e.config?.exige_rosto !== false && c.biometria !== 'recusou';
  function etapa(e: any, c: any) {
    if (c.trocar_senha) return 'senha';
    if (exigeRosto(e, c)) { if (!c.termo_lgpd_em) return 'termo'; if (c.biometria !== 'cadastrado') return 'rosto'; }
    else if (!c.pin_hash) return 'pin';
    return 'pronto';
  }
  const perfil = (e: any, c: any) => ({
    nome: nomeDe(c), primeiro: c.nome, login: c.login, cargo: c.cargo, empresa: e.razao || e.cliente, cnpj: e.cnpj,
    etapa: etapa(e, c), metodo: exigeRosto(e, c) ? 'rosto' : 'pin', inicioPonto: c.inicio_ponto || e.config?.inicio_ponto || null,
    geocerca: c.so_no_local && !c.externo && e.config?.geocerca ? { raio_m: e.config.geocerca.raio_m } : null,
    termo: TERMO_BIOMETRIA, termoVersao: TERMO_BIOMETRIA_VERSAO,
  });

  async function pontoLogin(login: unknown, senha: unknown, aparelho: unknown) {
    const l = soDig(login) ? String(login).trim().replace(/[.\s]/g, '').replace(/-(?=\d{2}$)/, '') : String(login || '').trim();
    if (!l || !senha) return { ok: false, erro: 'Informe o CPF e a senha.' };
    const { data: cont } = await db.rpc('login_tentativa', { p_login: 'ponto:' + l, p_ip: ctx.ip() || '' });
    const c0 = (cont && cont[0]) || { falhas_login: 0, falhas_ip: 0 };
    if (c0.falhas_ip > 60 || c0.falhas_login > 8) return { ok: false, erro: 'Muitas tentativas. Aguarde 15 minutos.' };
    const { data: c } = await db.from('rh_colaboradores').select('*').eq('login', l).maybeSingle();
    let certo = false;
    if (c && c.senha_hash) certo = (await ctx.confereSenha(c.senha_hash, String(senha))).ok;
    if (!certo || !c) { await ctx.logAcesso('ponto:' + l, 'login_falhou', 'app de ponto'); return { ok: false, erro: 'CPF ou senha incorretos.' }; }
    if (!c.ativo || c.acesso_ponto === false) return { ok: false, erro: 'Seu acesso ao ponto está desativado. Fale com o RH da empresa.' };
    await db.rpc('login_sucesso', { p_login: 'ponto:' + l, p_ip: ctx.ip() || '' });
    const token = hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
    erroDb((await db.from('rh_sessoes').insert({ token_hash: await sha(token), colaborador_id: c.id, expira_em: new Date(Date.now() + HORAS_SESSAO * 3600e3).toISOString(),
      ip: ctx.ip() || '', agente: (txt(aparelho, 80) + ' · ' + ctx.agente()).slice(0, 250) })).error);
    const { data: e } = await db.from('rh_empresas').select('*').eq('id', c.empresa_id).single();
    await ctx.logAcesso('ponto:' + l, 'login', 'app de ponto · ' + e.cliente);
    return { ok: true, token, perfil: perfil(e, c) };
  }
  async function pontoSair(token: unknown) { await db.from('rh_sessoes').delete().eq('token_hash', await sha(String(token || ''))); return true; }
  async function pontoEu(token: unknown) { const { c, e } = await sessao(token); return perfil(e, c); }

  async function pontoTrocarSenha(token: unknown, atual: unknown, nova: unknown) {
    const { c, e } = await sessao(token);
    if (!(await ctx.confereSenha(c.senha_hash, String(atual || ''))).ok) throw new Error('A senha atual não confere.');
    const n = String(nova || ''), f = senhaValida(n); if (f) throw new Error(f);
    if (n === String(atual)) throw new Error('A senha nova precisa ser diferente da atual.');
    if (n.replace(/\D/g, '') === c.cpf) throw new Error('A senha não pode ser o CPF.');
    erroDb((await db.from('rh_colaboradores').update({ senha_hash: await ctx.novoHash(n), trocar_senha: false, atualizado_em: new Date().toISOString() }).eq('id', c.id)).error);
    await ctx.logAcesso('ponto:' + c.login, 'senha', 'trocou a senha do app de ponto');
    return perfil(e, { ...c, trocar_senha: false });
  }
  async function pontoAceitarTermo(token: unknown, aceito: unknown) {
    const { c, e } = await sessao(token);
    if (aceito === false) {
      if (e.config?.permite_pin === false) throw new Error('Esta empresa exige o reconhecimento facial. Fale com o RH.');
      erroDb((await db.from('rh_colaboradores').update({ biometria: 'recusou', atualizado_em: new Date().toISOString() }).eq('id', c.id)).error);
      await ctx.logAcesso('ponto:' + c.login, 'biometria', 'recusou o reconhecimento facial (vai usar PIN)');
      return perfil(e, { ...c, biometria: 'recusou' });
    }
    const em = new Date().toISOString();
    erroDb((await db.from('rh_colaboradores').update({ termo_lgpd_em: em, atualizado_em: em }).eq('id', c.id)).error);
    await ctx.logAcesso('ponto:' + c.login, 'biometria', 'aceitou o termo da biometria, versão ' + TERMO_BIOMETRIA_VERSAO);
    return perfil(e, { ...c, termo_lgpd_em: em });
  }
  // cadastro do rosto: 3 capturas; guarda só a média dos vetores (nunca a foto)
  async function pontoCadastrarRosto(token: unknown, amostras: unknown) {
    const { c, e } = await sessao(token);
    if (!c.termo_lgpd_em) throw new Error('Aceite o termo da biometria antes.');
    const vs = (Array.isArray(amostras) ? amostras : []).map(vetor).filter(Boolean) as number[][];
    if (vs.length < 3) throw new Error('Precisamos de 3 capturas do rosto.');
    for (let i = 0; i < vs.length; i++) for (let j = i + 1; j < vs.length; j++) if (distancia(vs[i], vs[j]) > 0.55) throw new Error('As capturas ficaram diferentes entre si. Tente de novo, com o rosto bem iluminado e olhando para a câmera.');
    const media = vs[0].map((_, k) => vs.reduce((s, v) => s + v[k], 0) / vs.length);
    erroDb((await db.from('rh_biometria').upsert({ colaborador_id: c.id, modelo: media, versao: 'face-api 1.7.15', criado_em: new Date().toISOString() })).error);
    erroDb((await db.from('rh_colaboradores').update({ biometria: 'cadastrado', atualizado_em: new Date().toISOString() }).eq('id', c.id)).error);
    await ctx.logAcesso('ponto:' + c.login, 'biometria', 'cadastrou o rosto');
    return perfil(e, { ...c, biometria: 'cadastrado' });
  }
  async function pontoCriarPin(token: unknown, pin: unknown) {
    const { c, e } = await sessao(token);
    const p = String(pin || '');
    if (!/^\d{4,6}$/.test(p) || /^(\d)\1+$/.test(p) || '0123456789'.includes(p)) throw new Error('O PIN precisa de 4 a 6 números e não pode ser repetido nem sequência (1234).');
    erroDb((await db.from('rh_colaboradores').update({ pin_hash: await ctx.novoHash(p), pin_em: new Date().toISOString() }).eq('id', c.id)).error);
    await ctx.logAcesso('ponto:' + c.login, 'pin', 'criou o PIN do ponto');
    return perfil(e, { ...c, pin_hash: 'x' });
  }

  // batidas, ajustes, escala e dias sem expediente de um período (com uma semana de folga, para a conta da troca de folga)
  async function dadosPeriodo(c: any, de: string, ate: string) {
    const de2 = segundaDe(de), ate2 = addDias(segundaDe(ate), 6);
    const [{ data: marc }, { data: aj }, { data: esc }, { data: dias }] = await Promise.all([
      db.from('rh_marcacoes').select('id, nsr, data_hora, metodo, dist_m').eq('colaborador_id', c.id).gte('data_hora', de2 + 'T05:00:00Z').lt('data_hora', addDias(ate2, 1) + 'T05:00:00Z').order('data_hora'),
      db.from('rh_ajustes').select('*').eq('colaborador_id', c.id).gte('data', addDias(de2, -60)).lte('data', ate2).order('criado_em', { ascending: false }),
      c.escala_id ? db.from('rh_escalas').select('*').eq('id', c.escala_id).maybeSingle() : Promise.resolve({ data: null }),
      db.from('rh_feriados').select('data, nome, tipo, empresa_id').or('empresa_id.is.null,empresa_id.eq.' + c.empresa_id).gte('data', de2).lte('data', ate2),
    ]);
    return { marc: marc || [], aj: aj || [], esc, dias: dias || [] };
  }
  function apurarPeriodo(c: any, e: any, de: string, ate: string, d: any) {
    const r = apurarColaborador({ colab: c, empresa: e, escala: d.esc, de, ate, marc: d.marc, ajustes: d.aj, diasEsp: d.dias, hoje: hojeAc(), cfg: cfgHoras(e.config?.horas) });
    const dias = r.dias.filter((x: any) => !x.fora).map((x: any) => ({ data: x.data, status: x.status, msg: x.msg, esperadas: x.esperadas, feitas: x.feitas, previsto: x.previsto,
      batidas: x.batidas.map((b: any) => ({ id: b.id, hora: b.hora, nsr: b.nsr })), aguardando: x.aguardando,
      horas: { previsto: x.jornada.previsto, trabalhado: x.jornada.trabalhado, extra: x.jornada.extra + x.jornada.extraDescanso, debito: x.jornada.debito + x.jornada.compensacao, intervalo: x.jornada.intervalo, alertas: x.jornada.alertas } }));
    return { dias, regime: r.regime, tot: r.tot };
  }
  // resumo de horas para o colaborador: hora extra do mês ou banco de horas (saldo fechado + mês corrente)
  async function resumoHoras(c: any, e: any, r: { regime: string; tot: any }) {
    const cfg = cfgHoras(e.config?.horas);
    const out: any = { regime: r.regime, mes: { previsto: r.tot.previsto, trabalhado: r.tot.trabalhado, extra: r.tot.extra + r.tot.extraDescanso, debito: r.tot.debito + r.tot.compensacao } };
    if (r.regime === 'banco_horas') {
      const { data: l } = await db.from('rh_banco_horas').select('minutos').eq('colaborador_id', c.id);
      const fechado = (l || []).reduce((s: number, x: any) => s + x.minutos, 0);
      out.banco = { fechado, credito: r.tot.bancoCredito, debito: r.tot.bancoDebito, saldo: fechado + r.tot.bancoCredito - r.tot.bancoDebito, periodo: periodoBanco(cfg, hojeAc().slice(0, 7)) };
    }
    return out;
  }
  const solic = (a: any) => ({ id: a.id, protocolo: a.protocolo, tipo: a.tipo, data: a.data, data_fim: a.data_fim, hora: a.hora, marcacao_id: a.marcacao_id, motivo: a.motivo,
    anexo: a.anexo_nome || '', status: a.status, origem: a.origem, criado_em: a.criado_em, decidido_em: a.decidido_em, observacao: a.observacao_gestor });

  // tela inicial do app: batidas de hoje, próxima batida, pendências dos últimos 45 dias e solicitações
  async function pontoHoje(token: unknown) {
    const { c, e } = await sessao(token);
    const h = hojeAc(), mes1 = h.slice(0, 7) + '-01', de = addDias(h, -45) < mes1 ? addDias(h, -45) : mes1;
    const d = await dadosPeriodo(c, de, h);
    const ap = apurarPeriodo(c, e, de, h, d), dias = ap.dias;
    const apMes = apurarPeriodo(c, e, mes1, h, d);
    const hojeD = dias.find((x) => x.data === h);
    const prev = diaPrevisto(d.esc, h), batHoje = d.marc.filter((m: any) => diaLocal(m.data_hora) === h);
    const esperadas = prev.trabalha ? (prev.e2 && prev.s2 ? 4 : 2) : 0;
    const proxima = batHoje.length < 4 ? NOMES_BATIDA[esperadas === 2 && batHoje.length === 1 ? 3 : batHoje.length] : 'Batida extra';
    return {
      perfil: perfil(e, c), hoje: h, previsto: prev, escala: d.esc?.nome || '',
      batidasHoje: batHoje.map((m: any) => ({ id: m.id, nsr: m.nsr, hora: horaLocal(m.data_hora) })), proxima, situacaoHoje: hojeD?.status || 'fora',
      pendencias: dias.filter((x) => PENDENTE(x.status)).reverse(),
      solicitacoes: d.aj.slice(0, 30).map(solic),
      horas: await resumoHoras(c, e, apMes),
    };
  }

  async function pontoBater(token: unknown, b: any) {
    const { c, e } = await sessao(token);
    if (etapa(e, c) !== 'pronto') throw new Error('Termine o primeiro acesso antes de bater o ponto.');
    const h = hojeAc(), ini = String(c.inicio_ponto || e.config?.inicio_ponto || '');
    if (!ini) throw new Error('O RH ainda não definiu a data de início do seu ponto.');
    if (h < ini) throw new Error('Seu ponto eletrônico começa em ' + ini.split('-').reverse().join('/') + '.');
    // a mesma pessoa não bate duas vezes em menos de 1 minuto
    const { data: ult } = await db.from('rh_marcacoes').select('data_hora').eq('colaborador_id', c.id).order('data_hora', { ascending: false }).limit(1).maybeSingle();
    if (ult && Date.now() - Date.parse(ult.data_hora) < 60e3) throw new Error('Você acabou de bater o ponto. Aguarde 1 minuto.');
    // local
    const lat = Number(b?.lat), lng = Number(b?.lng), prec = Number(b?.precisao) || null;
    const temLocal = isFinite(lat) && isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
    let dist: number | null = null;
    const g = e.config?.geocerca;
    if (g && temLocal) dist = Math.round(metros({ lat, lng }, g));
    if (c.so_no_local && !c.externo && g) {
      if (!temLocal) throw new Error('Não foi possível pegar sua localização. Ative o GPS e permita a localização para o ponto.');
      if (dist! > g.raio_m + Math.min(prec || 0, 150)) throw new Error('Você está a ' + dist + ' m da empresa. O ponto só pode ser batido dentro da empresa (até ' + g.raio_m + ' m).');
    }
    // quem é
    let metodo = 'rosto', score: number | null = null;
    if (exigeRosto(e, c)) {
      const v = vetor(b?.rosto);
      if (!v) throw new Error('Rosto não capturado. Tente de novo.');
      if (b?.prova_vida !== true) throw new Error('Faça a prova de vida (vire o rosto para os lados) antes de bater.');
      const { data: bio } = await db.from('rh_biometria').select('modelo').eq('colaborador_id', c.id).maybeSingle();
      if (!bio) throw new Error('Seu rosto não está cadastrado. Fale com o RH.');
      score = Math.round(distancia(v, bio.modelo) * 1000) / 1000;
      if (score > LIMIAR_ROSTO) { await ctx.logAcesso('ponto:' + c.login, 'rosto_recusado', 'distância ' + score); throw new Error('Rosto não reconhecido. Tente de novo com boa luz e o rosto inteiro na câmera.'); }
    } else {
      metodo = 'pin';
      if (!c.pin_hash || !(await ctx.confereSenha(c.pin_hash, String(b?.pin || ''))).ok) throw new Error('PIN incorreto.');
    }
    const origem = ['app', 'tablet', 'pc'].includes(b?.origem) ? b.origem : 'app';
    const { data: m, error } = await db.rpc('rh_registrar_marcacao', { p_empresa: e.id, p_colab: c.id, p_origem: origem, p_metodo: metodo, p_lat: temLocal ? lat : null, p_lng: temLocal ? lng : null,
      p_precisao: prec, p_dist: dist, p_score: score, p_prova: b?.prova_vida === true, p_ip: ctx.ip() || '', p_aparelho: txt(b?.aparelho, 120) });
    erroDb(error);
    const r = Array.isArray(m) ? m[0] : m;
    await ctx.logAcesso('ponto:' + c.login, 'batida', 'NSR ' + r.nsr);
    return comprovante(e, c, r);
  }
  function comprovante(e: any, c: any, m: any) {
    return {
      titulo: 'Comprovante de Registro de Ponto do Trabalhador', nsr: String(m.nsr).padStart(9, '0'), empregador: e.razao || e.cliente, cnpj: e.cnpj, cei_caepf_cno: e.cei_caepf_cno || '',
      local: e.config?.endereco || '', trabalhador: nomeDe(c), cpf: c.cpf, data: diaLocal(m.data_hora).split('-').reverse().join('/'), hora: horaLocal(m.data_hora) + ':' + new Date(m.data_hora).toISOString().slice(17, 19),
      registro_inpi: e.config?.registro_inpi || 'em registro', hash: m.hash, metodo: m.metodo, origem: m.origem,
    };
  }
  async function pontoComprovante(token: unknown, marcacaoId: unknown) {
    const { c, e } = await sessao(token);
    const { data: m } = await db.from('rh_marcacoes').select('*').eq('id', Number(marcacaoId)).eq('colaborador_id', c.id).maybeSingle();
    if (!m) throw new Error('Batida não encontrada.');
    return comprovante(e, c, m);
  }
  // espelho do mês para o colaborador
  async function pontoEspelho(token: unknown, mes: unknown) {
    const { c, e } = await sessao(token);
    const m = /^\d{4}-\d{2}$/.test(String(mes)) ? String(mes) : hojeAc().slice(0, 7);
    const de = m + '-01', ate = addDias(addDias(de, 32).slice(0, 7) + '-01', -1);
    const d = await dadosPeriodo(c, de, ate);
    const ap = apurarPeriodo(c, e, de, ate < hojeAc() ? ate : hojeAc() < de ? de : ate, d);
    const ap2 = ate > hojeAc() && hojeAc() >= de ? apurarPeriodo(c, e, de, ate, d) : ap;
    return { mes: m, dias: ap2.dias, horas: await resumoHoras(c, e, ap), solicitacoes: d.aj.filter((a: any) => a.data >= de).map(solic) };
  }

  // solicitação de ajuste feita pelo colaborador (sempre vai para o gestor aceitar ou recusar)
  const TIPOS: Record<string, string> = { inclusao: 'Batida esquecida', atestado: 'Atestado médico', falta_justificada: 'Falta justificada', desconsiderar: 'Desconsiderar batida errada', folga: 'Troca de folga / folga compensatória' };
  async function pontoSolicitar(token: unknown, s: any) {
    const { c, e } = await sessao(token);
    const tipo = String(s?.tipo || '');
    if (!TIPOS[tipo]) throw new Error('Tipo de solicitação inválido.');
    const data = String(s?.data || ''), h = hojeAc();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) throw new Error('Informe o dia.');
    if (data > h && tipo !== 'atestado') throw new Error('Só dá para ajustar dias que já passaram (ou hoje).');
    if (data < addDias(h, -90)) throw new Error('O ajuste pode ser pedido até 90 dias depois. Para datas mais antigas, fale com o RH.');
    const motivo = txt(s?.motivo, 500);
    if (motivo.length < 5) throw new Error('Explique o motivo (pelo menos algumas palavras).');
    const linha: any = { empresa_id: e.id, colaborador_id: c.id, data, tipo, motivo, origem: 'colaborador', pedido_por: 'ponto:' + c.login, status: 'pendente', ip: ctx.ip() || '' };
    if (tipo === 'inclusao') {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(s?.hora || ''))) throw new Error('Informe o horário da batida esquecida (HH:MM).');
      if (data === h && String(s.hora) > new Date(Date.now() - 5 * 3600e3).toISOString().slice(11, 16)) throw new Error('Esse horário ainda não chegou.');
      linha.hora = s.hora;
    }
    if (tipo === 'desconsiderar') {
      const { data: m } = await db.from('rh_marcacoes').select('id, data_hora').eq('id', Number(s?.marcacao_id)).eq('colaborador_id', c.id).maybeSingle();
      if (!m || diaLocal(m.data_hora) !== data) throw new Error('Escolha a batida que deve ser desconsiderada.');
      linha.marcacao_id = m.id; linha.hora = horaLocal(m.data_hora);
    }
    if (tipo === 'atestado' || tipo === 'falta_justificada' || tipo === 'folga') {
      const fim = String(s?.data_fim || data);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fim) || fim < data) throw new Error('O último dia precisa ser igual ou depois do primeiro.');
      if (addDias(data, 30) < fim) throw new Error('Período de no máximo 30 dias por solicitação.');
      linha.data_fim = fim;
    }
    // anexo (foto ou PDF do atestado): vai para o armazenamento privado, com o SHA-256 no histórico
    const ax = s?.anexo;
    if (tipo === 'atestado' && !ax?.base64) throw new Error('Anexe a foto ou o PDF do atestado.');
    if (ax?.base64) {
      const tipoArq = String(ax.tipo || '');
      if (!/^(image\/(jpeg|png|webp)|application\/pdf)$/.test(tipoArq)) throw new Error('O anexo precisa ser foto (JPG/PNG) ou PDF.');
      const bytes = Uint8Array.from(atob(String(ax.base64)), (ch) => ch.charCodeAt(0));
      if (bytes.length > 1.4 * 1024 * 1024) throw new Error('Anexo grande demais (máximo 1,4 MB). Fotos são reduzidas sozinhas; um PDF grande precisa ser enviado como foto.');
      const hash = await sha(bytes), ext = tipoArq === 'application/pdf' ? 'pdf' : tipoArq.split('/')[1];
      const caminho = e.id + '/' + c.id + '/' + data + '-' + hash.slice(0, 16) + '.' + ext;
      const { error } = await db.storage.from('rh-anexos').upload(caminho, bytes, { contentType: tipoArq, upsert: true });
      if (error) throw new Error('Não foi possível guardar o anexo: ' + error.message);
      linha.anexo = caminho; linha.anexo_nome = txt(ax.nome, 120) || 'anexo.' + ext; linha.anexo_tipo = tipoArq; linha.anexo_hash = hash;
    }
    const { data: r, error } = await db.from('rh_ajustes').insert(linha).select('*').single();
    erroDb(error);
    await ctx.logAcesso('ponto:' + c.login, 'solicitacao', r.protocolo + ' · ' + TIPOS[tipo] + ' · ' + data);
    return solic(r);
  }
  async function pontoCancelarSolicitacao(token: unknown, id: unknown) {
    const { c } = await sessao(token);
    const { data: a } = await db.from('rh_ajustes').select('id, status, protocolo').eq('id', Number(id)).eq('colaborador_id', c.id).maybeSingle();
    if (!a) throw new Error('Solicitação não encontrada.');
    if (a.status !== 'pendente') throw new Error('Só dá para cancelar solicitação que ainda não foi decidida.');
    erroDb((await db.from('rh_ajustes').update({ status: 'cancelado', decidido_por: 'ponto:' + c.login, decidido_em: new Date().toISOString(), observacao_gestor: 'Cancelada pelo colaborador' }).eq('id', a.id)).error);
    return true;
  }
  async function pontoHistorico(token: unknown, id: unknown) {
    const { c } = await sessao(token);
    const { data: a } = await db.from('rh_ajustes').select('id').eq('id', Number(id)).eq('colaborador_id', c.id).maybeSingle();
    if (!a) throw new Error('Solicitação não encontrada.');
    const { data } = await db.from('rh_ajustes_log').select('evento, por, em, detalhe').eq('ajuste_id', a.id).order('em');
    return data || [];
  }

  const FUNCOES: Record<string, (...a: any[]) => Promise<unknown>> = {
    pontoEu, pontoSair, pontoTrocarSenha, pontoAceitarTermo, pontoCadastrarRosto, pontoCriarPin, pontoHoje, pontoBater, pontoComprovante, pontoEspelho,
    pontoSolicitar, pontoCancelarSolicitacao, pontoHistorico,
  };
  async function rodar(req: any) {
    const fn = String(req?.fn || ''), args = Array.isArray(req?.args) ? req.args : [];
    try {
      if (fn === 'pontoLogin') return { ok: true, r: await pontoLogin(args[0], args[1], args[2]) };
      if (!Object.prototype.hasOwnProperty.call(FUNCOES, fn)) return { ok: false, erro: 'Função não permitida.' };
      return { ok: true, r: await FUNCOES[fn](...args) };
    } catch (e) {
      return { ok: false, erro: String((e as Error)?.message || e) };
    }
  }
  return { rodar, FUNCOES, pontoLogin };
}
