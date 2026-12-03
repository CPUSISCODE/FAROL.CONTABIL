// Farol Contábil — robô do Avante Web (CPUSIS)
// Entra pelo Painel do Parceiro, abre cada cliente pelo CNPJ e baixa:
//   - Fiscal → Gestão de Documentos: ZIP de XML por tipo de documento e mês
//   - Relatórios → Financeiro: Lançamentos Financeiros e Contas a Receber/Pagar (Excel)
// e manda tudo para a pasta do cliente no Drive pelo receptor do Farol.
// SÓ CONSULTA E BAIXA: nunca clica em salvar, excluir, enviar ou no menu "Ações".
//
// Uso:  node robo.js                      -> mês atual (e o anterior até o dia 10)
//       node robo.js --meses 2026-09,2026-10
//       node robo.js --listar             -> abre o navegador, entra no painel e grava empresas.json
//       node robo.js --visivel            -> mostra o navegador (para validar o código de 2 fatores)
//       node robo.js --so-baixar          -> baixa na pasta "saida" e NÃO envia ao Drive (teste)
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { chromium } = require('playwright-core');

const VERSAO = '1.3.3';
const BASE = __dirname;
const SITE = process.env.FAROL_TESTE_SITE || 'https://www.avanteweb.com.br/sistema';   // FAROL_TESTE_SITE só para teste com Avante simulado
const PAINEL = SITE + '/pages/privado/indexParceiroPrincipal';
class Indisponivel extends Error { }   // tela/opção que não existe para a empresa: pula sem contar erro
const URL_GESTAO = SITE + '/pages/privado/fiscal/gestao/gestaoDocumentos';
const URL_LANC = SITE + '/pages/privado/financeiro/relatorios/lancamentosFinanceiros';
const URL_CONTAS = SITE + '/pages/privado/financeiro/relatorios/titulosReceberVencimentos';
const TIPOS_PADRAO = ['NFe', 'NFCe', 'CTe', 'MDFe', 'NFe Entradas'];

const args = process.argv.slice(2);
const opt = (n) => args.includes(n);
const val = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const CFG = JSON.parse(fs.readFileSync(path.join(BASE, 'config.json'), 'utf8'));
const SENHA_AVANTE = process.env.FAROL_AVANTE_SENHA || '';
const mesLocal = (d = new Date()) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');   // mês no fuso do PC (toISOString é UTC: no Acre, após 19h, virava o mês seguinte)
const diaLocal = (d = new Date()) => mesLocal(d) + '-' + String(d.getDate()).padStart(2, '0');
const pasta = (p) => { fs.mkdirSync(p, { recursive: true }); return p; };
const LOGS = pasta(path.join(BASE, 'logs')), TEMP = pasta(path.join(BASE, 'temp'));
const ARQ_LOG = path.join(LOGS, 'robo_' + mesLocal() + '.log');
const ARQ_ESTADO = path.join(BASE, 'estado.json');
function log(m) { const l = new Date().toLocaleString('pt-BR') + '  ' + m; console.log(l); try { fs.appendFileSync(ARQ_LOG, l + '\n'); } catch (e) { } }
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const dmy = (d) => String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + d.getFullYear();
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const nomeSeguro = (s) => String(s).replace(/[\\/:*?"<>|]/g, '-').trim();

function mesesAlvo() {
  const lista = val('--meses');
  if (lista) return lista.split(',').map((s) => s.trim()).filter((s) => /^\d{4}-\d{2}$/.test(s));
  const h = new Date(), atual = mesLocal(h);
  const ant = new Date(h.getFullYear(), h.getMonth() - 1, 1);
  const antS = ant.getFullYear() + '-' + String(ant.getMonth() + 1).padStart(2, '0');
  return h.getDate() <= (CFG.diasMesAnterior || 10) ? [antS, atual] : [atual];
}
function limitesMes(m) { const [a, mm] = m.split('-').map(Number); return [new Date(a, mm - 1, 1), new Date(a, mm, 0)]; }

// ---------------------------------------------------------------- receptor do Farol (Google)
async function receptor(obj) {
  const r = await fetch(CFG.receptorUrl, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ ...obj, senha: CFG.senha }), redirect: 'follow' });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch (e) { throw new Error('receptor respondeu ' + r.status + ': ' + t.slice(0, 120)); }
  if (j.ok === false) throw new Error('receptor: ' + (j.erro || 'erro'));
  return j;
}
// clientes marcados no portal (Central / tela do cliente) para o robô pular. Se o portal não responder, segue com todos.
const FAROL = CFG.farolUrl || 'https://cidvuirvojpsmukfxpll.supabase.co/functions/v1/farol';
const normal = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
async function ignoradosNoPortal() {
  try {
    const r = await fetch(FAROL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acao: 'robo', senha: CFG.senha }) });
    const j = await r.json(); if (!j.ok) throw new Error(j.erro || 'erro');
    return new Set((j.ignorados || []).map((x) => x.contab_n + '|' + x.cliente_n + '|' + (x.subpasta_n || '')));
  } catch (e) { log('(não consegui ler os clientes desconsiderados no portal: ' + e.message + ' - sigo com todos)'); return new Set(); }
}
async function enviar(emp, mes, arquivo, nome, destino, tipo) {
  const buf = fs.readFileSync(arquivo), [a, m] = mes.split('-').map(Number);
  for (let t = 1; ; t++) {
    try {
      const ini = await receptor({ acao: 'iniciar', destino, contabilidade: emp.contabilidade, cliente: emp.cliente, subpasta: emp.subpasta || '', ano: a, mes: m, arquivo: nome, tamanho: buf.length, tipo });
      const r = await fetch(ini.uploadUrl, { method: 'PUT', headers: { 'Content-Type': tipo }, body: buf });
      if (r.status >= 300) throw new Error('Drive respondeu ' + r.status);
      return ini;
    } catch (e) { if (t >= 3) throw e; log('   tentativa ' + t + ' falhou (' + e.message + '); de novo em 30s'); await esperar(30000); }
  }
}
async function avisar(situacao, mensagem, emp, mes) {   // registra no painel do portal (aba de envios), como o agente faz
  try {
    const [a, m] = (mes || mesLocal()).split('-').map(Number);
    await receptor({ acao: 'concluir', contabilidade: emp.contabilidade, cliente: emp.cliente, subpasta: emp.subpasta || '', cnpj: emp.cnpj, ano: a, mes: m,
      arquivo: 'Avante Web (robô)', situacao, maquina: require('os').hostname(), versao: 'robo-avante-' + VERSAO, mensagem: String(mensagem).slice(0, 500) });
  } catch (e) { log('   (não consegui avisar o portal: ' + e.message + ')'); }
}

// ---------------------------------------------------------------- navegador
async function abrir(visivel) {
  return chromium.launchPersistentContext(pasta(path.join(BASE, 'perfil')), {
    ...(process.env.FAROL_NAVEGADOR ? { executablePath: process.env.FAROL_NAVEGADOR } : { channel: 'msedge' }), headless: !visivel, acceptDownloads: true, viewport: { width: 1366, height: 860 }, locale: 'pt-BR', timezoneId: 'America/Rio_Branco',
  });
}
async function ajaxQuieto(page) { try { await page.waitForLoadState('networkidle', { timeout: 20000 }); } catch (e) { } await esperar(600); }
// 1.2.1: preenche o login do Avante. A tela do Avante tem outros campos de senha escondidos (troca de senha, 2 fatores)
// e o campo de e-mail nem sempre é type="email"; por isso procura o formulário que tem a senha VISÍVEL e usa o primeiro
// campo de texto visível dele. Espera a tela montar (até 20 s) antes de desistir.
async function preencherLogin(page) {
  const senha = page.locator('input[type="password"]:visible').first();
  try { await senha.waitFor({ state: 'visible', timeout: 20000 }); } catch (e) { return false; }   // sem tela de login: já está logado
  if (page.url().includes('indexParceiroPrincipal')) return false;
  if (!CFG.usuarioAvante || !SENHA_AVANTE) throw new Error('login do Avante não configurado: rode "Configurar robô" e informe o e-mail e a senha');
  const form = page.locator('form').filter({ has: page.locator('input[type="password"]:visible') }).first();
  const escopo = (await form.count()) ? form : page;
  let email = escopo.locator('input[type="email"]:visible, input[type="text"]:visible, input:not([type]):visible').first();
  if (!(await email.count())) email = page.locator('input[type="email"]:visible, input[id*="mail" i]:visible, input[name*="mail" i]:visible, input[id*="login" i]:visible, input[id*="usuario" i]:visible').first();
  if (!(await email.count())) throw new Error('não achei o campo de e-mail na tela de login do Avante');
  await email.click(); await email.fill(''); await email.pressSequentially(CFG.usuarioAvante, { delay: 25 });
  await senha.click(); await senha.fill(''); await senha.pressSequentially(SENHA_AVANTE, { delay: 25 });
  if ((await email.inputValue()) !== CFG.usuarioAvante || !(await senha.inputValue())) throw new Error('a tela de login do Avante não aceitou o preenchimento');
  const botao = escopo.locator('button:has-text("Entrar"):visible, input[type=submit]:visible, a:has-text("Entrar"):visible').first();
  log('Preenchendo o login do Avante (' + CFG.usuarioAvante + ')...');
  if (await botao.count()) await botao.click(); else await senha.press('Enter');
  await ajaxQuieto(page);
  return true;
}
// entra no painel; se pedir login, preenche; se pedir o código de 2 fatores, só segue com o navegador visível.
// 1.3.0: o Avante às vezes trava ou volta com erro. O robô recarrega e tenta de novo (até 8 vezes, esperando um pouco
// mais a cada vez). Se ao recarregar já cair na lista de clientes, segue direto. Para não bloquear a conta, envia o
// login no máximo 3 vezes; nas outras tentativas só recarrega. Código de 2 fatores não é repetido: avisa e para.
const TENTATIVAS_PAINEL = 8, MAX_LOGINS = 3;
async function noPainel(page) {
  if (!page.url().includes('indexParceiroPrincipal')) return false;
  try { await page.locator('[id="form:listaEmpresas"]').first().waitFor({ state: 'attached', timeout: 15000 }); return true; } catch (e) { return false; }
}
async function pedeDoisFatores(page) {
  const texto = (await page.locator('body').innerText().catch(() => '')).toLowerCase();
  if (!/c[oó]digo de autentica|2 fatores|dois fatores|verifica[cç][aã]o em duas/.test(texto)) return false;
  return (await page.locator('input:visible').count()) > 0 && !(await page.locator('input[type="password"]:visible').count());
}
async function entrarNoPainel(page, visivel) {
  let logins = 0, ultimoErro = '';
  for (let t = 1; t <= TENTATIVAS_PAINEL; t++) {
    try {
      if (t > 1) { const esp = Math.min(10 * t, 60); log('Tentativa ' + t + ' de ' + TENTATIVAS_PAINEL + ' de entrar no Avante (aguardando ' + esp + ' s e recarregando)...'); await esperar(esp * 1000); }
      await page.goto(PAINEL, { waitUntil: 'domcontentloaded', timeout: 60000 }); await ajaxQuieto(page);
      if (await noPainel(page)) { if (t > 1) log('Entrou no Painel do Parceiro.'); return; }
      if (await pedeDoisFatores(page)) {
        if (!visivel) throw Object.assign(new Error('o Avante pediu o código de 2 fatores: rode "Configurar robô" (navegador visível) e digite o código uma vez'), { fatal: true });
        log('Digite o código de 2 fatores no navegador... (até 5 minutos)');
        await page.waitForURL(/indexParceiroPrincipal|privado\/index/, { timeout: 300000 });
        continue;   // recarrega o painel na próxima volta
      }
      if (logins < MAX_LOGINS) {
        const enviou = await preencherLogin(page);
        if (enviou) logins++;
        if (await noPainel(page)) return;
        if (page.url().includes('privado')) {   // às vezes o login cai na tela inicial do sistema: abre o painel
          await page.goto(PAINEL, { waitUntil: 'domcontentloaded', timeout: 60000 }); await ajaxQuieto(page);
          if (await noPainel(page)) return;
        }
        if (await pedeDoisFatores(page)) { t--; continue; }   // trata o 2 fatores na próxima volta sem gastar tentativa
      }
      ultimoErro = 'a página do Avante não abriu o painel (' + page.url() + ')';
    } catch (e) {
      if (e.fatal || /login do Avante não configurado/.test(e.message)) throw e;
      ultimoErro = e.message; log('   (Avante não respondeu direito: ' + e.message.split('\n')[0] + ')');
    }
  }
  throw new Error('não consegui entrar no Painel do Parceiro depois de ' + TENTATIVAS_PAINEL + ' tentativas (' + ultimoErro + ')' + (logins >= MAX_LOGINS ? ' - confira o e-mail e a senha do Avante no "Configurar robô"' : ''));
}
async function listarEmpresas(page) {
  return page.$$eval('[id="form:listaEmpresas"] tbody tr', (trs) => trs.map((tr) => ({
    nome: tr.children[0] ? tr.children[0].innerText.trim() : '', cnpj: tr.children[1] ? tr.children[1].innerText.trim() : '', plano: tr.children[2] ? tr.children[2].innerText.trim() : '',
  })).filter((e) => /^\d{11,14}$/.test(e.cnpj)));
}
// abre o ambiente do cliente pela seta "Logar" da linha com o CNPJ exato (nunca toca em "Ações")
async function entrarNoCliente(page, cnpj, visivel) {
  await entrarNoPainel(page, visivel);
  const filtro = page.locator('[id="form:listaEmpresas:cpfcnpj:filter"]');
  if (await filtro.count()) { await filtro.fill(cnpj); await filtro.press('Enter'); await ajaxQuieto(page); }
  const linha = page.locator('[id="form:listaEmpresas"] tbody tr').filter({ has: page.locator('td:nth-child(2)', { hasText: new RegExp('^\\s*' + cnpj + '\\s*$') }) });
  const n = await linha.count();
  if (n !== 1) throw new Error(n ? 'mais de uma empresa com o CNPJ ' + cnpj : 'CNPJ ' + cnpj + ' não está no Painel do Parceiro');
  await Promise.all([page.waitForURL(/privado\/index(?!Parceiro)/, { timeout: 60000 }), linha.locator('td:nth-child(4) a').first().click()]);
  await ajaxQuieto(page);
}
// campos que ficam dentro de um painel recolhido ("Filtros"): abre o painel antes de mexer
async function mostrar(page, id) {
  const c = page.locator('[id="' + id + '"]');
  if (!(await c.count())) throw new Indisponivel('a tela não tem o campo ' + id + ' para esta empresa');
  if (await c.isVisible()) return c;
  await page.evaluate((i) => {
    let a = document.getElementById(i);
    while (a) {
      if (a.classList && a.classList.contains('ui-accordion-content') && getComputedStyle(a).display === 'none') { const h = a.previousElementSibling; if (h) h.click(); }
      a = a.parentElement;
    }
  }, id);
  try { await c.waitFor({ state: 'visible', timeout: 8000 }); } catch (e) { throw new Indisponivel('o campo ' + id + ' está escondido nesta tela (tela indisponível para esta empresa?)'); }
  await esperar(300); return c;
}
async function preencherData(page, id, d) {
  const c = await mostrar(page, id);
  await c.click({ clickCount: 3 }); await c.press('Control+A'); await c.press('Backspace');
  await c.pressSequentially(dmy(d), { delay: 35 }); await c.press('Tab'); await esperar(300);
  const v = await c.inputValue();
  if (v !== dmy(d)) throw new Error('não consegui preencher a data ' + id + ' (ficou "' + v + '")');
}
async function escolher(page, idBase, texto) {   // SelectOneMenu do PrimeFaces
  const lbl = await mostrar(page, idBase + '_label');
  const item = page.locator('[id="' + idBase + '_items"] li').filter({ hasText: new RegExp('^\\s*' + texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$') });
  await lbl.click();
  try { await page.locator('[id="' + idBase + '_items"] li').first().waitFor({ state: 'visible', timeout: 10000 }); } catch (e) { }
  if (!(await item.count())) { await page.keyboard.press('Escape'); throw new Indisponivel('opção "' + texto + '" não existe para esta empresa'); }
  if (/ui-state-disabled/.test((await item.first().getAttribute('class')) || '')) { await page.keyboard.press('Escape'); throw new Indisponivel('"' + texto + '" não está habilitado para esta empresa'); }
  await item.first().click(); await ajaxQuieto(page);
}
// clica e espera o download; se em vez do arquivo aparecer uma mensagem (ex.: nenhum documento), devolve a mensagem
async function baixar(page, botao, destino, limiteMs) {
  limiteMs = limiteMs || 180000;
  const msg = page.locator('.ui-growl-message, .ui-messages-info, .ui-messages-warn, .ui-messages-error').filter({ visible: true });
  const dl = page.waitForEvent('download', { timeout: limiteMs }).then((d) => ({ d })).catch(() => ({}));
  await botao.click();
  const aviso = (async () => { for (let i = 0; i < limiteMs / 500; i++) { await esperar(500); if (await msg.count()) return { m: (await msg.first().innerText()).trim() }; } return {}; })();
  const r = await Promise.race([dl, aviso]);
  if (r.d) { await r.d.saveAs(destino); return { ok: true }; }
  const r2 = r.m ? r : await dl;
  if (r2.d) { await r2.d.saveAs(destino); return { ok: true }; }
  return r2.m ? { ok: false, mensagem: r2.m } : { ok: false, mensagem: 'ERRO: o Avante não gerou o arquivo nem deu aviso', semAviso: true };
}

// baixa um tipo de documento num período e manda ao Drive. Devolve { enviado } ou { falhou, mensagem/erro }.
// "Nenhum documento" e afins não é falha. Falha = o Avante não gerou o arquivo, deu erro ou passou do tempo.
async function baixarPeriodo(page, emp, mes, tipo, ini, fim, nome, estado, saida, limiteMs) {
  const arq = path.join(TEMP, nome), rot = '   ' + nome.replace(/^.* - Avante /, '').replace(/\.zip$/, '');
  try {
    await page.goto(URL_GESTAO, { waitUntil: 'domcontentloaded' }); await ajaxQuieto(page);
    await preencherData(page, 'form:dataEmissaoInicial_input', ini); await preencherData(page, 'form:dataEmissaoFinal_input', fim);
    await escolher(page, 'form:tipoDocumento', tipo); await escolher(page, 'form:selectFormatoArquivo', 'XML');
    const r = await baixar(page, page.getByRole('button', { name: /Baixar Documento/i }), arq, limiteMs);
    if (!r.ok) {
      if (r.semAviso || /limite|excede|muito|tempo|timeout|erro|falha/i.test(r.mensagem || '')) return { falhou: true, mensagem: r.mensagem };
      log(rot + ': ' + r.mensagem); return {};
    }
    const buf = fs.readFileSync(arq), h = sha(buf), chave = emp.cnpj + '|' + tipo + '|' + mes + (/ parte \d/.test(nome) ? '|' + nome.match(/parte (\d)/)[1] : '');
    if (buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) return { falhou: true, erro: 'o arquivo baixado não é um ZIP' };
    if (opt('--so-baixar')) { fs.copyFileSync(arq, path.join(saida, nome)); log(rot + ': baixado (' + Math.round(buf.length / 1024) + ' KB) em saida\\'); return {}; }
    if (estado[chave] === h) { log(rot + ': sem alteração'); return {}; }
    await enviar(emp, mes, arq, nome, 'xml', 'application/zip');
    estado[chave] = h; fs.writeFileSync(ARQ_ESTADO, JSON.stringify(estado, null, 1));
    log(rot + ': enviado ao Drive (' + Math.round(buf.length / 1024) + ' KB)');
    return { enviado: true };
  } finally { try { fs.unlinkSync(arq); } catch (e) { } }
}

// ---------------------------------------------------------------- um cliente
async function processarCliente(page, emp, meses, estado, visivel) {
  log('== ' + emp.cliente + (emp.subpasta ? ' / ' + emp.subpasta : '') + ' (' + emp.cnpj + ')');
  await entrarNoCliente(page, emp.cnpj, visivel);
  const tipos = emp.tipos || CFG.tipos || TIPOS_PADRAO, saida = pasta(path.join(BASE, 'saida', nomeSeguro(emp.cliente)));
  let erros = 0, enviados = 0;
  for (const mes of meses) {
    const [ini, fim] = limitesMes(mes), mmyyyy = mes.slice(5) + '.' + mes.slice(0, 4);
    // 1) XML de cada tipo de documento.
    // 1.3.3: mês grande (ex.: 1.000+ cupons) pode passar do tempo do Avante; aí baixa em partes (1-10, 11-20, 21-fim).
    for (const tipo of tipos) {
      const base = nomeSeguro(emp.cliente) + ' - Avante ' + tipo + ' ' + mmyyyy;
      let r;
      try { r = await baixarPeriodo(page, emp, mes, tipo, ini, fim, base + '.zip', estado, saida, 360000); }
      catch (e) { if (e instanceof Indisponivel) { log('   ' + tipo + ' ' + mmyyyy + ': pulado (' + e.message + ')'); continue; } r = { falhou: true, erro: e.message }; }
      if (r.falhou) {
        log('   ' + tipo + ' ' + mmyyyy + ': o mês inteiro não veio (' + (r.erro || r.mensagem) + '); tentando em partes');
        const partes = [[1, 10], [11, 20], [21, fim.getDate()]];
        for (let i = 0; i < partes.length; i++) {
          const pi = new Date(ini.getFullYear(), ini.getMonth(), partes[i][0]), pf = new Date(ini.getFullYear(), ini.getMonth(), partes[i][1]);
          let rp;
          try { rp = await baixarPeriodo(page, emp, mes, tipo, pi, pf, base + ' parte ' + (i + 1) + '.zip', estado, saida, 600000); }
          catch (e) { rp = { falhou: true, erro: e.message }; }
          if (rp.falhou) { erros++; log('   ERRO ' + tipo + ' ' + mmyyyy + ' parte ' + (i + 1) + ': ' + (rp.erro || rp.mensagem)); }
          else if (rp.enviado) enviados++;
        }
      } else if (r.enviado) enviados++;
    }
    // 2) financeiro do mês: lançamentos financeiros (movimento no mês)
    if (CFG.financeiro !== false) {
      try {
        await page.goto(URL_LANC, { waitUntil: 'domcontentloaded' }); await ajaxQuieto(page);
        await preencherData(page, 'form:tabView:dataMovimentoInicial_input', ini); await preencherData(page, 'form:tabView:dataMovimentoFinal_input', fim);
        await page.getByRole('button', { name: /^Consultar$/ }).click(); await ajaxQuieto(page);
        const nome = 'financeiro_lancamentos_' + mes + '.xlsx', arq = path.join(TEMP, nome);
        const r = await baixar(page, page.locator('[id="form:gerarXls"]'), arq);
        if (r.ok) {
          if (opt('--so-baixar')) fs.copyFileSync(arq, path.join(saida, nome)); else await enviar(emp, mes, arq, nome, 'portal', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
          log('   financeiro ' + mmyyyy + ': lançamentos ' + (opt('--so-baixar') ? 'baixados' : 'enviados')); try { fs.unlinkSync(arq); } catch (e) { }
        } else { if (r.semAviso) erros++; log('   financeiro ' + mmyyyy + ': ' + r.mensagem); }
      } catch (e) { if (e instanceof Indisponivel) log('   financeiro ' + mmyyyy + ': pulado (' + e.message + ')'); else { erros++; log('   ERRO financeiro ' + mmyyyy + ': ' + e.message); } }
    }
  }
  // 3) contas a receber e a pagar (posição de hoje: 1 ano para trás e 1 para frente)
  if (CFG.financeiro !== false) {
    const hoje = new Date(), de = new Date(hoje.getFullYear() - 1, hoje.getMonth(), 1), ate = new Date(hoje.getFullYear() + 1, hoje.getMonth() + 1, 0);
    for (const [rotulo, chave] of [['Contas a Receber', 'receber'], ['Contas a Pagar', 'pagar']]) {
      try {
        await page.goto(URL_CONTAS, { waitUntil: 'domcontentloaded' }); await ajaxQuieto(page);
        await preencherData(page, 'form:tabView:dataInicial_input', de); await preencherData(page, 'form:tabView:dataPagamentoFinal_input', ate);
        await escolher(page, 'form:tabView:tipo', rotulo);
        await page.getByRole('button', { name: /^Consultar$/ }).click(); await ajaxQuieto(page);
        const mesHoje = mesLocal(hoje), nome = 'financeiro_contas_' + chave + '_' + diaLocal(hoje) + '.xlsx', arq = path.join(TEMP, nome);
        const r = await baixar(page, page.locator('[id="form:datatable:gerarXls"]'), arq);
        if (r.ok) {
          if (opt('--so-baixar')) fs.copyFileSync(arq, path.join(saida, nome)); else await enviar(emp, mesHoje, arq, nome, 'portal', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
          log('   ' + rotulo.toLowerCase() + ': ' + (opt('--so-baixar') ? 'baixado' : 'enviado')); try { fs.unlinkSync(arq); } catch (e) { }
        } else { if (r.semAviso) erros++; log('   ' + rotulo.toLowerCase() + ': ' + r.mensagem); }
      } catch (e) { if (e instanceof Indisponivel) log('   ' + rotulo.toLowerCase() + ': pulado (' + e.message + ')'); else { erros++; log('   ERRO ' + rotulo.toLowerCase() + ': ' + e.message); } }
    }
  }
  return { erros, enviados };
}

// ---------------------------------------------------------------- principal
(async () => {
  const visivel = opt('--visivel') || opt('--listar');
  const trava = path.join(BASE, 'em_execucao.lock');
  try { if (fs.existsSync(trava) && Date.now() - fs.statSync(trava).mtimeMs < 6 * 3600e3) { log('Já existe uma execução em andamento. Saindo.'); process.exit(0); } } catch (e) { }
  fs.writeFileSync(trava, String(process.pid));
  let ctx, codigo = 0;
  try {
    log('===== robô Avante ' + VERSAO + ' - início =====');
    ctx = await abrir(visivel);
    const page = ctx.pages()[0] || await ctx.newPage();
    page.setDefaultTimeout(45000);
    if (opt('--listar')) {
      await entrarNoPainel(page, true);
      const lista = await listarEmpresas(page);
      fs.writeFileSync(path.join(BASE, 'empresas.json'), JSON.stringify(lista, null, 1));
      log(lista.length + ' empresas no Painel do Parceiro gravadas em empresas.json');
    } else {
      const meses = mesesAlvo(), estado = fs.existsSync(ARQ_ESTADO) ? JSON.parse(fs.readFileSync(ARQ_ESTADO, 'utf8')) : {};
      log('Meses: ' + meses.join(', '));
      const ign = await ignoradosNoPortal();
      for (const emp of (CFG.empresas || []).filter((e) => e.ativo !== false)) {
        if (ign.has(normal(emp.contabilidade) + '|' + normal(emp.cliente) + '|' + normal(emp.subpasta))) { log('== ' + emp.cliente + ' - desconsiderado no portal, pulando'); continue; }
        try {
          const r = await processarCliente(page, emp, meses, estado, visivel);
          if (r.erros) codigo = 1;
          if (!opt('--so-baixar')) await avisar(r.erros ? 'ERRO' : 'ENVIADO', r.erros ? r.erros + ' erro(s) no robô do Avante - veja o log em ' + LOGS : 'Avante: ' + r.enviados + ' arquivo(s) novo(s)', emp, meses[meses.length - 1]);
        } catch (e) {
          codigo = 1; log('   ERRO no cliente: ' + e.message);
          if (!opt('--so-baixar')) await avisar('ERRO', 'robô do Avante: ' + e.message, emp, meses[meses.length - 1]);
          if (/2 fatores|login do Avante/.test(e.message)) break;   // sem login não adianta seguir
        }
      }
    }
  } catch (e) { codigo = 1; log('ERRO: ' + e.message); }
  finally { try { if (ctx) await ctx.close(); } catch (e) { } try { fs.unlinkSync(trava); } catch (e) { } log('===== fim ====='); }
  process.exit(codigo);
})();
