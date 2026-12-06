// Farol Contábil — API do portal no Supabase (Edge Function "farol"), versão 3 (25/11/2026).
// O index.ts publicado no Supabase só importa este arquivo de um commit fixo do GitHub.
//
//   POST { acao: 'portal', fn, args }  ->  { ok: true, r } | { ok: false, erro }
//   POST { acao: 'sync', senha, itens } (receptor / Apps Script)
//
// Segurança (v3):
//  - senhas em PBKDF2-SHA256 (150 mil iterações), migradas sozinhas no primeiro login de cada usuário;
//  - bloqueio por login (8 erros / 15 min) e por IP (60 erros / 15 min; escritórios dividem o mesmo IP);
//  - sessão: expira com 4 h sem uso e, de qualquer jeito, 12 h depois do login; cai na hora ao trocar senha/perfil;
//  - perfis (admin, cpusis, gestor, contador, cliente) e módulos; tudo conferido aqui, não só na tela;
//  - logins ficam no banco (a aba Usuários da planilha deixa de mandar);
//  - registro de auditoria (acessos) com IP.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { criarFin } from './fin.ts';
import { criarCofre } from './cofre.ts';
import { criarRh } from './rh.ts';
import { criarPonto } from './ponto.ts';
import { AsyncLocalStorage } from 'node:async_hooks';
import { APP, APP_VERSAO } from './app_gerado.ts';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const SENHA = Deno.env.get('RECEPTOR_SENHA') || '';
const RECEPTOR = Deno.env.get('RECEPTOR_URL') || 'https://script.google.com/macros/s/AKfycbwySsHymDOemTCxV-Oe-j4B0xHK1OIOtBDF-KjIdhHA0cf9YmLoUcP3AnRVpgW1AZLU/exec';
const VERSAO = '3.0-db';
const OCIOSA_H = 4, ABSOLUTA_H = 12;
const ITER = 150000;

// origens que podem chamar a API pelo navegador (GitHub Pages e o Apps Script antigo)
function corsDe(origem: string | null) {
  const ok = !!origem && (/^https:\/\/cpusiscode\.github\.io$/i.test(origem) || /^https:\/\/[a-z0-9-]+\.googleusercontent\.com$/i.test(origem) || /^https:\/\/script\.google\.com$/i.test(origem));
  return {
    'Access-Control-Allow-Origin': ok ? origem! : 'https://cpusiscode.github.io',
    'Vary': 'Origin',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type, authorization, apikey, x-client-info',
    'Access-Control-Max-Age': '86400',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
  };
}

// ---------------------------------------------------------------- utilidades
export function normal(s: unknown): string {
  return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
}
const hex = (b: ArrayBuffer | Uint8Array) => Array.from(b instanceof Uint8Array ? b : new Uint8Array(b)).map((x) => x.toString(16).padStart(2, '0')).join('');
async function sha256hex(t: string): Promise<string> { return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))); }
async function hashLegado(sal: string, senha: string): Promise<string> {   // formato antigo (planilha): sal$hash
  let h = sal + ':' + senha;
  for (let i = 0; i < 300; i++) h = await sha256hex(h + ':' + sal);
  return h;
}
async function pbkdf2(senha: string, sal: string, iter: number): Promise<string> {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(senha), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(sal), iterations: iter }, k, 256));
}
function aleatorio(n: number): string { const b = new Uint8Array(n); crypto.getRandomValues(b); return hex(b); }
async function novoHash(senha: string): Promise<string> { const sal = aleatorio(16); return 'p2$' + ITER + '$' + sal + '$' + await pbkdf2(senha, sal, ITER); }
async function confereSenha(guardado: string, senha: string): Promise<{ ok: boolean; refazer: boolean }> {
  const p = String(guardado || '').split('$');
  if (p[0] === 'p2' && p.length === 4) { const it = Number(p[1]) || 0; return { ok: iguais(await pbkdf2(senha, p[2], it), p[3]), refazer: it < ITER }; }
  if (p.length === 2) return { ok: iguais(await hashLegado(p[0], senha), p[1]), refazer: true };
  return { ok: false, refazer: false };
}
function iguais(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const mesOk = (m: unknown) => /^\d{4}-\d{2}$/.test(String(m));
function erroDb(e: { message: string } | null) { if (e) throw new Error('Banco: ' + e.message); }
function senhaFraca(senha: string, login: string): string {
  if (senha.length < 8) return 'A senha precisa ter pelo menos 8 caracteres.';
  if (!/[A-Za-z]/.test(senha) || !/\d/.test(senha)) return 'Use letras e números na senha.';
  if (senha.toLowerCase().includes(login.toLowerCase())) return 'A senha não pode conter o login.';
  if (/^(12345678|senha123|password1|farol123|cpusis12)/i.test(senha)) return 'Senha fácil demais.';
  return '';
}

// ---------------------------------------------------------------- perfis e módulos
export const MODULOS: Record<string, string> = {
  painel: 'Painel geral (todas as empresas)', clientes: 'Lista de clientes', resumo: 'Resumo fiscal do cliente', xml: 'Baixar e consultar XML',
  conferencia: 'Conferência IBS/CBS', produtos: 'Análise fiscal de produtos', calculadora: 'Calculadoras tributárias', reuniao: 'Modo Reunião',
  bpo: 'BPO financeiro', servidores: 'Servidores e agentes', usuarios: 'Acessos e permissões', auditoria: 'Registro de acessos',
};
const TODOS = Object.keys(MODULOS);
export const PERFIS: Record<string, { nome: string; max: string[]; padrao: string[] }> = {
  admin: { nome: 'Administrador CPUSIS', max: TODOS, padrao: TODOS },
  cpusis: { nome: 'Equipe CPUSIS', max: TODOS.filter((m) => m !== 'usuarios'), padrao: TODOS.filter((m) => m !== 'usuarios' && m !== 'auditoria') },
  gestor: { nome: 'Gestor da contabilidade', max: ['painel', 'clientes', 'resumo', 'xml', 'conferencia', 'produtos', 'calculadora', 'reuniao', 'bpo', 'usuarios', 'auditoria'],
    padrao: ['painel', 'clientes', 'resumo', 'xml', 'conferencia', 'produtos', 'calculadora', 'reuniao', 'bpo', 'usuarios'] },
  contador: { nome: 'Contador', max: ['painel', 'clientes', 'resumo', 'xml', 'conferencia', 'produtos', 'calculadora', 'reuniao', 'bpo'],
    padrao: ['painel', 'clientes', 'resumo', 'xml', 'conferencia', 'produtos', 'calculadora', 'reuniao', 'bpo'] },
  cliente: { nome: 'Cliente (empresa)', max: ['resumo', 'xml', 'conferencia', 'produtos', 'calculadora', 'bpo'], padrao: ['resumo', 'xml', 'conferencia', 'produtos', 'calculadora', 'bpo'] },
};
// setores da contabilidade (1.76): o gestor escolhe o setor e o portal libera as telas dele
export const SETORES: Record<string, { nome: string; modulos: string[] }> = {
  fiscal: { nome: 'Fiscal', modulos: ['painel', 'clientes', 'resumo', 'xml', 'conferencia', 'produtos', 'calculadora', 'reuniao'] },
  rh: { nome: 'RH', modulos: [] },   // módulo de RH do portal: entra quando for liberado às contabilidades
  financeiro: { nome: 'Financeiro', modulos: ['clientes', 'bpo'] },
};
const chaveCli = (contab: unknown, cliente: unknown) => normal(contab) + '|' + normal(String(cliente || '').split(' / ')[0]);
function modulosDe(perfil: string, escolhidos: string[] | null): string[] {
  const p = PERFIS[perfil] || PERFIS.contador;
  return escolhidos && escolhidos.length ? p.max.filter((m) => escolhidos.includes(m)) : p.padrao.slice();
}

type Sessao = { login: string; nome: string; contabs: string[]; empresa?: { contabilidade: string; cliente: string } | null; perfil?: string; modulos?: string[]; clientes?: string[]; setores?: string[] };
function perfilDe(s: Sessao): string { return s.perfil || (s.contabs.includes('*') ? 'admin' : s.empresa ? 'cliente' : 'contador'); }
function temModulo(s: Sessao, ...ms: string[]): boolean {
  const mods = s.modulos || modulosDe(perfilDe(s), null);
  return ms.some((m) => mods.includes(m));
}
function exigir(s: Sessao, ...ms: string[]) { if (!temModulo(s, ...ms)) throw new Error('Seu acesso não inclui esta função. Fale com o administrador.'); }
function podeVer(s: Sessao, contab: string): boolean {
  if (s.empresa) return normal(s.empresa.contabilidade) === normal(contab);
  if (s.contabs.includes('*')) return true;
  const n = normal(contab);
  return s.contabs.some((c) => normal(c) === n);
}
function podeVerUnidade(s: Sessao, contab: unknown, cliente: unknown): boolean {
  if (s.empresa) return normal(s.empresa.contabilidade) === normal(contab) && normal(s.empresa.cliente) === normal(cliente);
  if (!podeVer(s, String(contab))) return false;
  // colaborador com carteira definida pelo gestor: só os clientes dela
  if (s.clientes && s.clientes.length) return s.clientes.includes(chaveCli(contab, cliente));
  return true;
}

// ---------------------------------------------------------------- pedido atual (IP / navegador) e auditoria
const CTX = new AsyncLocalStorage<{ ip: string; agente: string }>();
const ipAtual = () => CTX.getStore()?.ip || '';
const agenteAtual = () => CTX.getStore()?.agente || '';
async function logAcesso(login: string, acao: string, detalhe: string) {
  await db.from('acessos').insert({ login, acao, detalhe: String(detalhe || '').slice(0, 300), ip: ipAtual() || null });
}

// ---------------------------------------------------------------- sessão
async function sessao(token: unknown): Promise<Sessao> {
  const t = String(token || '');
  if (!/^[0-9a-f]{64}$/.test(t)) throw new Error('SESSAO_EXPIRADA');
  const { data, error } = await db.from('sessoes').select('dados, expira_em, absoluta_ate, visto_em').eq('token', t).maybeSingle();
  erroDb(error);
  const agora = Date.now();
  if (!data || new Date(data.expira_em).getTime() < agora || (data.absoluta_ate && new Date(data.absoluta_ate).getTime() < agora)) throw new Error('SESSAO_EXPIRADA');
  if (!data.visto_em || agora - new Date(data.visto_em).getTime() > 5 * 60e3) {   // renova a janela de uso, sem esperar
    db.from('sessoes').update({ expira_em: new Date(agora + OCIOSA_H * 3600e3).toISOString(), visto_em: new Date(agora).toISOString() }).eq('token', t).then(() => {});
  }
  return data.dados as Sessao;
}
async function derrubarSessoes(login: string, exceto?: string) {
  let q = db.from('sessoes').delete().eq('login', login);
  if (exceto) q = q.neq('token', exceto);
  await q;
}

async function portalLogin(login: unknown, senha: unknown) {
  const l = String(login || '').trim().toLowerCase();
  if (!l || !senha) return { ok: false, erro: 'Informe login e senha.' };
  const agora = Date.now(), IP = ipAtual(), AGENTE = agenteAtual();
  // a tentativa é contada ANTES de conferir a senha, numa operação única no banco: várias tentativas ao mesmo tempo não furam o bloqueio
  const { data: cont, error: eCont } = await db.rpc('login_tentativa', { p_login: l, p_ip: IP || '' });
  erroDb(eCont);
  const c0 = (cont && cont[0]) || { falhas_login: 0, falhas_ip: 0 };
  if (c0.falhas_ip > 60) return { ok: false, erro: 'Muitas tentativas deste computador. Aguarde 15 minutos.' };
  if (c0.falhas_login > 8) return { ok: false, erro: 'Muitas tentativas. Aguarde 15 minutos.' };
  const { data: u, error } = await db.from('usuarios').select('*').eq('login', l).maybeSingle();
  erroDb(error);
  let certo = false, refazer = false;
  if (u && u.ativo === false) return { ok: false, erro: 'Acesso desativado. Fale com a CPUSIS.' };
  if (u) { const c = await confereSenha(String(u.senha_hash || ''), String(senha)); certo = c.ok; refazer = c.refazer; }
  else await pbkdf2(String(senha), 'x', 2000);   // tempo parecido para login inexistente
  if (!certo) {
    await logAcesso(l, 'login_falhou', u ? 'senha incorreta' : 'login inexistente');
    return { ok: false, erro: 'Login ou senha incorretos.' };
  }
  await db.rpc('login_sucesso', { p_login: l, p_ip: IP || '' });
  const perfil = u.perfil || (Array.isArray(u.contabs) && u.contabs.includes('*') ? 'admin' : u.empresa_cliente ? 'cliente' : 'contador');
  const s: Sessao = { login: l, nome: u.nome || l, contabs: u.contabs || [], perfil, modulos: modulosDe(perfil, u.modulos) };
  if (perfil === 'contador' && Array.isArray(u.clientes) && u.clientes.length) s.clientes = u.clientes.map((x: string) => { const [c, k] = String(x).split('|'); return chaveCli(c, k); });
  if (Array.isArray(u.setores) && u.setores.length) s.setores = u.setores;
  if (perfil === 'admin' || perfil === 'cpusis') s.contabs = ['*'];
  if (perfil === 'cliente') {
    if (!u.empresa_contab || !u.empresa_cliente) return { ok: false, erro: 'Login de cliente sem empresa vinculada. Fale com a contabilidade.' };
    s.empresa = { contabilidade: u.empresa_contab, cliente: u.empresa_cliente }; s.contabs = [];
  } else s.contabs = s.contabs.filter((c) => c !== '*' || perfil === 'admin' || perfil === 'cpusis');
  const token = aleatorio(32);
  const { error: e2 } = await db.from('sessoes').insert({ token, login: l, dados: s, expira_em: new Date(agora + OCIOSA_H * 3600e3).toISOString(),
    absoluta_ate: new Date(agora + ABSOLUTA_H * 3600e3).toISOString(), visto_em: new Date(agora).toISOString(), ip: IP || null, agente: AGENTE.slice(0, 200) || null });
  erroDb(e2);
  const upd: Record<string, unknown> = { ultimo_acesso: new Date().toISOString() };
  if (refazer) { upd.senha_hash = await novoHash(String(senha)); }
  await db.from('usuarios').update(upd).eq('login', l);
  await logAcesso(l, 'login', 'portal · ' + (AGENTE.match(/(Edg|Chrome|Firefox|Safari)\/[\d.]+/)?.[0] || 'navegador'));
  if (Math.random() < 0.05) await db.rpc('limpar_sessoes');
  return { ok: true, token, nome: s.nome, admin: perfil === 'admin', perfil, modulos: s.modulos, empresa: s.empresa || null, trocarSenha: !!u.trocar_senha };
}

async function portalTrocarSenha(token: unknown, atual: unknown, nova: unknown) {
  const s = await sessao(token);
  const { data: u } = await db.from('usuarios').select('senha_hash').eq('login', s.login).maybeSingle();
  if (!u || !(await confereSenha(String(u.senha_hash || ''), String(atual || ''))).ok) throw new Error('A senha atual não confere.');
  const n = String(nova || ''), f = senhaFraca(n, s.login); if (f) throw new Error(f);
  if (String(atual) === n) throw new Error('A senha nova precisa ser diferente da atual.');
  erroDb((await db.from('usuarios').update({ senha_hash: await novoHash(n), trocar_senha: false, senha_em: new Date().toISOString() }).eq('login', s.login)).error);
  await derrubarSessoes(s.login, String(token));
  await logAcesso(s.login, 'senha', 'trocou a própria senha');
  return true;
}
async function portalEu(token: unknown) {
  const s = await sessao(token);
  return { login: s.login, nome: s.nome, perfil: perfilDe(s), modulos: s.modulos || modulosDe(perfilDe(s), null), empresa: s.empresa || null, contabs: s.contabs };
}

// ---------------------------------------------------------------- leituras do portal
async function portalAparencia() {
  const { data } = await db.from('aparencia').select('valor').eq('chave', 'portal').maybeSingle();
  if (data?.valor) { try { return JSON.parse(data.valor); } catch { /* segue */ } }
  return { nome: 'Portal Contábil', cor: '#0f6b55', corEscura: '#4cc29c', fundo: '#f3f5f4' };
}
async function todas<T>(q: () => any, passo = 1000): Promise<T[]> {
  const out: T[] = [];
  for (let de = 0; ; de += passo) {
    const { data, error } = await q().range(de, de + passo - 1);
    erroDb(error);
    out.push(...(data || []));
    if (!data || data.length < passo) return out;
  }
}
// clientes desativados (Configurações › Clientes ativos): somem de todas as telas
async function inativos(): Promise<Set<string>> {
  const { data, error } = await db.from('clientes_inativos').select('contab_n, cliente_n'); erroDb(error);
  return new Set((data || []).map((x: any) => x.contab_n + '|' + x.cliente_n));
}
async function unidadesVisiveis(s: Sessao, comInativos = false) {
  const fora = comInativos ? new Set<string>() : await inativos();
  return (await unidadesVisiveis0(s)).filter((u: any) => !fora.has(normal(u.contabilidade) + '|' + normal(u.cliente)));
}
async function unidadesVisiveis0(s: Sessao) {
  if (s.empresa) {
    const { data, error } = await db.from('unidades').select('id, contabilidade, cliente, subpasta, drive_pid').eq('contab_n', normal(s.empresa.contabilidade)).eq('cliente_n', normal(s.empresa.cliente)).order('subpasta_n');
    erroDb(error); return data || [];
  }
  const us = await todas<any>(() => db.from('unidades').select('id, contabilidade, cliente, subpasta, drive_pid').order('contab_n').order('cliente_n').order('subpasta_n'));
  return us.filter((u) => podeVerUnidade(s, u.contabilidade, u.cliente));
}
async function portalDados(token: unknown) {
  const s = await sessao(token);
  const perfil = perfilDe(s), modulos = s.modulos || modulosDe(perfil, null);
  const base = { nome: s.nome, login: s.login, perfil, modulos, empresa: s.empresa || null, versao: VERSAO, admin: perfil === 'admin' };
  if (s.empresa && !modulos.some((m) => ['resumo', 'xml', 'conferencia', 'produtos', 'calculadora'].includes(m))) return { ...base, unidades: [], painel: {}, regimes: {} };
  const us = await unidadesVisiveis(s);
  const ids = us.map((u) => u.id);
  const meses: Record<number, string[]> = {};
  for (let i = 0; i < ids.length; i += 300) {
    const rs = await todas<any>(() => db.from('resumos').select('unidade_id, mes').in('unidade_id', ids.slice(i, i + 300)).order('mes', { ascending: false }));
    rs.forEach((r) => (meses[r.unidade_id] = meses[r.unidade_id] || []).push(r.mes));
  }
  const unidades = us.map((u) => ({ contabilidade: u.contabilidade, cliente: u.cliente, subpasta: u.subpasta, meses: meses[u.id] || [], pid: s.empresa ? '' : (u.drive_pid || '') }));
  const painel: Record<string, unknown> = {};
  if (!s.empresa) {
    const env = await todas<any>(() => db.from('envios').select('contabilidade, cliente, mes, ultimo_contato, situacao, mensagem, maquina, versao'));
    const fora = await inativos();
    env.forEach((e) => {
      if (!podeVerUnidade(s, e.contabilidade, e.cliente)) return;
      if (fora.has(normal(e.contabilidade) + '|' + normal(String(e.cliente || '').split(' / ')[0])) || fora.has(normal(e.contabilidade) + '|' + normal(e.cliente))) return;
      painel[normal(e.contabilidade) + '|' + normal(e.cliente) + '|' + e.mes] = {
        ultimoContato: e.ultimo_contato ? new Date(e.ultimo_contato).toISOString() : '', situacao: e.situacao || '', mensagem: e.mensagem || '',
        contabilidade: e.contabilidade, cliente: e.cliente, mes: e.mes, maquina: e.maquina || '', versao: e.versao || '',
      };
    });
  }
  const regimes: Record<string, string> = {};
  const rg = await todas<any>(() => db.from('regimes').select('contabilidade, cliente, contab_n, cliente_n, regime'));
  rg.forEach((r) => { if (podeVerUnidade(s, r.contabilidade, r.cliente)) regimes[r.contab_n + '|' + r.cliente_n] = r.regime; });
  return { ...base, unidades, painel, regimes };
}
async function acharUnidade(contab: unknown, cliente: unknown, subpasta: unknown) {
  const { data, error } = await db.from('unidades').select('id, contabilidade').eq('contab_n', normal(contab)).eq('cliente_n', normal(cliente)).eq('subpasta_n', normal(subpasta)).maybeSingle();
  erroDb(error);
  return data;
}
async function portalResumo(token: unknown, contab: unknown, cliente: unknown, subpasta: unknown, mes: unknown) {
  const s = await sessao(token);
  exigir(s, 'resumo', 'conferencia', 'produtos', 'xml', 'calculadora');
  if (!podeVerUnidade(s, contab, cliente)) throw new Error('Sem permissão para esta empresa.');
  const u = await acharUnidade(contab, cliente, subpasta);
  if (!u) throw new Error('Cliente não encontrado.');
  const { data, error } = await db.from('resumos').select('dados').eq('unidade_id', u.id).eq('mes', String(mes)).maybeSingle();
  erroDb(error);
  if (!data) throw new Error('Resumo do mês não encontrado.');
  const { data: bx } = await db.from('pendencias_baixa').select('chave, descricao, obs, por, em').eq('unidade_id', u.id).eq('mes', String(mes));
  return JSON.stringify({ ...(data.dados as any), baixas: bx || [] });
}
// ---- pendências concluídas à mão
const chavePend = (p: any) => [p.tipo, p.modelo, Number(p.serie) || 0, p.numero].join('|');
const chaveFalha = (f: any) => ['falha', f.modelo, Number(f.serie) || 0, f.de, f.ate].join('|');
async function baixasDe(unidade: number, mes: string): Promise<Set<string>> {
  const { data } = await db.from('pendencias_baixa').select('chave').eq('unidade_id', unidade).eq('mes', mes);
  return new Set((data || []).map((r: any) => r.chave));
}
// recalcula os números do indicador sem as pendências concluídas (o semáforo, o painel e a reunião leem daqui)
function aplicarBaixas(ind: any, dados: any, set: Set<string>) {
  if (!ind || !dados || !set.size) return ind;
  const pend = (dados.pendencias || []).filter((p: any) => !set.has(chavePend(p)));
  const falhas = (dados.falhasNumeracao || []).filter((f: any) => !set.has(chaveFalha(f)));
  const antes = (dados.pendencias || []).length + (dados.falhasNumeracao || []).length;
  return { ...ind, pendencias: pend.slice(0, 40), pendQtd: pend.length, falhasLista: falhas.slice(0, 10),
    falhas: falhas.reduce((a: number, f: any) => a + (Number(f.quantidade) || 0), 0), baixadas: antes - pend.length - falhas.length };
}
async function pendUnidade(token: unknown, contab: unknown, cliente: unknown, subpasta: unknown, mes: unknown) {
  const s = await sessao(token);
  if (perfilDe(s) === 'cliente' || s.empresa) throw new Error('Só a CPUSIS e a contabilidade marcam pendências como concluídas.');
  exigir(s, 'resumo', 'painel', 'clientes');
  if (!podeVerUnidade(s, contab, cliente)) throw new Error('Sem permissão para esta empresa.');
  if (!mesOk(mes)) throw new Error('Mês inválido.');
  const u = await acharUnidade(contab, cliente, subpasta);
  if (!u) throw new Error('Cliente não encontrado.');
  const { data, error } = await db.from('resumos').select('dados').eq('unidade_id', u.id).eq('mes', String(mes)).maybeSingle();
  erroDb(error);
  if (!data) throw new Error('Resumo do mês não encontrado.');
  return { s, u, dados: data.dados as any };
}
async function regravarIndicador(u: any, mes: string, dados: any) {
  const { data } = await db.from('indicadores').select('dados').eq('unidade_id', u.id).eq('mes', mes).maybeSingle();
  if (!data) return;
  const base = { ...(data.dados as any) };
  // volta ao original (sem baixas) e aplica de novo
  base.pendencias = (dados.pendencias || []).slice(0, 40); base.pendQtd = (dados.pendencias || []).length;
  base.falhasLista = (dados.falhasNumeracao || []).slice(0, 10);
  base.falhas = (dados.falhasNumeracao || []).reduce((a: number, f: any) => a + (Number(f.quantidade) || 0), 0); base.baixadas = 0;
  erroDb((await db.from('indicadores').update({ dados: aplicarBaixas(base, dados, await baixasDe(u.id, mes)) }).eq('unidade_id', u.id).eq('mes', mes)).error);
}
async function portalPendConcluir(token: unknown, contab: unknown, cliente: unknown, subpasta: unknown, mes: unknown, chaves: unknown, obs: unknown) {
  const { s, u, dados } = await pendUnidade(token, contab, cliente, subpasta, mes);
  const validas: Record<string, string> = {};
  (dados.pendencias || []).forEach((p: any) => (validas[chavePend(p)] = (p.modelo === '65' ? 'NFC-e ' : 'NF-e ') + p.numero + ' (' + p.tipo + ')'));
  (dados.falhasNumeracao || []).forEach((f: any) => (validas[chaveFalha(f)] = (f.modelo === '65' ? 'NFC-e ' : 'NF-e ') + (f.de === f.ate ? f.de : f.de + ' a ' + f.ate) + ' (numeração)'));
  const lista = (Array.isArray(chaves) ? chaves : []).map(String).filter((c) => validas[c]).slice(0, 2000);
  if (!lista.length) throw new Error('Nenhuma pendência válida selecionada.');
  const o = String(obs || '').trim().slice(0, 500) || null;
  const agora = new Date().toISOString();
  for (let i = 0; i < lista.length; i += 500) {
    erroDb((await db.from('pendencias_baixa').upsert(lista.slice(i, i + 500).map((c) => ({ unidade_id: u.id, mes: String(mes), chave: c, descricao: validas[c], obs: o, por: s.login, em: agora })), { onConflict: 'unidade_id,mes,chave' })).error);
  }
  await regravarIndicador(u, String(mes), dados);
  await logAcesso(s.login, 'pendencia-concluida', String(cliente) + (subpasta ? ' / ' + String(subpasta) : '') + ' ' + mes + ': ' + (lista.length === 1 ? validas[lista[0]] : lista.length + ' pendências') + (o ? ' · ' + o : ''));
  return { ok: true, concluidas: lista.length };
}
async function portalPendReabrir(token: unknown, contab: unknown, cliente: unknown, subpasta: unknown, mes: unknown, chaves: unknown) {
  const { s, u, dados } = await pendUnidade(token, contab, cliente, subpasta, mes);
  const lista = (Array.isArray(chaves) ? chaves : []).map(String).slice(0, 2000);
  if (!lista.length) throw new Error('Nada selecionado.');
  erroDb((await db.from('pendencias_baixa').delete().eq('unidade_id', u.id).eq('mes', String(mes)).in('chave', lista)).error);
  await regravarIndicador(u, String(mes), dados);
  await logAcesso(s.login, 'pendencia-reaberta', String(cliente) + (subpasta ? ' / ' + String(subpasta) : '') + ' ' + mes + ': ' + lista.length + ' pendência(s)');
  return { ok: true };
}
async function portalIndicadoresLote(token: unknown, meses: unknown) {
  const s = await sessao(token);
  exigir(s, 'painel', 'clientes');
  const ms = (Array.isArray(meses) ? meses : []).map(String).filter(mesOk).slice(0, 24);
  const us = await unidadesVisiveis(s);
  const porId: Record<number, any> = {}; us.forEach((u) => (porId[u.id] = u));
  const res: Record<string, unknown> = {};
  if (!ms.length) return res;
  const ids = us.map((u) => u.id);
  const linhas: any[] = [];
  for (let i = 0; i < ids.length; i += 300) {
    linhas.push(...await todas<any>(() => db.from('indicadores').select('unidade_id, mes, dados').in('mes', ms).in('unidade_id', ids.slice(i, i + 300))));
  }
  ms.forEach((m) => (res[m] = { mes: m, itens: [], faltam: 0, total: 0 }));
  linhas.forEach((l) => {
    const u = porId[l.unidade_id]; if (!u) return;
    const r = res[l.mes] as any;
    r.itens.push({ ...l.dados, contabilidade: u.contabilidade, cliente: u.cliente, subpasta: u.subpasta });
    r.total++;
  });
  return res;
}
async function portalIndicadores(token: unknown, mes: unknown) { return ((await portalIndicadoresLote(token, [mes])) as any)[String(mes)]; }
async function portalSair(token: unknown) {
  const t = String(token || '');
  if (/^[0-9a-f]{64}$/.test(t)) {
    const { data } = await db.from('sessoes').select('login').eq('token', t).maybeSingle();
    await db.from('sessoes').delete().eq('token', t);
    if (data) await logAcesso(data.login, 'sair', '');
  }
  return true;
}

// base fiscal das calculadoras (NCM, ST do Acre, MVA, monofásico)
async function portalNcmBase(token: unknown, versaoCache: unknown) {
  const s = await sessao(token);
  exigir(s, 'calculadora', 'produtos');
  const { data: v } = await db.from('ncm_base_versao').select('versao, fonte, total').maybeSingle();
  if (!v) throw new Error('Base fiscal ainda não carregada.');
  if (String(versaoCache || '') === v.versao) return { versao: v.versao, igual: true };
  const linhas = await todas<any>(() => db.from('ncm_base').select('ncm, descricao, segmento, mva, monofasico').order('ncm'));
  const segs: string[] = [], monos: string[] = [];
  const ix = (arr: string[], x: string | null) => { if (!x) return ''; let i = arr.indexOf(x); if (i < 0) { arr.push(x); i = arr.length - 1; } return String(i); };
  const rows = linhas.map((r) => r.ncm + '|' + r.descricao + '|' + ix(segs, r.segmento) + '|' + (r.mva == null ? '' : Number(r.mva)) + '|' + ix(monos, r.monofasico));
  return { versao: v.versao, fonte: v.fonte, total: v.total, segs, monos, rows };
}

// ---------------------------------------------------------------- acessos e permissões (logins no banco)
function podeAdministrar(s: Sessao): 'tudo' | 'contab' | null {
  const p = perfilDe(s);
  if (p === 'admin') return 'tudo';
  if (p === 'gestor' && temModulo(s, 'usuarios')) return 'contab';
  return null;
}
function alcanceDoGestor(s: Sessao, u: any): boolean {   // o gestor só mexe em contador/cliente das contabilidades dele
  if (!u) return true;
  if (u.perfil === 'admin' || u.perfil === 'cpusis' || u.perfil === 'gestor') return false;
  const cs: string[] = u.perfil === 'cliente' ? [u.empresa_contab] : (u.contabs || []);
  return cs.length > 0 && cs.every((c) => podeVer(s, c));
}
function usuarioPublico(u: any) {
  return { login: u.login, nome: u.nome || '', email: u.email || '', perfil: u.perfil || 'contador', contabs: u.contabs || [], empresa_contab: u.empresa_contab || '', empresa_cliente: u.empresa_cliente || '',
    modulos: u.modulos || null, modulosEfetivos: modulosDe(u.perfil || 'contador', u.modulos), setores: u.setores || [], clientesCarteira: u.clientes || [], ativo: u.ativo !== false, trocar_senha: !!u.trocar_senha, temSenha: !!u.senha_hash,
    ultimo_acesso: u.ultimo_acesso || '', criado_em: u.criado_em || '', criado_por: u.criado_por || '', senha_em: u.senha_em || '', obs: u.obs || '', senhaAntiga: !/^p2\$/.test(String(u.senha_hash || '')) };
}
async function portalUsuarios(token: unknown) {
  const s = await sessao(token);
  const nivel = podeAdministrar(s); if (!nivel) throw new Error('Seu acesso não inclui a administração de logins.');
  const { data, error } = await db.from('usuarios').select('*').order('login'); erroDb(error);
  const us = (data || []).filter((u: any) => nivel === 'tudo' || alcanceDoGestor(s, u));
  const desde = new Date(Date.now() - 30 * 86400e3).toISOString();
  const ac = await todas<any>(() => db.from('acessos').select('login, acao').gte('em', desde).in('acao', ['login', 'download', 'login_falhou']));
  const uso: Record<string, any> = {};
  ac.forEach((a) => { const x = uso[a.login] = uso[a.login] || { login: 0, download: 0, login_falhou: 0 }; x[a.acao]++; });
  const { data: ses } = await db.from('sessoes').select('login, criado_em, visto_em, ip, agente, expira_em, absoluta_ate').gt('expira_em', new Date().toISOString());
  const abertas: Record<string, number> = {}; (ses || []).forEach((x: any) => { if (!x.absoluta_ate || x.absoluta_ate > new Date().toISOString()) abertas[x.login] = (abertas[x.login] || 0) + 1; });
  const contabs = Array.from(new Set((await todas<any>(() => db.from('unidades').select('contabilidade'))).map((u) => u.contabilidade))).filter((c) => nivel === 'tudo' || podeVer(s, c)).sort();
  const clientes = (await todas<any>(() => db.from('unidades').select('contabilidade, cliente'))).filter((u) => nivel === 'tudo' || podeVer(s, u.contabilidade));
  const cli: Record<string, string[]> = {}; clientes.forEach((u) => { const l = cli[u.contabilidade] = cli[u.contabilidade] || []; if (!l.includes(u.cliente)) l.push(u.cliente); });
  Object.values(cli).forEach((l) => l.sort());
  const perfisPermitidos = nivel === 'tudo' ? Object.keys(PERFIS) : ['contador', 'cliente'];
  return {
    usuarios: us.map((u: any) => ({ ...usuarioPublico(u), acessos30: uso[u.login]?.login || 0, downloads30: uso[u.login]?.download || 0, falhas30: uso[u.login]?.login_falhou || 0, sessoes: abertas[u.login] || 0 })),
    perfis: Object.fromEntries(perfisPermitidos.map((p) => [p, PERFIS[p]])), modulos: MODULOS, setores: SETORES, contabilidades: contabs, clientes: cli, nivel, eu: s.login,
  };
}
async function portalSalvarUsuario(token: unknown, d: any) {
  const s = await sessao(token);
  const nivel = podeAdministrar(s); if (!nivel) throw new Error('Seu acesso não inclui a administração de logins.');
  d = d || {};
  const login = String(d.login || '').trim().toLowerCase(), original = String(d.original || '').trim().toLowerCase();
  if (!/^[a-z0-9._@-]{3,40}$/.test(login)) throw new Error('Login: use de 3 a 40 letras, números, ponto, hífen ou @ (sem espaço).');
  const perfil = String(d.perfil || 'contador');
  if (!PERFIS[perfil]) throw new Error('Perfil inválido.');
  if (nivel === 'contab' && !['contador', 'cliente'].includes(perfil)) throw new Error('Você só pode criar logins de contador ou de cliente.');
  const { data: antigo } = original ? await db.from('usuarios').select('*').eq('login', original).maybeSingle() : { data: null };
  if (original && !antigo) throw new Error('Login não encontrado.');
  if (nivel === 'contab' && antigo && !alcanceDoGestor(s, antigo)) throw new Error('Este login não é da sua contabilidade.');
  if (login !== original) { const { data: ja } = await db.from('usuarios').select('login').eq('login', login).maybeSingle(); if (ja) throw new Error('Já existe o login "' + login + '".'); }
  let contabs: string[] = (Array.isArray(d.contabs) ? d.contabs : []).map((c: unknown) => String(c).trim()).filter(Boolean);
  let empC: string | null = null, empK: string | null = null;
  if (perfil === 'admin' || perfil === 'cpusis') contabs = ['*'];
  else if (perfil === 'cliente') {
    empC = String(d.empresa_contab || '').trim(); empK = String(d.empresa_cliente || '').trim();
    if (!empC || !empK) throw new Error('Escolha a empresa do login de cliente.');
    const { data: un } = await db.from('unidades').select('id').eq('contab_n', normal(empC)).eq('cliente_n', normal(empK)).limit(1);
    if (!un || !un.length) throw new Error('Empresa não encontrada no Farol.');
    contabs = [];
  } else {
    contabs = contabs.filter((c) => c !== '*');
    if (!contabs.length) throw new Error('Escolha pelo menos uma contabilidade.');
  }
  if (nivel === 'contab') {
    const cs = perfil === 'cliente' ? [empC!] : contabs;
    if (!cs.every((c) => podeVer(s, c))) throw new Error('Você só pode dar acesso às suas contabilidades.');
  }
  if (original === s.login && (perfil !== perfilDe(s) || d.ativo === false)) throw new Error('Você não pode mudar o seu próprio perfil nem se desativar.');
  let modulos: string[] | null = Array.isArray(d.modulos) ? d.modulos.map(String).filter((m: string) => PERFIS[perfil].max.includes(m)) : null;
  // setores (contador): as telas saem dos setores marcados; o ajuste fino por tela continua valendo dentro deles
  const setores: string[] = perfil === 'contador' && Array.isArray(d.setores) ? d.setores.map(String).filter((x: string) => SETORES[x]) : [];
  if (setores.length) {
    const doSetor = new Set(setores.flatMap((x) => SETORES[x].modulos));
    modulos = (modulos && modulos.length ? modulos : PERFIS[perfil].max).filter((m) => doSetor.has(m));
    if (!modulos.length) modulos = ['clientes'];   // só RH por enquanto: vê a lista, telas de RH entram depois
  }
  // carteira (contador): clientes escolhidos pelo gestor, sempre dentro das contabilidades do login
  let carteira: string[] = [];
  if (perfil === 'contador' && Array.isArray(d.clientes) && d.clientes.length) {
    const us0 = await todas<any>(() => db.from('unidades').select('contabilidade, cliente'));
    const valido: Record<string, string> = {}; us0.forEach((x) => (valido[chaveCli(x.contabilidade, x.cliente)] = x.contabilidade + '|' + x.cliente));
    const cn = new Set(contabs.map((c) => normal(c)));
    d.clientes.forEach((x: unknown) => { const [c, k] = String(x).split('|'); const v = valido[chaveCli(c, k)]; if (v && cn.has(normal(c)) && !carteira.includes(v)) carteira.push(v); });
    if (!carteira.length) throw new Error('Nenhum dos clientes escolhidos é das contabilidades deste login.');
  }
  if (nivel === 'contab' && modulos && modulos.includes('usuarios')) throw new Error('Só o administrador dá o acesso de administração de logins.');
  const row: Record<string, unknown> = { login, nome: String(d.nome || login).slice(0, 80), email: String(d.email || '').slice(0, 120) || null, perfil, contabs, empresa_contab: empC, empresa_cliente: empK,
    modulos: modulos && modulos.length ? modulos : null, setores: setores.length ? setores : null, clientes: carteira.length ? carteira : null, ativo: d.ativo !== false, obs: String(d.obs || '').slice(0, 300) || null, trocar_senha: !!d.trocar_senha };
  const senha = String(d.senha || '');
  if (senha) { const f = senhaFraca(senha, login); if (f) throw new Error(f); row.senha_hash = await novoHash(senha); row.senha_em = new Date().toISOString(); row.trocar_senha = d.trocar_senha !== false; }
  else if (!antigo) throw new Error('Informe a senha do login novo.');
  if (antigo) {
    erroDb((await db.from('usuarios').update(row).eq('login', original)).error);
    await derrubarSessoes(original);   // permissões novas valem já no próximo clique
  } else {
    row.criado_por = s.login; row.criado_em = new Date().toISOString();
    erroDb((await db.from('usuarios').insert(row)).error);
  }
  await logAcesso(s.login, 'admin_login', (antigo ? 'alterou ' : 'criou ') + login + ' · ' + perfil + (setores.length ? ' · setores: ' + setores.join(', ') : '') + (carteira.length ? ' · ' + carteira.length + ' cliente(s)' : '') + (senha ? ' · senha nova' : '') + (row.ativo ? '' : ' · DESATIVADO'));
  return await portalUsuarios(token);
}
async function portalExcluirUsuario(token: unknown, login: unknown) {
  const s = await sessao(token);
  const nivel = podeAdministrar(s); if (!nivel) throw new Error('Seu acesso não inclui a administração de logins.');
  const l = String(login || '').trim().toLowerCase();
  if (l === s.login) throw new Error('Você não pode excluir o seu próprio login.');
  const { data: u } = await db.from('usuarios').select('*').eq('login', l).maybeSingle();
  if (!u) throw new Error('Login não encontrado.');
  if (nivel === 'contab' && !alcanceDoGestor(s, u)) throw new Error('Este login não é da sua contabilidade.');
  if (u.perfil === 'admin') { const { count } = await db.from('usuarios').select('login', { count: 'exact', head: true }).eq('perfil', 'admin').neq('ativo', false); if ((count || 0) <= 1) throw new Error('Não dá para excluir o último administrador.'); }
  await derrubarSessoes(l);
  erroDb((await db.from('usuarios').delete().eq('login', l)).error);
  await logAcesso(s.login, 'admin_login', 'excluiu ' + l + ' (' + u.perfil + ')');
  return await portalUsuarios(token);
}
// situação do Robô do Avante (últimas execuções, pelo que ele registra em envios)
async function portalRoboStatus(token: unknown) {
  const s = await sessao(token); soCpusis(s);
  const { data, error } = await db.from('envios').select('contabilidade, cliente, mes, situacao, mensagem, maquina, versao, ultimo_contato').like('versao', 'robo-avante%').order('ultimo_contato', { ascending: false }).limit(200);
  erroDb(error);
  const fora = await inativos();
  const l = (data || []).filter((r: any) => !fora.has(normal(r.contabilidade) + '|' + normal(String(r.cliente || '').split(' / ')[0])));
  const ult = l[0]?.ultimo_contato || null;
  const rodada = ult ? l.filter((r: any) => new Date(ult).getTime() - new Date(r.ultimo_contato).getTime() < 6 * 3600e3) : [];
  return { ultimo: ult, versao: l[0]?.versao || '', maquina: l[0]?.maquina || '', horasSemRodar: ult ? Math.round((Date.now() - new Date(ult).getTime()) / 3600e3) : null,
    clientes: rodada.length, erros: rodada.filter((r: any) => r.situacao === 'ERRO').length,
    doisFatores: rodada.some((r: any) => /2 fatores/i.test(r.mensagem || '')),
    itens: rodada.map((r: any) => ({ contabilidade: r.contabilidade, cliente: r.cliente, situacao: r.situacao, mensagem: r.mensagem, em: r.ultimo_contato })),
    ignorados: ((await db.from('robo_ignorados').select('contabilidade, cliente, subpasta, obs, por, em').order('cliente')).data || []) };
}
// marca/desmarca um cliente para o Robô do Avante pular (só CPUSIS)
async function portalRoboIgnorar(token: unknown, contab: unknown, cliente: unknown, subpasta: unknown, ignorar: unknown, obs: unknown) {
  const s = await sessao(token); soCpusis(s);
  const chave = { contab_n: normal(contab), cliente_n: normal(cliente), subpasta_n: normal(subpasta) };
  if (!chave.contab_n || !chave.cliente_n) throw new Error('Cliente inválido.');
  const nome = String(cliente) + (subpasta ? ' / ' + String(subpasta) : '') + ' (' + String(contab) + ')';
  if (ignorar) {
    erroDb((await db.from('robo_ignorados').upsert({ ...chave, contabilidade: String(contab), cliente: String(cliente), subpasta: String(subpasta || ''), obs: String(obs || '').slice(0, 300) || null, por: s.login, em: new Date().toISOString() }, { onConflict: 'contab_n,cliente_n,subpasta_n' })).error);
    await logAcesso(s.login, 'robo-ignorar', nome);
  } else {
    erroDb((await db.from('robo_ignorados').delete().match(chave)).error);
    await logAcesso(s.login, 'robo-reativar', nome);
  }
  return { ok: true };
}
// Central (CPUSIS): o mesmo CNPJ em mais de um cliente = cliente duplicado ou XML na pasta errada
async function portalDuplicados(token: unknown) {
  const s = await sessao(token); soCpusis(s);
  const d = new Date(); d.setUTCMonth(d.getUTCMonth() - 3); const desde = d.toISOString().slice(0, 7);
  const rs = await todas<any>(() => db.from('resumos').select('unidade_id, mes, cnpj:dados->>cnpj').gte('mes', desde));
  const us = await unidadesVisiveis(s); const porId: Record<number, any> = {}; us.forEach((u: any) => (porId[u.id] = u));
  const ult: Record<number, { mes: string, cnpj: string }> = {};
  rs.forEach((r) => { const c = String(r.cnpj || '').replace(/\D/g, ''); if (!c || !porId[r.unidade_id]) return; if (!ult[r.unidade_id] || r.mes > ult[r.unidade_id].mes) ult[r.unidade_id] = { mes: r.mes, cnpj: c }; });
  const grupos: Record<string, any[]> = {};
  Object.entries(ult).forEach(([id, x]) => { const u = porId[Number(id)]; (grupos[x.cnpj] = grupos[x.cnpj] || []).push({ contabilidade: u.contabilidade, cliente: u.cliente, subpasta: u.subpasta || '', mes: x.mes }); });
  return { duplicados: Object.entries(grupos).filter(([, l]) => l.length > 1).map(([cnpj, l]) => ({ cnpj, clientes: l })) };
}
// Configurações › Clientes ativos: lista todos os clientes (ativos e desativados)
async function portalClientesAtivos(token: unknown) {
  const s = await sessao(token); soCpusis(s);
  const us = await todas<any>(() => db.from('unidades').select('contabilidade, cliente, subpasta, contab_n, cliente_n').order('contab_n').order('cliente_n'));
  const { data: ina, error } = await db.from('clientes_inativos').select('*'); erroDb(error);
  const iMap: Record<string, any> = {}; (ina || []).forEach((x: any) => (iMap[x.contab_n + '|' + x.cliente_n] = x));
  const ult: Record<string, string> = {};
  (await todas<any>(() => db.from('envios').select('contabilidade, cliente, ultimo_contato'))).forEach((e) => {
    const k = normal(e.contabilidade) + '|' + normal(String(e.cliente || '').split(' / ')[0]);
    const t = e.ultimo_contato ? new Date(e.ultimo_contato).toISOString() : ''; if (t > (ult[k] || '')) ult[k] = t;
  });
  const cli: Record<string, any> = {};
  us.forEach((u) => {
    const k = u.contab_n + '|' + u.cliente_n;
    const c = cli[k] = cli[k] || { contabilidade: u.contabilidade, cliente: u.cliente, subpastas: [], ultimo: ult[k] || '', inativo: null };
    if (u.subpasta) c.subpastas.push(u.subpasta);
  });
  Object.entries(iMap).forEach(([k, x]) => { cli[k] = cli[k] || { contabilidade: x.contabilidade, cliente: x.cliente, subpastas: [], ultimo: ult[k] || '' }; cli[k].inativo = { motivo: x.motivo || '', por: x.por || '', em: x.em }; });
  return { clientes: Object.values(cli) };
}
async function portalClienteAtivo(token: unknown, contab: unknown, cliente: unknown, ativo: unknown, motivo: unknown) {
  const s = await sessao(token); soCpusis(s);
  const chave = { contab_n: normal(contab), cliente_n: normal(cliente) };
  if (!chave.contab_n || !chave.cliente_n) throw new Error('Cliente inválido.');
  const nome = String(cliente) + ' (' + String(contab) + ')';
  if (ativo) {
    erroDb((await db.from('clientes_inativos').delete().match(chave)).error);
    await logAcesso(s.login, 'cliente-reativado', nome);
  } else {
    erroDb((await db.from('clientes_inativos').upsert({ ...chave, contabilidade: String(contab), cliente: String(cliente), motivo: String(motivo || '').slice(0, 300) || null, por: s.login, em: new Date().toISOString() }, { onConflict: 'contab_n,cliente_n' })).error);
    await logAcesso(s.login, 'cliente-desativado', nome + (motivo ? ': ' + String(motivo).slice(0, 120) : ''));
  }
  return { ok: true };
}
// o robô pergunta, com a senha do receptor, quais clientes pular
async function roboConfig(req: any) {
  if (!SENHA || !iguais(String(req.senha || ''), SENHA)) return { ok: false, erro: 'Senha inválida.' };
  const { data, error } = await db.from('robo_ignorados').select('contab_n, cliente_n, subpasta_n');
  erroDb(error);
  return { ok: true, ignorados: data || [] };
}
async function portalSessoes(token: unknown, login: unknown) {
  const s = await sessao(token);
  const nivel = podeAdministrar(s); if (!nivel) throw new Error('Sem permissão.');
  const l = String(login || '').trim().toLowerCase();
  const { data: u } = await db.from('usuarios').select('*').eq('login', l).maybeSingle();
  if (nivel === 'contab' && !alcanceDoGestor(s, u)) throw new Error('Este login não é da sua contabilidade.');
  const { data } = await db.from('sessoes').select('criado_em, visto_em, ip, agente, expira_em, absoluta_ate').eq('login', l).gt('expira_em', new Date().toISOString()).order('criado_em', { ascending: false });
  const { data: ac } = await db.from('acessos').select('em, acao, detalhe, ip').eq('login', l).order('em', { ascending: false }).limit(40);
  return { sessoes: data || [], acessos: ac || [] };
}
async function portalDerrubarSessoes(token: unknown, login: unknown) {
  const s = await sessao(token);
  const nivel = podeAdministrar(s); if (!nivel) throw new Error('Sem permissão.');
  const l = String(login || '').trim().toLowerCase();
  const { data: u } = await db.from('usuarios').select('*').eq('login', l).maybeSingle();
  if (nivel === 'contab' && !alcanceDoGestor(s, u)) throw new Error('Este login não é da sua contabilidade.');
  await derrubarSessoes(l, l === s.login ? String(token) : undefined);
  await logAcesso(s.login, 'admin_login', 'encerrou as sessões de ' + l);
  return true;
}
async function portalAuditoria(token: unknown, filtro: any) {
  const s = await sessao(token);
  exigir(s, 'auditoria');
  const nivel = podeAdministrar(s) || (perfilDe(s) === 'cpusis' ? 'tudo' : null);
  if (!nivel) throw new Error('Sem permissão.');
  let q = db.from('acessos').select('em, login, acao, detalhe, ip').order('em', { ascending: false }).limit(500);
  const f = filtro || {};
  if (f.login) q = q.eq('login', String(f.login).toLowerCase());
  if (f.acao) q = q.eq('acao', String(f.acao));
  let linhas = (await q).data || [];
  if (nivel === 'contab') {
    const { data: us } = await db.from('usuarios').select('*');
    const meus = new Set((us || []).filter((u: any) => u.login === s.login || alcanceDoGestor(s, u)).map((u: any) => u.login));
    linhas = linhas.filter((a: any) => meus.has(a.login));
  }
  return linhas;
}
// login de empresa do BPO (antes ia para a planilha)
async function portalFinLoginEmpresa(token: unknown, u: any) {
  const s = await sessao(token);
  if (!['admin', 'cpusis'].includes(perfilDe(s))) throw new Error('Só a CPUSIS cria o login da empresa no BPO.');
  const login = String(u?.login || '').trim().toLowerCase();
  if (!/^[a-z0-9._@-]{3,40}$/.test(login)) throw new Error('Login: use de 3 a 40 letras, números, ponto, hífen ou @ (sem espaço).');
  const { data: ja } = await db.from('usuarios').select('*').eq('login', login).maybeSingle();
  if (ja && (normal(ja.empresa_contab) !== normal(u.contabilidade) || normal(ja.empresa_cliente) !== normal(u.cliente))) throw new Error('Já existe o login "' + login + '" para outro uso.');
  const row: Record<string, unknown> = { login, nome: String(u.nome || login), perfil: 'cliente', contabs: [], empresa_contab: String(u.contabilidade || ''), empresa_cliente: String(u.cliente || ''), ativo: u.ativo !== false };
  if (u.senha) { const f = senhaFraca(String(u.senha), login); if (f) throw new Error(f); row.senha_hash = await novoHash(String(u.senha)); row.senha_em = new Date().toISOString(); row.trocar_senha = true; }
  else if (!ja) throw new Error('Informe a senha do login novo.');
  if (ja) { erroDb((await db.from('usuarios').update(row).eq('login', login)).error); await derrubarSessoes(login); }
  else { row.criado_por = s.login; erroDb((await db.from('usuarios').insert(row)).error); }
  await logAcesso(s.login, 'admin_login', (ja ? 'alterou ' : 'criou ') + login + ' · cliente BPO');
  return await FIN.funcoes.portalFinCarteira(token);
}

// ---------------------------------------------------------------- repasse ao receptor (Drive)
// Clientes duplicados: a busca percorre o Drive inteiro no receptor (lenta). Guarda a última lista no banco e devolve na hora;
// se tiver mais de 10 min, busca de novo por trás (EdgeRuntime.waitUntil). 'atualizar' força a busca agora; unificar limpa a lista.
async function unificarComCache(args: unknown[]) {
  const escolhas = args[1];
  const busca = async () => {
    const r: any = await repassar('portalUnificar', [args[0], null]);
    if (r && r.ok) await db.from('portal_config').upsert({ chave: 'unificar_cache', valor: { em: new Date().toISOString(), r: r.r }, atualizado_em: new Date().toISOString() });
    return r;
  };
  if (Array.isArray(escolhas) && escolhas.length) {
    const r: any = await repassar('portalUnificar', args);
    await db.from('portal_config').delete().eq('chave', 'unificar_cache');
    return r;
  }
  { const s0 = await sessao(args[0]); (REGRAS as any).portalUnificar(s0, args); }   // só admin, também para a lista guardada
  if (escolhas !== 'atualizar') {
    const { data } = await db.from('portal_config').select('valor').eq('chave', 'unificar_cache').maybeSingle();
    const c: any = data?.valor;
    if (c?.r && c.em) {
      const idade = Date.now() - new Date(c.em).getTime();
      if (idade < 7 * 24 * 3600e3) {
        const velho = idade > 10 * 60e3;
        if (velho) { const er = (globalThis as any).EdgeRuntime; const p = busca().catch(() => null); if (er?.waitUntil) er.waitUntil(p); }
        return { ok: true, r: { ...c.r, cacheEm: c.em, atualizando: velho } };
      }
    }
  }
  const r: any = await busca();
  if (r?.ok) r.r = { ...r.r, cacheEm: new Date().toISOString(), atualizando: false };
  return r;
}
async function repassar(fn: string, args: unknown[]) {
  if (!RECEPTOR || !SENHA) throw new Error('Receptor não configurado no banco (RECEPTOR_URL / RECEPTOR_SENHA).');
  const s = fn === 'portalAparencia' ? null : await sessao(args[0]);
  if (s) {
    const regra = Object.prototype.hasOwnProperty.call(REGRAS, fn) ? REGRAS[fn] : null;
    if (regra) regra(s, args);
    if (fn === 'portalArquivo') await logAcesso(s.login, 'download', [args[1], args[2], args[3], args[4]].filter(Boolean).join(' / '));
  }
  const r = await fetch(RECEPTOR, {
    method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ acao: 'portalInterno', senha: SENHA, sessao: s, fn, args }),
  });
  if (!r.ok) throw new Error('Receptor respondeu ' + r.status + '. Tente de novo.');
  return await r.json();
}
async function receptor(acao: string, dados: Record<string, unknown>) {
  const r = await fetch(RECEPTOR, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ ...dados, acao, senha: SENHA }) });
  if (!r.ok) throw new Error('Receptor respondeu ' + r.status + '.');
  return await r.json();
}
// permissão de cada função repassada (o receptor ainda confere a contabilidade/empresa)
const soAdmin = (s: Sessao) => { if (perfilDe(s) !== 'admin') throw new Error('Só o administrador da CPUSIS pode fazer isso.'); };
const soCpusis = (s: Sessao) => { if (!['admin', 'cpusis'].includes(perfilDe(s))) throw new Error('Só a equipe da CPUSIS pode fazer isso.'); };
const REGRAS: Record<string, (s: Sessao, a: unknown[]) => void> = {
  portalArquivo: (s, a) => { exigir(s, 'xml', 'produtos', 'conferencia', 'calculadora'); if (!podeVerUnidade(s, a[1], a[2])) throw new Error('Sem permissão para esta empresa.'); },
  portalParte: (s) => exigir(s, 'xml', 'produtos', 'conferencia', 'calculadora'),
  portalAdmin: soCpusis, portalServidores: (s) => { soCpusis(s); exigir(s, 'servidores'); }, portalSalvarServidor: soAdmin, portalComando: soAdmin,
  portalCriarContabilidade: soAdmin, portalCriarCliente: soCpusis, portalSalvarRegime: soCpusis, portalUnificar: soAdmin,
  portalFinCarteira: (s) => exigir(s, 'bpo'), portalFinSalvarBpo: soCpusis,
};
const FIN = criarFin({ db, sessao, normal, podeVer, podeVerUnidade, receptor, repassar } as any);
// as funções do BPO conferem a empresa; aqui confere o módulo
function comModulo(fn: (...a: any[]) => Promise<unknown>) {
  return async (...a: any[]) => { const s = await sessao(a[0]); exigir(s, 'bpo'); return await fn(...a); };
}
const COFRE = criarCofre({ db, sessao, perfilDe, logAcesso, todas, inativos, normal } as any);
const RH = criarRh({ db, sessao, perfilDe, logAcesso, normal, novoHash, inativos } as any);
const PONTO = criarPonto({ db, novoHash, confereSenha, logAcesso, ip: () => ipAtual() || '', agente: () => agenteAtual() || '' } as any);
const FIN_FUNCOES: Record<string, (...a: any[]) => Promise<unknown>> = {};
Object.entries(FIN.funcoes).forEach(([k, f]) => (FIN_FUNCOES[k] = k === 'portalFinPlano' ? f : comModulo(f)));

async function portalAdmin(token: unknown) {   // estrutura e regimes vêm do receptor; logins, do banco
  const r = await repassar('portalAdmin', [token]);
  if (!r?.ok) throw new Error(r?.erro || 'Erro ao carregar.');
  try { const u = await portalUsuarios(token); r.r.usuarios = u.usuarios; } catch { /* segue */ }
  return r.r;
}


// ---------------------------------------------------------------- SPED Fiscal: dados do contador (registro 0100), um por contabilidade
const CAMPOS_CONTADOR = ['nome', 'cpf', 'crc', 'cnpj', 'cep', 'end', 'num', 'compl', 'bairro', 'fone', 'email', 'mun'];
function cpfValido(c: string): boolean {
  c = c.replace(/\D/g, ''); if (c.length !== 11 || /^(\d)\1+$/.test(c)) return false;
  for (let t = 9; t < 11; t++) { let s = 0; for (let i = 0; i < t; i++) s += +c[i] * (t + 1 - i); if (((s * 10) % 11) % 10 !== +c[t]) return false; }
  return true;
}
function contadorCompleto(d: any): boolean {
  return !!d && !!String(d.nome || '').trim() && cpfValido(String(d.cpf || '')) && !!String(d.crc || '').trim() && /^\d{7}$/.test(String(d.mun || '').replace(/\D/g, '')) &&
    /\S+@\S+\.\S+/.test(String(d.email || '')) && String(d.fone || '').replace(/\D/g, '').length >= 10;
}
// contabilidades do usuário que têm cliente obrigado ao SPED Fiscal: Lucro Presumido/Real (CRT 3) ou Simples acima do sublimite (CRT 2)
async function portalSpedContador(token: unknown) {
  const s = await sessao(token);
  if (s.empresa) return { bloquear: false, lista: [] };
  const us = await unidadesVisiveis(s);
  const nomes: Record<string, string> = {}; const porId: Record<number, string> = {};
  us.forEach((u: any) => { const n = normal(u.contabilidade); nomes[n] = nomes[n] || u.contabilidade; porId[u.id] = n; });
  const desde = new Date(Date.now() - 100 * 86400e3).toISOString().slice(0, 7);
  const obrig: Record<string, number> = {};
  const ids = Object.keys(porId).map(Number);
  for (let i = 0; i < ids.length; i += 300) {
    const { data, error } = await db.from('resumos').select('unidade_id, crt:dados->>crt').in('unidade_id', ids.slice(i, i + 300)).gte('mes', desde);
    erroDb(error);
    (data || []).forEach((r: any) => { if (r.crt === '2' || r.crt === '3') obrig[porId[r.unidade_id]] = (obrig[porId[r.unidade_id]] || 0) + 1; });
  }
  (await todas<any>(() => db.from('regimes').select('contab_n, regime'))).forEach((r) => {
    if (nomes[r.contab_n] && /PRESUMIDO|REAL|NORMAL/i.test(String(r.regime || ''))) obrig[r.contab_n] = (obrig[r.contab_n] || 0) + 1;
  });
  const chaves = Object.keys(nomes);
  const { data: ds, error: e2 } = await db.from('contador_sped').select('contab_n, dados, atualizado_em, atualizado_por').in('contab_n', chaves.length ? chaves : ['-']);
  erroDb(e2);
  const dMap: Record<string, any> = {}; (ds || []).forEach((d: any) => (dMap[d.contab_n] = d));
  const lista = chaves.sort().map((n) => ({ contabilidade: nomes[n], precisaSped: !!obrig[n], dados: dMap[n]?.dados || null, completo: contadorCompleto(dMap[n]?.dados),
    atualizado: dMap[n]?.atualizado_em || null }));
  const bloquear = perfilDe(s) === 'contador' && lista.some((x) => x.precisaSped && !x.completo);
  return { bloquear, lista };
}
async function portalSpedContadorSalvar(token: unknown, contabilidade: unknown, dados: any) {
  const s = await sessao(token);
  const contab = String(contabilidade || '');
  if (s.empresa || !contab || !podeVer(s, contab)) throw new Error('Sem acesso a esta contabilidade.');
  const d: Record<string, string> = {};
  CAMPOS_CONTADOR.forEach((k) => (d[k] = String((dados || {})[k] || '').trim().slice(0, 120)));
  ['cpf', 'cnpj', 'cep', 'fone', 'mun'].forEach((k) => (d[k] = d[k].replace(/\D/g, '')));
  if (!d.nome) throw new Error('Informe o nome do contador.');
  if (!cpfValido(d.cpf)) throw new Error('CPF do contador inválido.');
  if (!d.crc) throw new Error('Informe o CRC do contador.');
  if (!/\S+@\S+\.\S+/.test(d.email)) throw new Error('Informe um e-mail válido.');
  if (d.fone.length < 10) throw new Error('Informe o telefone com DDD.');
  if (!/^\d{7}$/.test(d.mun)) throw new Error('Informe o município (código IBGE de 7 dígitos).');
  if (d.cnpj && d.cnpj.length !== 14) throw new Error('CNPJ do escritório inválido (14 dígitos) ou deixe em branco.');
  const { error } = await db.from('contador_sped').upsert({ contab_n: normal(contab), contabilidade: contab, dados: d, atualizado_em: new Date().toISOString(), atualizado_por: s.login }, { onConflict: 'contab_n' });
  erroDb(error);
  await logAcesso(s.login, 'sped_contador', 'dados do contador salvos · ' + contab);
  return true;
}


// ---------------------------------------------------------------- preferências e valores informados (antes ficavam no navegador)
// escopo 'usuario': do próprio login · escopo 'cliente': [contabilidade, cliente, subpasta], com controle de acesso
function donoPref(s: Sessao, escopo: unknown, alvo: any): string {
  if (escopo === 'usuario') return 'u:' + s.login;
  if (escopo === 'cliente' && Array.isArray(alvo) && alvo.length >= 2) {
    if (!podeVerUnidade(s, alvo[0], alvo[1])) throw new Error('Sem acesso a este cliente.');
    return 'c:' + normal(alvo[0]) + '|' + normal(alvo[1]) + '|' + normal(alvo[2] || '');
  }
  throw new Error('Preferência inválida.');
}
async function portalPrefs(token: unknown, escopo: unknown, alvo: unknown) {
  const s = await sessao(token);
  const { data, error } = await db.from('portal_prefs').select('chave, valor').eq('dono', donoPref(s, escopo, alvo));
  erroDb(error);
  const out: Record<string, unknown> = {}; (data || []).forEach((r: any) => (out[r.chave] = r.valor));
  return out;
}
async function portalPrefSalvar(token: unknown, escopo: unknown, alvo: unknown, chave: unknown, valor: unknown) {
  const s = await sessao(token);
  const k = String(chave || '');
  if (!/^[a-z0-9_:.-]{1,60}$/i.test(k)) throw new Error('Preferência inválida.');
  if (JSON.stringify(valor ?? null).length > 2000) throw new Error('Valor grande demais.');
  const dono = donoPref(s, escopo, alvo);
  if (valor === null || valor === undefined || valor === '') { erroDb((await db.from('portal_prefs').delete().eq('dono', dono).eq('chave', k)).error); return true; }
  erroDb((await db.from('portal_prefs').upsert({ dono, chave: k, valor, atualizado_em: new Date().toISOString(), atualizado_por: s.login }, { onConflict: 'dono,chave' })).error);
  return true;
}

// Triangulação: guarda o resultado da conferência (relatórios da Sefaz × XML × SPED) — os arquivos não sobem
function donoTri(s: Sessao, alvo: unknown, mes: unknown): { dono: string; mes: string } {
  if (perfilDe(s) === 'cliente' || s.empresa) throw new Error('A triangulação é feita pela contabilidade.');
  exigir(s, 'xml');
  const m = String(mes || ''); if (!mesOk(m)) throw new Error('Mês inválido.');
  return { dono: donoPref(s, 'cliente', alvo), mes: m };
}
async function portalTriSalvar(token: unknown, alvo: unknown, mes: unknown, resultado: unknown) {
  const s = await sessao(token);
  const d = donoTri(s, alvo, mes);
  if (!resultado || typeof resultado !== 'object') throw new Error('Resultado inválido.');
  if (JSON.stringify(resultado).length > 400000) throw new Error('Resultado grande demais.');
  erroDb((await db.from('triangulacoes').insert({ dono: d.dono, mes: d.mes, resultado, criado_por: s.login })).error);
  await logAcesso(s.login, 'triangulacao', d.dono.slice(2) + ' ' + d.mes);
  return true;
}
async function portalTriLista(token: unknown, alvo: unknown, mes: unknown) {
  const s = await sessao(token);
  const d = donoTri(s, alvo, mes);
  const { data, error } = await db.from('triangulacoes').select('criado_em, criado_por, resultado').eq('dono', d.dono).eq('mes', d.mes).order('criado_em', { ascending: false }).limit(10);
  erroDb(error);
  return data || [];
}

// Código do portal: fica no servidor e só vai para o navegador de quem fez login (o repositório é privado).
const APP_CACHE = new Map<string, string>();
const APP_ARQS = ['index.html', 'calc/sn.html', 'calc/lp.html', 'calc/motor.js'];
async function appTexto(nome: string): Promise<string> {
  const c = APP_CACHE.get(nome); if (c != null) return c;
  const b64 = APP[nome]; if (!b64) throw new Error('Portal em atualização. Tente de novo em alguns minutos.');
  const bin = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
  const txt = await new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  APP_CACHE.set(nome, txt); return txt;
}
// CPUSIS: refaz a conferência de NFC-e da virada em todas as empresas para um mês (e os vizinhos)
async function portalConferirVirada(token: unknown, mes: unknown) {
  const s = await sessao(token);
  if (!['admin', 'cpusis'].includes(perfilDe(s))) throw new Error('Só para a Cem Por Um Sistemas.');
  const m = String(mes || ''); if (!mesOk(m)) throw new Error('Mês inválido.');
  const { data } = await db.from('resumos').select('unidade_id').eq('mes', m);
  let n = 0;
  for (const r of (data || [])) { await verificarVirada(r.unidade_id, m); n++; }
  return { conferidas: n };
}
async function portalApp(token: unknown, nome: unknown) {
  const s = await sessao(token);
  const n = String(nome || 'index.html');
  if (!APP_ARQS.includes(n)) throw new Error('Arquivo inválido.');
  if (n === 'index.html') await logAcesso(s.login, 'portal_app', APP_VERSAO);
  return { versao: APP_VERSAO, texto: await appTexto(n) };
}

const NATIVAS: Record<string, (...a: any[]) => Promise<unknown>> = {
  portalAparencia, portalDados, portalResumo, portalIndicadores, portalIndicadoresLote, portalSair, portalEu, portalTrocarSenha, portalNcmBase,
  portalUsuarios, portalSalvarUsuario, portalExcluirUsuario, portalSessoes, portalDerrubarSessoes, portalAuditoria, portalAdmin,
  ...FIN_FUNCOES, portalFinLoginEmpresa, ...COFRE, portalRoboStatus, portalRoboIgnorar, portalPendConcluir, portalPendReabrir, portalClientesAtivos, portalClienteAtivo, portalDuplicados,
  ...RH, portalSpedContador, portalSpedContadorSalvar, portalPrefs, portalPrefSalvar, portalApp, portalConferirVirada, portalTriSalvar, portalTriLista,
};
const REPASSE = new Set(['portalArquivo', 'portalParte', 'portalCriarContabilidade', 'portalCriarCliente', 'portalSalvarRegime', 'portalServidores', 'portalSalvarServidor', 'portalUnificar', 'portalComando']);

async function portal(req: any) {
  const fn = String(req.fn || ''), args = Array.isArray(req.args) ? req.args : [];
  try {
    if (fn === 'portalLogin') return { ok: true, r: await portalLogin(args[0], args[1]) };
    if (!/^portal[A-Z][A-Za-z]{1,40}$/.test(fn)) return { ok: false, erro: 'Função não permitida.' };
    if (Object.prototype.hasOwnProperty.call(NATIVAS, fn)) return { ok: true, r: await NATIVAS[fn](...args) };
    if (fn === 'portalUnificar') return await unificarComCache(args);
    if (REPASSE.has(fn)) return await repassar(fn, args);
    return { ok: false, erro: 'Função não permitida: ' + fn };
  } catch (e) {
    return { ok: false, erro: String((e as Error)?.message || e) };
  }
}

// ---------------------------------------------------------------- sincronização vinda do receptor
async function idUnidade(contab: string, cliente: string, subpasta: string, pid?: string): Promise<number> {
  const u = await acharUnidade(contab, cliente, subpasta);
  if (u) { if (pid) await db.from('unidades').update({ drive_pid: pid }).eq('id', u.id); return u.id; }
  const { data, error } = await db.from('unidades').insert({ contabilidade: contab, cliente, subpasta: subpasta || '', drive_pid: pid || null }).select('id').single();
  if (error && /duplicate/.test(error.message)) return (await acharUnidade(contab, cliente, subpasta))!.id;
  erroDb(error);
  return data!.id;
}
async function espelhar(tabela: string, chaves: string[], linhas: any[]) {
  if (linhas.length) {
    for (let i = 0; i < linhas.length; i += 500) {
      const { error } = await db.from(tabela).upsert(linhas.slice(i, i + 500), { onConflict: chaves.join(',') });
      erroDb(error);
    }
  }
  return linhas.length;
}
// ---- NFC-e que não chegou na virada do mês (ex.: robô do Avante não conseguiu baixar o mês, envio incompleto)
// Compara a numeração da NFC-e com o mês anterior e o seguinte e grava as faltas em falhasNumeracao (marcadas "virada").
function mesVizinho(mes: string, d: number) { const [a, m] = mes.split('-').map(Number); const x = new Date(Date.UTC(a, m - 1 + d, 1)); return x.toISOString().slice(0, 7); }
function nfceSeries(dados: any) {
  const o: Record<string, number> = {};
  for (const x of (dados?.ultimosNumeros || [])) if (String(x.modelo) === '65') o[String(Number(x.serie) || 0)] = Number(x.numero) || 0;
  return o;
}
function nfceCobertos(dados: any) {   // números da NFC-e explicados no mês: notas, canceladas, inutilizadas e falhas já apontadas
  const t = dados?.totais?.NFCe || {};
  let n = (Number(t.qtd) || 0) + (Number(t.canceladas) || 0);
  for (const i of (dados?.inutilizacoes || [])) if (String(i.modelo) === '65') n += Math.max(0, (Number(i.fim) || 0) - (Number(i.inicio) || 0) + 1);
  for (const f of (dados?.falhasNumeracao || [])) if (String(f.modelo) === '65' && !f.virada) n += Number(f.quantidade) || 0;
  return n;
}
async function verificarVirada(id: number, mes: string) {
  const meses = [mesVizinho(mes, -1), mes, mesVizinho(mes, 1)];
  const { data } = await db.from('resumos').select('mes, dados').eq('unidade_id', id).in('mes', meses);
  const por: Record<string, any> = {}; (data || []).forEach((r: any) => (por[r.mes] = r.dados));
  const atual = por[mes]; if (!atual) return;
  const ant = por[meses[0]], prox = por[meses[2]];
  const novas: any[] = [];
  const sa = nfceSeries(atual), sAnt = nfceSeries(ant), sProx = nfceSeries(prox);
  const umaSerie = (o: Record<string, number>) => Object.keys(o).length === 1;
  if (Object.keys(sa).length) {
    // o mês tem NFC-e: números que faltam entre o último do mês anterior e o primeiro deste
    if (umaSerie(sa) && umaSerie(sAnt) && Object.keys(sa)[0] === Object.keys(sAnt)[0]) {
      const serie = Object.keys(sa)[0], L = sAnt[serie], U = sa[serie], falta = (U - L) - nfceCobertos(atual);
      if (L > 0 && U > L && falta > 0 && falta < 100000) novas.push({ modelo: '65', serie, de: L + 1, ate: L + falta, quantidade: falta, virada: true });
    }
  } else if (Object.keys(sAnt).length || Object.keys(sProx).length) {
    // o mês não tem nenhuma NFC-e, mas o anterior ou o seguinte tem: o mês provavelmente não chegou
    const serie = Object.keys(sProx)[0] || Object.keys(sAnt)[0];
    const de = sAnt[serie] ? sAnt[serie] + 1 : 0;
    let ate = 0;
    if (umaSerie(sProx) && sProx[serie]) ate = sProx[serie] - nfceCobertos(prox);
    if (de && ate >= de) novas.push({ modelo: '65', serie, de, ate, quantidade: ate - de + 1, virada: true });
    else if (de || ate) novas.push({ modelo: '65', serie, de: de || ate, ate: de || ate, quantidade: 1, virada: true, mesInteiro: true });
  }
  const antes = (atual.falhasNumeracao || []).filter((f: any) => f.virada);
  if (JSON.stringify(antes) === JSON.stringify(novas)) return;
  atual.falhasNumeracao = (atual.falhasNumeracao || []).filter((f: any) => !f.virada).concat(novas);
  const agora = new Date().toISOString();
  erroDb((await db.from('resumos').update({ dados: atual, atualizado_em: agora }).eq('unidade_id', id).eq('mes', mes)).error);
  const { data: ir } = await db.from('indicadores').select('dados').eq('unidade_id', id).eq('mes', mes).maybeSingle();
  if (ir?.dados) {
    const ind: any = ir.dados, dif = novas.reduce((a, f) => a + f.quantidade, 0) - antes.reduce((a: number, f: any) => a + (Number(f.quantidade) || 0), 0);
    ind.falhas = Math.max(0, (Number(ind.falhas) || 0) + dif);
    ind.falhasLista = (ind.falhasLista || []).filter((f: any) => !f.virada).concat(novas).slice(0, 10);
    erroDb((await db.from('indicadores').update({ dados: aplicarBaixas(ind, atual, await baixasDe(id, mes)), atualizado_em: agora }).eq('unidade_id', id).eq('mes', mes)).error);
  }
}
async function sync(req: any) {
  if (!SENHA || !iguais(String(req.senha || ''), SENHA)) return { ok: false, erro: 'Senha inválida.' };
  const out: Record<string, number> = {};
  const conta = (k: string, n = 1) => (out[k] = (out[k] || 0) + n);
  for (const it of (Array.isArray(req.itens) ? req.itens : [])) {
    switch (it.t) {
      case 'resumo': {
        if (!mesOk(it.mes) || !it.dados) break;
        const id = await idUnidade(it.contabilidade, it.cliente, it.subpasta || '', it.pid);
        const agora = new Date().toISOString();
        erroDb((await db.from('resumos').upsert({ unidade_id: id, mes: it.mes, dados: it.dados, atualizado_em: agora })).error);
        if (it.ind) erroDb((await db.from('indicadores').upsert({ unidade_id: id, mes: it.mes, dados: aplicarBaixas(it.ind, it.dados, await baixasDe(id, it.mes)), atualizado_em: agora })).error);
        try { await verificarVirada(id, it.mes); await verificarVirada(id, mesVizinho(it.mes, -1)); await verificarVirada(id, mesVizinho(it.mes, 1)); } catch (e) { console.error('virada', e); }
        conta('resumos'); break;
      }
      case 'usuarios': {
        // os logins agora são administrados no portal (banco)
        const { data: cfg } = await db.from('portal_config').select('valor').eq('chave', 'usuarios_no_banco').maybeSingle();
        const linhas = (it.linhas || []).map((u: any) => ({
          login: String(u.login).trim().toLowerCase(), nome: u.nome || '', contabs: u.contabs || [], senha_hash: u.senha_hash || '',
          ativo: u.ativo !== false, empresa_contab: u.empresa_contab || null, empresa_cliente: u.empresa_cliente || null,
          perfil: (u.contabs || []).includes('*') ? 'admin' : u.empresa_cliente ? 'cliente' : 'contador',
        })).filter((u: any) => u.login && u.senha_hash);
        if (cfg?.valor === true) {
          // logins só pelo portal (menu Acessos): a planilha é ignorada, senão um login excluído ou com senha trocada voltaria
          conta('usuarios_ignorados', linhas.length);
        } else {
          await espelhar('usuarios', ['login'], linhas);
          conta('usuarios', linhas.length);
        }
        break;
      }
      case 'regimes': {
        await db.from('regimes').delete().neq('contab_n', '\u0000');
        conta('regimes', await espelhar('regimes', ['contab_n', 'cliente_n'], (it.linhas || []).map((r: any) => ({ contabilidade: r.contabilidade, cliente: r.cliente, regime: r.regime, obs: r.obs || '' }))));
        break;
      }
      case 'envios': {
        conta('envios', await espelhar('envios', ['contab_n', 'cliente_n', 'mes'], (it.linhas || []).filter((e: any) => mesOk(e.mes)).map((e: any) => ({
          contabilidade: e.contabilidade, cliente: e.cliente, mes: e.mes, cnpj: e.cnpj || null, ultimo_contato: e.ultimo_contato || null,
          situacao: e.situacao || '', mensagem: e.mensagem || '', maquina: e.maquina || '', versao: e.versao || '', dados: e.dados || {},
        }))));
        break;
      }
      case 'historico': {
        const linhas = (it.linhas || []).map((h: any) => ({ em: h.em, contabilidade: h.contabilidade, cliente: h.cliente, mes: h.mes, situacao: h.situacao, arquivo: h.arquivo, tamanho_kb: h.tamanho_kb || null, maquina: h.maquina, mensagem: h.mensagem }));
        for (let i = 0; i < linhas.length; i += 500) erroDb((await db.from('historico').insert(linhas.slice(i, i + 500))).error);
        conta('historico', linhas.length); break;
      }
      case 'bpo': { await FIN.espelharBpo(it.linhas || []); conta('bpo', (it.linhas || []).length); break; }
      case 'aparencia': { erroDb((await db.from('aparencia').upsert({ chave: 'portal', valor: JSON.stringify(it.dados || {}) })).error); conta('aparencia'); break; }
      case 'remover_unidade': {
        const u = await acharUnidade(it.contabilidade, it.cliente, it.subpasta || '');
        if (u) await db.from('unidades').delete().eq('id', u.id);
        conta('removidas'); break;
      }
      case 'estado': {
        const rs = await todas<any>(() => db.from('resumos').select('mes, atualizado_em, unidades(contab_n, cliente_n, subpasta_n)'));
        return { ok: true, resumos: rs.map((r) => ({ k: r.unidades.contab_n + '|' + r.unidades.cliente_n + '|' + r.unidades.subpasta_n + '|' + r.mes, em: r.atualizado_em })) };
      }
    }
  }
  return { ok: true, gravados: out };
}

// ---------------------------------------------------------------- entrada
Deno.serve(async (r) => {
  const CORS = corsDe(r.headers.get('origin'));
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' } });
  if (r.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (r.method !== 'POST') return json({ ok: true, servico: 'Farol Contábil', versao: VERSAO });
  const ctx = { ip: (r.headers.get('x-forwarded-for') || r.headers.get('cf-connecting-ip') || '').split(',')[0].trim().slice(0, 60), agente: r.headers.get('user-agent') || '' };
  let req: any;
  const corpo = await r.text();
  if (corpo.length > 2_000_000) return json({ ok: false, erro: 'Pedido grande demais.' }, 413);
  try { req = JSON.parse(corpo); } catch { return json({ ok: false, erro: 'Pedido inválido.' }, 400); }
  try {
    if (req.acao === 'portal') return json(await CTX.run(ctx, () => portal(req)));
    if (req.acao === 'ponto') return json(await CTX.run(ctx, () => PONTO.rodar(req)));
    if (req.acao === 'sync') return json(await sync(req));
    if (req.acao === 'robo') return json(await roboConfig(req));
    if (req.acao === 'whatsapp') return json(await FIN.whatsapp(req));
    return json({ ok: false, erro: 'Ação desconhecida.' }, 400);
  } catch (e) {
    return json({ ok: false, erro: String((e as Error)?.message || e) });
  }
});
