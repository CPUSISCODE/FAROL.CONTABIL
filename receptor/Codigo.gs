/**
 * LC XML -> GOOGLE DRIVE  |  RECEPTOR (Google Apps Script)
 * CPUSIS - versão 1.8  (receptor + PORTAL FAROL CONTÁBIL + atualização automática pelo GitHub)
 *
 * Código oficial: https://github.com/CPUSISCODE/farol.contabil
 * No Apps Script fica só o CARREGADOR (receptor/Carregador.gs), que baixa este arquivo do GitHub e o executa.
 * As senhas NÃO ficam no código: ficam em Configurações do projeto > Propriedades do script (SENHA e SENHA_BACKUP).
 *
 * Recebe os ZIPs mensais enviados pelos agentes instalados nos servidores
 * dos clientes e grava no Google Drive em:
 *     PASTA RAIZ / CONTABILIDADE / CLIENTE / ANO / MÊS / Cliente_AAAA-MM.zip
 * O ZIP do mês é SEMPRE O MESMO ARQUIVO: a cada envio ele é substituído.
 * Também mantém a planilha "LC XML - Painel de envios" com a situação de cada cliente,
 * e serve o PORTAL DOS CONTADORES (o mesmo endereço /exec aberto no navegador).
 * Precisa do arquivo HTML "Portal" no mesmo projeto.
 *
 * >>> AJUSTE SÓ O BLOCO "CONFIG" ABAIXO <<<
 */
var CONFIG = {
  // Senha combinada com os agentes (a mesma que vai no arquivo conexao.txt). Troque!
  SENHA: 'TROQUE-ESTA-SENHA',

  // ID da pasta do Drive onde ficam as pastas das contabilidades.
  // (abra a pasta no navegador: o ID é o final do endereço, depois de /folders/)
  // Deixe '' para o receptor criar a pasta "XML CONTABILIDADES" no seu Meu Drive.
  PASTA_RAIZ_ID: '1VXlk5Ungt-qFSFNbqCiwPrZtk1ksbK2V',   // ARQUIVOS FISCAIS CONTABEIS

  // Nome da pasta do ano e do mês. Use {AAAA}=2026  {MM}=11  {NOME}=NOVEMBRO
  // Padrão do escritório: CLIENTE / XML 2026 / 11.2026
  FORMATO_ANO: 'XML {AAAA}',
  FORMATO_MES: '{MM}.{AAAA}',

  // BACKUPS DOS BANCOS DOS CLIENTES (só a CPUSIS vê).
  // Senha que protege os arquivos de backup. GUARDE EM LUGAR SEGURO: sem ela não dá para abrir nenhum backup.
  // Se trocar, os backups antigos continuam abrindo só com a senha antiga.
  SENHA_BACKUP: 'TROQUE-ESTA-SENHA-DE-BACKUP',
  // Pasta dos backups. '' = cria "_BACKUPS_CPUSIS" no seu Meu Drive (fora das pastas das contabilidades).
  PASTA_BACKUP_ID: '',
  // Quantos guardar de cada cliente: últimos N dias, N semanas e N meses (o resto é apagado sozinho)
  GUARDAR_DIAS: 10, GUARDAR_SEMANAS: 0, GUARDAR_MESES: 0   // no máximo 10 dias (um backup por dia; mais velhos que 10 dias são apagados)
};

var VERSAO = '1.36';
var PASTA_PORTAL = '_PORTAL_DADOS';   // resumos fiscais (JSON) e versão do agente
var MESES = ['JANEIRO','FEVEREIRO','MARCO','ABRIL','MAIO','JUNHO','JULHO','AGOSTO','SETEMBRO','OUTUBRO','NOVEMBRO','DEZEMBRO'];
var MESES_TXT = ['JANEIRO','FEVEREIRO','MARÇO','ABRIL','MAIO','JUNHO','JULHO','AGOSTO','SETEMBRO','OUTUBRO','NOVEMBRO','DEZEMBRO'];

/* ---------- Entradas do App da Web ---------- */

// Abrir o endereço no navegador = Portal dos Contadores
// Se existir o arquivo _PORTAL_DADOS/portal/Portal.html no Drive, ele é usado (atualiza o portal sem mexer aqui).
// Cores, nomes e logo vêm da aba "Aparência" da planilha do painel.
// 1.34: o endereço /exec não entrega mais o portal (o código só sai do servidor depois do login).
// Quem abrir este endereço é levado para a página de entrada oficial.
var PORTAL_OFICIAL = 'https://cpusiscode.github.io/FAROL.CONTABIL/';
function doGet() {
  marcarPublicada_();
  var ap = aparencia_();
  return HtmlService.createHtmlOutput('<p style="font:16px system-ui;padding:24px">O ' + (ap.nome || 'Farol Contábil').replace(/[<>&]/g, '') +
      ' agora fica em <a href="' + PORTAL_OFICIAL + '" target="_top">' + PORTAL_OFICIAL + '</a>.</p>')
    .setTitle(ap.nome || 'Portal Contábil')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/* ---------- Aparência do portal (aba "Aparência" da planilha) ---------- */
// Portal.html do Drive, guardado em cache (só relê quando o arquivo muda)
function portalHtml_() {
  var props = PropertiesService.getScriptProperties(), cache = CacheService.getScriptCache();
  var id = props.getProperty('PORTAL_HTML_ID'), f = null;
  if (id) { try { f = DriveApp.getFileById(id); if (f.isTrashed()) f = null; } catch (e) { f = null; } }
  if (!f) {
    var pp = existente_(existente_(pastaRaiz_(), PASTA_PORTAL), 'portal');
    if (!pp) return null;
    var it = pp.getFilesByName('Portal.html');
    while (it.hasNext()) { var x = it.next(); if (!x.isTrashed()) { f = x; break; } }
    if (!f) return null;
    props.setProperty('PORTAL_HTML_ID', f.getId());
  }
  var chave = 'html_' + f.getId() + '_' + f.getLastUpdated().getTime();
  var html = getGrande_(cache, chave);
  if (html) return html;
  html = f.getBlob().getDataAsString('UTF-8');
  putGrande_(cache, chave, html, 21600);
  return html;
}
// CacheService aceita até 100 KB por item: divide em pedaços
function putGrande_(cache, chave, txt, seg) {
  try {
    var n = Math.ceil(txt.length / 90000), o = {};
    for (var i = 0; i < n; i++) o[chave + '_' + i] = txt.slice(i * 90000, (i + 1) * 90000);
    o[chave] = String(n);
    cache.putAll(o, seg);
  } catch (e) { }
}
function getGrande_(cache, chave) {
  var n = Number(cache.get(chave) || 0); if (!n) return null;
  var ks = []; for (var i = 0; i < n; i++) ks.push(chave + '_' + i);
  var g = cache.getAll(ks), s = '';
  for (var j = 0; j < n; j++) { if (g[ks[j]] == null) return null; s += g[ks[j]]; }
  return s;
}

var APARENCIA_PADRAO = [
  ['Nome do portal', 'Farol Contábil', 'Aparece no topo, na tela de login e na aba do navegador'],
  ['Subtítulo', 'XML e resumos fiscais dos clientes · CPUSIS', 'Linha menor abaixo do nome'],
  ['Sigla', 'CP', 'Até 3 letras no quadradinho (usado quando não houver logo)'],
  ['Logo', '', 'Link da imagem OU link/ID de uma imagem no Google Drive (PNG/JPG até 300 KB). Em branco = usa a sigla'],
  ['Cor principal', '#0f6b55', 'Botões, abas e destaques. Formato #RRGGBB'],
  ['Cor principal (modo escuro)', '#4cc29c', 'A mesma cor, mais clara, para quem usa o celular/computador no modo escuro'],
  ['Cor de fundo', '#f3f5f4', 'Fundo das telas no modo claro'],
  ['Mensagem na tela de login', 'Acesso exclusivo para os escritórios de contabilidade parceiros.', 'Texto curto abaixo do botão Entrar (em branco = nenhum)'],
  ['Contato de suporte', 'CPUSIS - Cem Por Um Sistemas', 'Aparece no rodapé (telefone, WhatsApp, e-mail...)']
];
function abaAparencia_(ss) {
  var a = ss.getSheetByName('Aparência');
  if (a) return a;
  a = ss.insertSheet('Aparência');
  a.getRange(1, 1, 1, 3).setValues([['Item', 'Valor (pode mudar)', 'Explicação']]).setFontWeight('bold').setBackground('#0f6b55').setFontColor('#ffffff');
  a.getRange(2, 1, APARENCIA_PADRAO.length, 3).setValues(APARENCIA_PADRAO);
  a.setFrozenRows(1); a.setColumnWidth(1, 200); a.setColumnWidth(2, 340); a.setColumnWidth(3, 520);
  return a;
}
function aparencia_() {
  var cache = CacheService.getScriptCache();
  var c = cache.get('aparencia'); if (c) return JSON.parse(c);
  var v = {}; APARENCIA_PADRAO.forEach(function (l) { v[l[0]] = l[1]; });
  try { abaAparencia_(planilha_()).getDataRange().getValues().slice(1).forEach(function (l) { if (l[0]) v[String(l[0]).trim()] = String(l[1] == null ? '' : l[1]).trim(); }); } catch (e) { }
  var cor = function (x, padrao) { return /^#[0-9a-f]{6}$/i.test(x) ? x : padrao; };
  var ap = {
    nome: v['Nome do portal'] || 'Portal Contábil', subtitulo: v['Subtítulo'], sigla: String(v['Sigla'] || '').slice(0, 3),
    cor: cor(v['Cor principal'], '#0f6b55'), corEscura: cor(v['Cor principal (modo escuro)'], '#4cc29c'), fundo: cor(v['Cor de fundo'], '#f3f5f4'),
    login: v['Mensagem na tela de login'], suporte: v['Contato de suporte'], logo: logo_(v['Logo'])
  };
  try { cache.put('aparencia', JSON.stringify(ap), 120); } catch (e) { }
  return ap;
}
function logo_(x) {
  if (!x) return '';
  var id = (String(x).match(/[-\w]{25,}/) || [])[0];
  if (id && !/^https?:\/\/(?!drive\.google|docs\.google)/i.test(x)) {
    try { var b = DriveApp.getFileById(id).getBlob(); if (b.getBytes().length <= 300 * 1024) return 'data:' + b.getContentType() + ';base64,' + Utilities.base64Encode(b.getBytes()); } catch (e) { }
    return '';
  }
  return /^https:\/\//i.test(x) ? x : '';
}

function doPost(e) {
  marcarPublicada_();
  var r;
  try {
    var req = JSON.parse(e.postData.contents);
    if (req.acao === 'portal') {
      r = portalApi_(req);
    } else if (req.acao === 'whatsapp') {
      r = whatsapp_(req);
    } else if (req.senha !== segredo_('SENHA')) {
      r = { ok: false, erro: 'Senha inválida. Confira o arquivo conexao.txt do agente.' };
    } else if (req.acao === 'portalInterno') {
      r = portalInterno_(req);
    } else if (req.acao === 'finArquivo') {
      r = finArquivo_(req);
    } else if (!redirecionarUnificado_(req)) {   // cliente unificado: envio sem subpasta vai para a que ficou (sempre segue)
      r = { ok: false };
    } else if (req.acao === 'ping') {
      r = { ok: true, versao: VERSAO, raiz: pastaRaiz_().getName() };
    } else if (req.acao === 'iniciar') {
      r = iniciarEnvio_(req);
    } else if (req.acao === 'concluir') {
      r = registrar_(req);
    } else if (req.acao === 'agente') {
      r = versaoAgente_(req);
    } else if (req.acao === 'robo') {
      r = versaoRobo_(req);
    } else if (req.acao === 'manuais') {
      r = listarMeses_(req);
    } else if (req.acao === 'baixarParte') {
      r = baixarParte_(req);
    } else if (req.acao === 'servidor') {
      r = servidor_(req);
    } else if (req.acao === 'lcEstrutura') {
      r = lcEstrutura_(req);
    } else if (req.acao === 'horario') {
      r = horario_(req);
    } else if (req.acao === 'backupConcluir') {
      r = backupConcluir_(req);
    } else if (req.acao === 'monitor') {
      r = monitor_(req);
    } else if (req.acao === 'comandoResultado') {
      r = comandoResultado_(req);
    } else if (req.acao === 'evento') {
      r = eventos_(req);
    } else if (req.acao === 'lgpdQuarentena') {
      r = lgpdQuarentena_(req);
    } else if (req.acao === 'juntarClientes') {
      r = juntarClientes_(req);
    } else if (req.acao === 'estrutura') {
      r = { ok: true, contabilidades: estrutura_() };
    } else {
      r = { ok: false, erro: 'Ação desconhecida: ' + req.acao };
    }
  } catch (err) {
    r = { ok: false, erro: String(err && err.message ? err.message : err) };
  }
  return ContentService.createTextOutput(JSON.stringify(r)).setMimeType(ContentService.MimeType.JSON);
}

// A versão que está realmente publicada no endereço /exec (o gatilho roda o código do editor, que pode ser mais novo)
function marcarPublicada_() {
  try { var p = PropertiesService.getScriptProperties(); if (p.getProperty('VERSAO_PUBLICADA') !== VERSAO) p.setProperty('VERSAO_PUBLICADA', VERSAO); } catch (e) { }
}

// Versões como "1.5" viram data na planilha em português (01/05): grava como texto e conserta ao ler
function txt_(v) { return v == null || v === '' ? '' : "'" + String(v); }
function verTxt_(v) { if (v instanceof Date) return v.getDate() + '.' + (v.getMonth() + 1); return String(v == null ? '' : v); }

/* Senhas: ficam nas Propriedades do script (não vão para o GitHub). O CONFIG só serve na primeira instalação. */
function segredo_(nome) {
  var v = PropertiesService.getScriptProperties().getProperty(nome);
  if (v) return v;
  var c = String(CONFIG[nome] || '');
  return /^TROQUE/.test(c) ? '' : c;
}

/* ---------- Portal pelo GitHub (Farol Contábil): as telas chamam as mesmas funções via POST ---------- */
var PORTAL_API = ['portalAparencia', 'portalLogin', 'portalSair', 'portalDados', 'portalResumo', 'portalArquivo', 'portalParte',
  'portalIndicadores', 'portalIndicadoresLote', 'portalAdmin', 'portalSalvarUsuario', 'portalExcluirUsuario', 'portalCriarContabilidade',
  'portalCriarCliente', 'portalSalvarRegime', 'portalServidores', 'portalSalvarServidor', 'portalUnificar', 'portalFinCarteira', 'portalFinSalvarBpo', 'portalFinLoginEmpresa', 'portalFinCliente', 'portalFinImportar',
  'portalFinCategorizar', 'portalFinSolicitar', 'portalFinJustificar', 'portalFinAnexo', 'portalFinRemoverRegra', 'portalFinPlano', 'portalComando',
  'portalFinComprovante', 'portalFinComprovantes', 'portalFinCorrigirComprovante'];
function portalApi_(req) {
  var fn = String(req.fn || '');
  if (PORTAL_API.indexOf(fn) < 0) return { ok: false, erro: 'Função não permitida: ' + fn };
  // financeiro: os dados estão no banco desde a virada; pelo caminho antigo só o que o banco repassa
  if (/^portalFin/.test(fn) && !INTERNO_ && !/^portalFin(SalvarBpo|LoginEmpresa|Plano)$/.test(fn)) return { ok: false, erro: 'O financeiro funciona pelo endereço normal do portal (sem ?banco=0).' };
  var mapa = { portalAparencia: portalAparencia, portalLogin: portalLogin, portalSair: portalSair, portalDados: portalDados, portalResumo: portalResumo,
    portalArquivo: portalArquivo, portalParte: portalParte, portalIndicadores: portalIndicadores, portalIndicadoresLote: portalIndicadoresLote,
    portalAdmin: portalAdmin, portalSalvarUsuario: portalSalvarUsuario, portalExcluirUsuario: portalExcluirUsuario,
    portalCriarContabilidade: portalCriarContabilidade, portalCriarCliente: portalCriarCliente, portalSalvarRegime: portalSalvarRegime,
    portalServidores: portalServidores, portalSalvarServidor: portalSalvarServidor, portalUnificar: portalUnificar,
    portalFinCarteira: portalFinCarteira, portalFinSalvarBpo: portalFinSalvarBpo, portalFinLoginEmpresa: portalFinLoginEmpresa, portalFinCliente: portalFinCliente,
    portalFinImportar: portalFinImportar, portalFinCategorizar: portalFinCategorizar, portalFinSolicitar: portalFinSolicitar, portalFinJustificar: portalFinJustificar,
    portalFinAnexo: portalFinAnexo, portalFinRemoverRegra: portalFinRemoverRegra, portalFinPlano: portalFinPlano, portalComando: portalComando,
    portalFinComprovante: portalFinComprovante, portalFinComprovantes: portalFinComprovantes, portalFinCorrigirComprovante: portalFinCorrigirComprovante };
  var f = mapa[fn]; if (typeof f !== 'function') return { ok: false, erro: 'Função não encontrada: ' + fn };
  try { return { ok: true, r: f.apply(null, Array.isArray(req.args) ? req.args : []) }; }
  catch (e) { return { ok: false, erro: String(e && e.message ? e.message : e) }; }
}
function portalAparencia() { return aparencia_(); }

/* ---------- Envio do arquivo ---------- */

// Prepara a pasta e devolve um endereço de upload direto ao Google Drive
// (upload "resumable": o agente manda o ZIP direto pro Drive, sem limite de tamanho do script).
function iniciarEnvio_(req) {
  obrigatorios_(req, ['contabilidade', 'cliente', 'ano', 'mes', 'arquivo', 'tamanho']);
  var pasta, existente = null;
  var tipo = req.tipo || 'application/zip';
  var lock = LockService.getScriptLock();
  lock.waitLock(60000);
  try {
    if (req.destino === 'backup') {   // backup do banco: _BACKUPS_CPUSIS / CONTABILIDADE / CLIENTE / arquivo.lcbk
      pasta = filha_(filha_(pastaBackup_(), req.contabilidade), req.cliente);
    } else if (req.destino === 'portal') {   // resumo fiscal do mês: _PORTAL_DADOS / CONTABILIDADE / CLIENTE [/ SUBPASTA] / AAAA-MM.json
      pasta = filha_(filha_(filha_(pastaRaiz_(), PASTA_PORTAL), req.contabilidade), req.cliente);
      if (req.subpasta) pasta = filha_(pasta, req.subpasta);
    } else {
      pasta = pastaDoMes_(req.contabilidade, req.cliente, Number(req.ano), Number(req.mes), req.subpasta);
    }
    var it = pasta.getFilesByName(req.arquivo);
    while (it.hasNext()) { var f = it.next(); if (!f.isTrashed()) { existente = f; break; } }
  } finally { lock.releaseLock(); }

  var url, metodo, corpo;
  if (existente) {          // substitui o conteúdo mantendo o mesmo arquivo (mesmo link)
    url = 'https://www.googleapis.com/upload/drive/v3/files/' + existente.getId() + '?uploadType=resumable&supportsAllDrives=true';
    metodo = 'patch';
    corpo = '{}';
  } else {                  // cria o arquivo novo na pasta do mês
    url = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true';
    metodo = 'post';
    corpo = JSON.stringify({ name: req.arquivo, parents: [pasta.getId()], mimeType: tipo });
  }
  var resp = UrlFetchApp.fetch(url, {
    method: metodo,
    contentType: 'application/json; charset=UTF-8',
    payload: corpo,
    headers: {
      Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
      'X-Upload-Content-Type': tipo,
      'X-Upload-Content-Length': String(req.tamanho)
    },
    muteHttpExceptions: true
  });
  var cab = resp.getHeaders();
  var local = cab['Location'] || cab['location'];
  if (resp.getResponseCode() !== 200 || !local) {
    throw new Error('O Drive recusou o envio (' + resp.getResponseCode() + '): ' + resp.getContentText().slice(0, 300));
  }
  return { ok: true, uploadUrl: local, substituindo: !!existente, pasta: pasta.getUrl() };
}

/* ---------- Pastas ---------- */

function pastaRaiz_() {
  if (CONFIG.PASTA_RAIZ_ID) return DriveApp.getFolderById(CONFIG.PASTA_RAIZ_ID);
  return filha_(DriveApp.getRootFolder(), 'XML CONTABILIDADES');
}

// subpasta (opcional) fica entre o ano e o mês, ex.: XML 2026 / MATRIZ / 11.2026
function pastaDoMes_(contabilidade, cliente, ano, mes, subpasta) {
  var p = filha_(pastaRaiz_(), contabilidade);
  p = filha_(p, cliente);
  p = filha_(p, formatar_(CONFIG.FORMATO_ANO, ano, mes));
  if (subpasta) p = filha_(p, subpasta);
  return filha_(p, formatar_(CONFIG.FORMATO_MES, ano, mes));
}

function formatar_(fmt, ano, mes) {
  return fmt.replace(/\{AAAA\}/g, String(ano))
            .replace(/\{MM\}/g, ('0' + mes).slice(-2))
            .replace(/\{NOME\}/g, MESES_TXT[mes - 1]);
}

// Acha a subpasta pelo nome (sem diferenciar maiúsculas/acentos/espaços extras); cria se não existir.
function filha_(pai, nome) {
  nome = String(nome).replace(/[\\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim();
  var alvo = normal_(nome);
  var it = pai.getFolders();
  while (it.hasNext()) {
    var f = it.next();
    if (!f.isTrashed() && normal_(f.getName()) === alvo) return f;
  }
  return pai.createFolder(nome);
}

function normal_(s) {
  return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
}

/* ---------- Painel (planilha) ---------- */

var CAB_PAINEL = ['Contabilidade', 'Cliente', 'CNPJ', 'Mês', 'Último contato', 'Situação',
  'NF-e emitidas', 'NF-e eventos', 'NFC-e', 'NFC-e eventos', 'Compras (XML importados)', 'MD-e baixadas',
  'CT-e', 'CT-e eventos', 'MDF-e', 'MDF-e eventos', 'CC-e', 'Inutilizações',
  'Arquivo', 'Tamanho (KB)', 'Máquina', 'Versão agente', 'Mensagem', 'Dias sem contato'];
var CHAVES = ['nfe', 'nfeEventos', 'nfce', 'nfceEventos', 'compras', 'mde', 'cte', 'cteEventos', 'mdfe', 'mdfeEventos', 'cce', 'inut'];

function planilha_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('PLANILHA_ID');
  if (id) { try { return SpreadsheetApp.openById(id); } catch (e) { /* recria */ } }
  var ss = SpreadsheetApp.create('LC XML - Painel de envios');
  try { DriveApp.getFileById(ss.getId()).moveTo(pastaRaiz_()); } catch (e) { }
  var p = ss.getSheets()[0]; p.setName('Painel');
  p.getRange(1, 1, 1, CAB_PAINEL.length).setValues([CAB_PAINEL]).setFontWeight('bold').setBackground('#0f6b55').setFontColor('#ffffff');
  p.setFrozenRows(1);
  var h = ss.insertSheet('Histórico');
  h.getRange(1, 1, 1, 9).setValues([['Data/hora', 'Contabilidade', 'Cliente', 'Mês', 'Situação', 'Arquivo', 'Tamanho (KB)', 'Máquina', 'Mensagem']])
    .setFontWeight('bold').setBackground('#0f6b55').setFontColor('#ffffff');
  h.setFrozenRows(1);
  props.setProperty('PLANILHA_ID', ss.getId());
  abaUsuarios_(ss);
  return ss;
}

// Garante o cabeçalho na linha 1 da aba Painel (se alguém apagou, recoloca sem perder os dados)
function abaPainel_(ss) {
  var p = ss.getSheetByName('Painel');
  if (!p) { p = ss.insertSheet('Painel', 0); }
  if (String(p.getRange(1, 1).getValue()).trim() !== 'Contabilidade') {
    if (p.getLastRow() > 0) p.insertRowBefore(1);
    p.getRange(1, 1, 1, CAB_PAINEL.length).setValues([CAB_PAINEL]).setFontWeight('bold').setBackground('#0f6b55').setFontColor('#ffffff');
    p.setFrozenRows(1);
  }
  return p;
}

function registrar_(req) {
  obrigatorios_(req, ['contabilidade', 'cliente', 'ano', 'mes']);
  var lock = LockService.getScriptLock();
  lock.waitLock(60000);
  try {
    var ss = planilha_();
    var p = abaPainel_(ss);
    var mesTxt = req.ano + '-' + ('0' + req.mes).slice(-2);
    var agora = new Date();
    var c = req.contagens || {};
    var cliente = req.cliente + (req.subpasta ? ' / ' + req.subpasta : '');
    var linha = [req.contabilidade, cliente, req.cnpj || '', mesTxt, agora, req.situacao || '']
      .concat(CHAVES.map(function (k) { return Number(c[k] || 0); }))
      .concat([req.arquivo || '', req.tamanho ? Math.round(req.tamanho / 1024) : '', req.maquina || '', txt_(req.versao), String(req.mensagem || '').slice(0, 400)]);

    var dados = p.getDataRange().getValues();
    var lin = -1;
    for (var i = 1; i < dados.length; i++) {
      if (normal_(dados[i][0]) === normal_(req.contabilidade) && normal_(dados[i][1]) === normal_(cliente) && mesTxt_(dados[i][3]) === mesTxt) { lin = i + 1; break; }
    }
    if (lin < 0) lin = Math.max(p.getLastRow(), 1) + 1;   // linha nova no fim
    p.getRange(lin, 4).setNumberFormat('@');                        // mês como texto ANTES de gravar
    p.getRange(lin, 1, 1, linha.length).setValues([linha]);
    p.getRange(lin, 5).setNumberFormat('dd/MM/yyyy HH:mm');
    p.getRange(lin, CAB_PAINEL.length).setFormula('=INT(NOW()-E' + lin + ')');
    var cor = /ERRO/.test(String(req.situacao)) ? '#fbe9e7' : '#ffffff';
    p.getRange(lin, 1, 1, CAB_PAINEL.length).setBackground(cor);

    if (req.situacao !== 'SEM ALTERAÇÃO' && req.situacao !== 'SEM MOVIMENTO') ss.getSheetByName('Histórico').appendRow([agora, req.contabilidade, cliente, "'" + mesTxt, req.situacao || '',
      req.arquivo || '', req.tamanho ? Math.round(req.tamanho / 1024) : '', req.maquina || '', String(req.mensagem || '').slice(0, 400)]);
  } finally { lock.releaseLock(); }
  PropertiesService.getScriptProperties().setProperty('DADOS_V', String(Date.now()));
  try {   // o painel do portal (banco) fica em dia na hora: linha do envio + resumo do mês que o agente acabou de mandar
    var itensDb = [{ t: 'envios', linhas: [dbLinhaEnvio_(linha.map(function (v, k) { return k === 3 ? mesTxt : v; }))] }];
    var pu = pastaUnidade_(req.contabilidade, req.cliente, req.subpasta || ''), fj = pu && arqJson_(pu, mesTxt + '.json');
    if (fj && Date.now() - fj.getLastUpdated().getTime() < 3600e3) {
      var dj = JSON.parse(fj.getBlob().getDataAsString('UTF-8')), ij = null; try { ij = indicadores_(dj); } catch (e) { }
      itensDb.push({ t: 'resumo', contabilidade: req.contabilidade, cliente: req.cliente, subpasta: req.subpasta || '', pid: pu.getId(), mes: mesTxt, dados: dj, ind: ij });
    }
    dbEnviar_(itensDb);
  } catch (e) { }
  return { ok: true, painel: planilha_().getUrl() };
}

/* ---------- utilidades ---------- */

function obrigatorios_(req, campos) {
  campos.forEach(function (c) { if (req[c] === undefined || req[c] === null || req[c] === '') throw new Error('Campo obrigatório ausente: ' + c); });
}

// Rode esta função UMA VEZ pelo editor (botão Executar) para autorizar o acesso ao Drive
// e criar a pasta raiz e a planilha do painel.
function TESTAR_E_AUTORIZAR() {
  var raiz = pastaRaiz_();
  var ss = planilha_();
  abaUsuarios_(ss);
  abaAparencia_(ss);
  abaRegimes_(ss);
  abaPainel_(ss);
  abaAcessos_(ss);
  abaServidores_(ss);
  abaEventos_(ss);
  Logger.log('Backups: ' + pastaBackup_().getUrl());
  filha_(filha_(raiz, PASTA_PORTAL), 'agente');
  filha_(filha_(raiz, PASTA_PORTAL), 'portal');
  CacheService.getScriptCache().put('teste', '1', 10);
  Logger.log('Portal: abra o endereço do App da Web (termina em /exec) no navegador. Cadastre os contadores na aba "Usuários" da planilha.');
  ScriptApp.getOAuthToken();
  UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/about?fields=user', { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } });
  Logger.log('Pasta raiz: ' + raiz.getName() + '  ' + raiz.getUrl());
  Logger.log('Painel: ' + ss.getUrl());
  Logger.log('Exemplo de pasta do mês: ' + formatar_(CONFIG.FORMATO_ANO, 2026, 11) + ' / ' + formatar_(CONFIG.FORMATO_MES, 2026, 11));
}

/* ======================================================================
   ATUALIZAÇÃO AUTOMÁTICA DO AGENTE
   Coloque a versão nova do lcxml.ps1 em: ARQUIVOS FISCAIS CONTABEIS / _PORTAL_DADOS / agente / lcxml.ps1
   Na próxima execução cada agente baixa sozinho, se a versão do arquivo for maior que a dele.
   ====================================================================== */
function versaoAgente_(req) {
  var pasta = existente_(existente_(pastaRaiz_(), PASTA_PORTAL), 'agente');
  if (!pasta) return { ok: true };
  var nomeArq = 'lcxml.ps1';
  try {   // máquinas do piloto recebem a versão em teste (versao.json > agentePiloto)
    var pil = JSON.parse(PropertiesService.getScriptProperties().getProperty('AGENTE_PILOTO') || '[]');
    if (req.maquina && pil.some(function (m) { return normal_(m) === normal_(req.maquina); })) nomeArq = 'lcxml_piloto.ps1';
  } catch (e) { }
  var it = pasta.getFilesByName(nomeArq), arq = null;
  while (it.hasNext()) { var f = it.next(); if (!f.isTrashed()) { arq = f; break; } }
  if (!arq) return { ok: true };
  var bytes = arq.getBlob().getBytes();
  var texto = Utilities.newBlob(bytes).getDataAsString('UTF-8');
  var m = texto.match(/\$VERSAO\s*=\s*'([\d.]+)'/);
  if (!m) return { ok: true };
  if (!versaoMaior_(m[1], String(req.versao || '0'))) return { ok: true, versao: m[1] };
  return { ok: true, versao: m[1], conteudo: Utilities.base64Encode(bytes) };
}
// 1.34: arquivos do Robô do Avante (antes o agente baixava direto do GitHub, que agora é privado)
function versaoRobo_(req) {
  var pasta = existente_(existente_(pastaRaiz_(), PASTA_PORTAL), 'robo');
  if (!pasta) return { ok: true };
  var pega = function (n) { var it = pasta.getFilesByName(n); while (it.hasNext()) { var f = it.next(); if (!f.isTrashed()) return f.getBlob().getBytes(); } return null; };
  var js = pega('robo.js'), ps = pega('rodar.ps1');
  if (!js || !ps) return { ok: true };
  var m = Utilities.newBlob(js).getDataAsString('UTF-8').match(/const VERSAO = '([\d.]+)'/);
  if (!m) return { ok: true };
  if (!versaoMaior_(m[1], String(req.versao || '0'))) return { ok: true, versao: m[1] };
  return { ok: true, versao: m[1], roboJs: Utilities.base64Encode(js), rodarPs1: Utilities.base64Encode(ps) };
}
function versaoMaior_(a, b) {
  var x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (var i = 0; i < Math.max(x.length, y.length); i++) { var d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0; }
  return false;
}

// Acha subpasta pelo nome SEM criar (para consultas do portal)
function existente_(pai, nome) {
  if (!pai) return null;
  var alvo = normal_(String(nome).replace(/[\\\/:*?"<>|]/g, '-'));
  var it = pai.getFolders();
  while (it.hasNext()) { var f = it.next(); if (!f.isTrashed() && normal_(f.getName()) === alvo) return f; }
  return null;
}

/* ======================================================================
   PORTAL DOS CONTADORES
   Logins na aba "Usuários" da planilha do painel:
     Login | Nome | Contabilidades | Senha nova | (hash) | Ativo | Último acesso
   - Contabilidades: nomes separados por vírgula, exatamente como as pastas (ou * para todas).
   - Para criar/trocar senha: digite em "Senha nova". No primeiro login ela é criptografada e apagada.
   ====================================================================== */
var CAB_USU = ['Login', 'Nome', 'Contabilidades (separe por vírgula; * = todas)', 'Senha nova (digite aqui)', 'Senha criptografada (não mexer)', 'Ativo (S/N)', 'Último acesso', 'Empresa (login do BPO: CONTABILIDADE | CLIENTE)'];

function abaUsuarios_(ss) {
  var a = ss.getSheetByName('Usuários');
  if (a) return a;
  a = ss.insertSheet('Usuários');
  a.getRange(1, 1, 1, CAB_USU.length).setValues([CAB_USU]).setFontWeight('bold').setBackground('#0f6b55').setFontColor('#ffffff');
  a.setFrozenRows(1);
  a.getRange(2, 1, 1, 6).setValues([['admin', 'CPUSIS (administrador)', '*', 'troque-esta-senha', '', 'S']]);
  a.setColumnWidth(3, 320); a.setColumnWidth(5, 160);
  return a;
}

function hashSenha_(sal, senha) {
  var h = sal + ':' + senha;
  for (var i = 0; i < 300; i++) {
    h = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, h + ':' + sal, Utilities.Charset.UTF_8)
      .map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
  }
  return h;
}

function portalLogin(login, senha) {
  // desde 25/11/2026 os logins, perfis e permissões ficam no banco (menu Acessos do portal);
  // o login antigo pela planilha ficou desligado para ninguém entrar com senha ou acesso já tirados no banco.
  return { ok: false, erro: 'Entre pelo endereço do portal: https://cpusiscode.github.io/FAROL.CONTABIL/' };
  login = String(login || '').trim().toLowerCase();
  if (!login || !senha) return { ok: false, erro: 'Informe login e senha.' };
  var cache = CacheService.getScriptCache();
  var falhas = Number(cache.get('f_' + login) || 0);
  if (falhas >= 8) return { ok: false, erro: 'Muitas tentativas. Aguarde 15 minutos.' };
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var aba = abaUsuarios_(planilha_());
    var dados = aba.getDataRange().getValues();
    for (var i = 1; i < dados.length; i++) {
      if (String(dados[i][0]).trim().toLowerCase() !== login) continue;
      var lin = i + 1;
      if (String(dados[i][5]).trim().toUpperCase() === 'N') return { ok: false, erro: 'Acesso desativado. Fale com a CPUSIS.' };
      var guardado = String(dados[i][4] || '');
      if (String(dados[i][3] || '') !== '') {                       // senha nova digitada na planilha
        var sal = Utilities.getUuid().replace(/-/g, '').slice(0, 16);
        guardado = sal + '$' + hashSenha_(sal, String(dados[i][3]));
        aba.getRange(lin, 4, 1, 2).setValues([['', guardado]]);
      }
      var partes = guardado.split('$');
      if (partes.length !== 2 || hashSenha_(partes[0], String(senha)) !== partes[1]) break;
      aba.getRange(lin, 7).setValue(new Date());
      cache.remove('f_' + login);
      var sessao = { login: login, nome: String(dados[i][1] || login), contabs: String(dados[i][2] || '').split(/[,;\n]/).map(function (s) { return s.trim(); }).filter(String) };
      var emp = String(dados[i][7] || '').split('|');   // login de empresa (BPO): só vê o financeiro dela
      if (emp.length === 2 && emp[0].trim() && emp[1].trim()) { sessao.empresa = { contabilidade: emp[0].trim(), cliente: emp[1].trim() }; sessao.contabs = []; }
      var token = Utilities.getUuid() + Utilities.getUuid();
      cache.put('s_' + token, JSON.stringify(sessao), 21600);
      logAcesso_(login, 'login', '');
      return { ok: true, token: token, nome: sessao.nome, admin: sessao.contabs.indexOf('*') >= 0, empresa: sessao.empresa || null };
    }
  } finally { lock.releaseLock(); }
  cache.put('f_' + login, String(falhas + 1), 900);
  return { ok: false, erro: 'Login ou senha incorretos.' };
}

function sessao_(token) {
  var s = token && CacheService.getScriptCache().get('s_' + token);
  if (!s) throw new Error('SESSAO_EXPIRADA');
  CacheService.getScriptCache().put('s_' + token, s, 21600);
  return JSON.parse(s);
}
function podeVer_(sessao, contab, cliente) {
  // login de cliente (empresa): só a própria contabilidade e, quando informado, o próprio cliente
  if (sessao.empresa) return normal_(sessao.empresa.contabilidade) === normal_(contab) && (cliente === undefined || normal_(sessao.empresa.cliente) === normal_(cliente));
  if (sessao.contabs.indexOf('*') >= 0) return true;
  var n = normal_(contab);
  return sessao.contabs.some(function (c) { return normal_(c) === n; });
}

function portalSair(token) { if (token) CacheService.getScriptCache().remove('s_' + token); return true; }

// Lista: contabilidades > clientes (unidades) > meses com resumo, + situação do painel
// Árvore de _PORTAL_DADOS (contabilidade > cliente [> subpasta] > AAAA-MM.json) lida com poucas chamadas à API do Drive
function versaoDados_() { return PropertiesService.getScriptProperties().getProperty('DADOS_V') || '0'; }
function arvorePortal_() {
  var cache = CacheService.getScriptCache(), chave = 'arv_' + versaoDados_() + '_' + versaoCfg_();
  var g = getGrande_(cache, chave); if (g) return JSON.parse(g);
  var props = PropertiesService.getScriptProperties(), pid = props.getProperty('PORTAL_DADOS_ID');
  if (!pid) { var b = existente_(pastaRaiz_(), PASTA_PORTAL); if (!b) return []; pid = b.getId(); props.setProperty('PORTAL_DADOS_ID', pid); }
  // 2 consultas no Drive inteiro (pastas e .json) e a árvore é montada aqui, sem URL gigante
  var PASTA = "mimeType='application/vnd.google-apps.folder'";
  var pastas = driveLista_(PASTA + ' and trashed=false', 'id,name,parents');
  var filhos = {};
  pastas.forEach(function (f) { (f.parents || []).forEach(function (p) { (filhos[p] = filhos[p] || []).push(f); }); });
  var contabs = (filhos[pid] || []).filter(function (c) { return ['agente', 'portal', 'cache', 'receptor'].indexOf(c.name) < 0 && c.name.charAt(0) !== '_'; });
  var cli = {}, sub = {};
  contabs.forEach(function (c) {
    (filhos[c.id] || []).forEach(function (k) {
      cli[k.id] = { contab: c.name, nome: k.name };
      (filhos[k.id] || []).forEach(function (s) { sub[s.id] = { cli: k.id, nome: s.name }; });
    });
  });
  var jsons = driveLista_("mimeType!='application/vnd.google-apps.folder' and name contains '.json' and trashed=false", 'id,name,parents,modifiedTime')
    .filter(function (f) { var p = (f.parents || [])[0]; return cli[p] || sub[p]; });
  var und = {};
  jsons.forEach(function (f) {
    var m = f.name.match(/^(\d{4}-\d{2})\.json$/); if (!m) return;
    var p = (f.parents || [])[0], u = und[p];
    if (!u) {
      if (cli[p]) u = { contabilidade: cli[p].contab, cliente: cli[p].nome, subpasta: '', pid: p, arqs: {} };
      else if (sub[p] && cli[sub[p].cli]) u = { contabilidade: cli[sub[p].cli].contab, cliente: cli[sub[p].cli].nome, subpasta: sub[p].nome, pid: p, arqs: {} };
      else return;
      und[p] = u;
    }
    u.arqs[m[1]] = { id: f.id, mod: Date.parse(f.modifiedTime) };
  });
  var lista = Object.keys(und).map(function (k) { var u = und[k]; u.meses = Object.keys(u.arqs).sort().reverse(); return u; });
  lista.sort(function (a, b) { return (a.contabilidade + a.cliente + a.subpasta).localeCompare(b.contabilidade + b.cliente + b.subpasta); });
  putGrande_(cache, chave, JSON.stringify(lista), 1800);
  return lista;
}

// Lista: contabilidades > clientes (unidades) > meses com resumo, + situação do painel
function portalDados(token) {
  var s = sessao_(token);
  if (s.empresa) return { nome: s.nome, empresa: s.empresa, unidades: [], painel: {}, regimes: {}, versao: VERSAO, admin: false };
  var cache = CacheService.getScriptCache();
  var chave = 'lista16_' + versaoDados_() + '_' + versaoCfg_() + '_' + Utilities.base64EncodeWebSafe(s.contabs.join('|')).slice(0, 200);
  var guardado = getGrande_(cache, chave);
  if (guardado) return JSON.parse(guardado);
  var unidades = arvorePortal_().filter(function (u) { return podeVer_(s, u.contabilidade); })
    .map(function (u) { return { contabilidade: u.contabilidade, cliente: u.cliente, subpasta: u.subpasta, meses: u.meses, pid: u.pid }; });
  // situação de envio (planilha do painel)
  var painel = {};
  try {
    var dados = abaPainel_(planilha_()).getDataRange().getValues();
    for (var i = 1; i < dados.length; i++) {
      if (!podeVer_(s, dados[i][0])) continue;
      var mesP = mesTxt_(dados[i][3]), chP = normal_(dados[i][0]) + '|' + normal_(dados[i][1]) + '|' + mesP;
      var ucP = dados[i][4] instanceof Date ? dados[i][4].toISOString() : '';
      if (painel[chP] && painel[chP].ultimoContato > ucP) continue;   // linha repetida: fica a do contato mais recente
      painel[chP] = {
        ultimoContato: ucP, situacao: String(dados[i][5] || ''), mensagem: String(dados[i][22] || ''),
        contabilidade: String(dados[i][0]), cliente: String(dados[i][1]), mes: mesP, maquina: String(dados[i][20] || ''), versao: verTxt_(dados[i][21])
      };
    }
  } catch (e) { }
  // regime informado à mão (aba "Regimes"), tem prioridade sobre o identificado pelos XML
  var regimes = {};
  try {
    var rg = abaRegimes_(planilha_()).getDataRange().getValues();
    for (var j = 1; j < rg.length; j++) {
      var reg = regimeTexto_(rg[j][2]);
      if (reg && podeVer_(s, rg[j][0])) regimes[normal_(rg[j][0]) + '|' + normal_(rg[j][1])] = reg;
    }
  } catch (e) { }
  var r = { nome: s.nome, unidades: unidades, painel: painel, regimes: regimes, versao: VERSAO, admin: s.contabs.indexOf('*') >= 0 };
  putGrande_(cache, chave, JSON.stringify(r), 600);
  return r;
}
function mesesDe_(pasta) {
  var out = [], it = pasta.getFiles();
  while (it.hasNext()) { var f = it.next(); var m = f.getName().match(/^(\d{4}-\d{2})\.json$/); if (m && !f.isTrashed()) out.push(m[1]); }
  return out.sort().reverse();
}
function pastaUnidade_(contab, cliente, subpasta) {
  var p = existente_(existente_(existente_(pastaRaiz_(), PASTA_PORTAL), contab), cliente);
  if (p && subpasta) p = existente_(p, subpasta);
  return p;
}

function portalResumo(token, contab, cliente, subpasta, mes) {
  var s = sessao_(token);
  if (!podeVer_(s, contab, cliente)) throw new Error('Sem permissão para esta contabilidade.');
  var p = pastaUnidade_(contab, cliente, subpasta);
  if (!p) throw new Error('Cliente não encontrado.');
  var it = p.getFilesByName(mes + '.json');
  while (it.hasNext()) { var f = it.next(); if (!f.isTrashed()) return f.getBlob().getDataAsString('UTF-8'); }
  throw new Error('Resumo do mês não encontrado.');
}

// ZIP do mês: localiza e devolve as informações para baixar em partes
var PARTE = 5 * 1024 * 1024;
function portalArquivo(token, contab, cliente, subpasta, mes) {
  var s = sessao_(token);
  logAcesso_(s.login, 'download', contab + ' / ' + cliente + (subpasta ? ' / ' + subpasta : '') + ' / ' + mes);
  if (!podeVer_(s, contab, cliente)) throw new Error('Sem permissão para esta contabilidade.');
  var ano = Number(mes.slice(0, 4)), m = Number(mes.slice(5, 7));
  var p = pastaMesCliente_(contab, cliente, subpasta, ano, m);
  if (!p) throw new Error('Pasta do mês não encontrada no Drive.');
  var arq = null, outros = null, todos = zipsDoMes_(p, 0);
  todos.forEach(function (f) {
    if (/ - XML \d{2}\.\d{4}\.zip$/i.test(f.getName())) { if (!arq || f.getLastUpdated() > arq.getLastUpdated()) arq = f; }   // ZIP do agente
    else if (!outros || f.getSize() > outros.getSize()) outros = f;                                                            // ZIP enviado à mão
  });
  if (!arq) arq = outros;
  if (!arq) { arq = zipDosXmlSoltos_(p, cliente, ano, m); if (arq) todos = [arq]; }   // 1.35: só XML soltos na pasta → monta um ZIP
  if (!arq) throw new Error('ZIP do mês não encontrado.');
  var info = function (x) { var t = x.getSize(); return { id: x.getId(), nome: x.getName(), tamanho: t, partes: Math.max(1, Math.ceil(t / PARTE)), atualizado: x.getLastUpdated().toISOString() }; };
  // 1.32: todos os ZIP do mês (o robô do Avante grava um por tipo: NFe, NFCe, MDFe, NFe Entradas). O principal vem primeiro.
  var r = info(arq);
  r.arquivos = [info(arq)].concat(todos.filter(function (x) { return x.getId() !== arq.getId(); }).map(info));   // 1.33: cópia, não o próprio objeto (evita JSON circular)
  return r;
}
// 1.35: a pasta do mês pode estar em lugares diferentes, conforme quem enviou:
//   agente: cliente / XML AAAA / [subpasta] / MM.AAAA     envio à mão: cliente / AAAA / MM.AAAA, cliente / [subpasta] / MM.AAAA ...
function pastaMesCliente_(contab, cliente, subpasta, ano, m) {
  var pCli = existente_(existente_(pastaRaiz_(), contab), cliente);
  if (!pCli) return null;
  var nMes = formatar_(CONFIG.FORMATO_MES, ano, m);
  var anos = [existente_(pCli, formatar_(CONFIG.FORMATO_ANO, ano, m)), existente_(pCli, String(ano))].filter(Boolean);
  var c = [];
  anos.forEach(function (pa) { if (subpasta) c.push(existente_(existente_(pa, subpasta), nMes)); });
  anos.forEach(function (pa) { c.push(existente_(pa, nMes)); });                 // mês solto no ano (cliente com uma subpasta só)
  if (subpasta) c.push(existente_(existente_(pCli, subpasta), nMes));
  c.push(existente_(pCli, nMes));
  for (var i = 0; i < c.length; i++) if (c[i]) return c[i];
  return acharPastaMes_(pCli, nMes, subpasta, 0, false);
}
// procura a pasta do mês até 3 níveis abaixo do cliente; com subpasta, só aceita se o caminho passar por ela (não mistura filiais)
function acharPastaMes_(pasta, nMes, subpasta, nivel, passouSub) {
  if (nivel > 3) return null;
  var alvo = normal_(nMes), sub = subpasta ? normal_(subpasta) : '', it = pasta.getFolders(), filhos = [];
  while (it.hasNext()) {
    var f = it.next(); if (f.isTrashed()) continue;
    var n = normal_(f.getName()), passou = passouSub || (!!sub && n === sub);
    if (n === alvo && (!sub || passouSub)) return f;
    filhos.push([f, passou]);
  }
  for (var i = 0; i < filhos.length; i++) { var r = acharPastaMes_(filhos[i][0], nMes, subpasta, nivel + 1, filhos[i][1]); if (r) return r; }
  return null;
}
// todos os ZIP do mês, inclusive dentro de subpastas (envio à mão: NFCe, NFe Entradas, Notas Recebidas...)
function zipsDoMes_(pasta, nivel) {
  var out = [], it = pasta.getFiles();
  while (it.hasNext()) { var f = it.next(); if (!f.isTrashed() && /\.zip$/i.test(f.getName())) out.push(f); }
  if (nivel < 3) { var d = pasta.getFolders(); while (d.hasNext()) { var s = d.next(); if (!s.isTrashed()) out = out.concat(zipsDoMes_(s, nivel + 1)); } }
  return out;
}
// pasta só com XML soltos: junta num ZIP (guardado na própria pasta, para as próximas vezes)
function zipDosXmlSoltos_(pasta, cliente, ano, m) {
  var blobs = [], vistos = {}, tam = 0, junta = function (p, nivel) {
    var it = p.getFiles();
    while (it.hasNext()) { var f = it.next(); if (!f.isTrashed() && /\.xml$/i.test(f.getName())) { tam += f.getSize(); if (tam > 40 * 1024 * 1024) throw new Error('XML soltos demais nesta pasta para juntar num ZIP (acima de 40 MB). Envie o mês compactado.'); var bl = f.getBlob(), nm = bl.getName() || f.getName(); if (vistos[nm]) { nm = (blobs.length + 1) + '_' + nm; bl.setName(nm); } vistos[nm] = 1; blobs.push(bl); } }
    if (nivel < 3) { var d = p.getFolders(); while (d.hasNext()) { var s = d.next(); if (!s.isTrashed()) junta(s, nivel + 1); } }
  };
  junta(pasta, 0);
  if (!blobs.length) return null;
  var nome = String(cliente).replace(/[\\\/:*?"<>|]/g, '-') + ' - XML soltos ' + ('0' + m).slice(-2) + '.' + ano + '.zip';
  return pasta.createFile(Utilities.zip(blobs, nome));
}

function portalParte(token, id, parte) {
  var s = sessao_(token);
  var arq = DriveApp.getFileById(id);
  // confere que o arquivo está dentro de uma contabilidade permitida
  var pai = arq.getParents(), ok = false, raizId = pastaRaiz_().getId();
  var atual = pai.hasNext() ? pai.next() : null, nivel = 0, filho = null;
  while (atual && nivel < 8) {
    var pp = atual.getParents(); var acima = pp.hasNext() ? pp.next() : null;
    if (acima && acima.getId() === raizId) { ok = s.empresa ? !!filho && podeVer_(s, atual.getName(), filho.getName()) : podeVer_(s, atual.getName()); break; }
    filho = atual; atual = acima; nivel++;
  }
  if (!ok) throw new Error('Sem permissão para este arquivo.');
  // só o pedaço pedido (Range): ZIP acima de 50 MB não abre inteiro no Apps Script
  var ini = parte * PARTE;
  var r = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id) + '?alt=media&supportsAllDrives=true', {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), Range: 'bytes=' + ini + '-' + (ini + PARTE - 1) }, muteHttpExceptions: true });
  var c = r.getResponseCode();
  if (c === 416) return '';
  if (c !== 200 && c !== 206) throw new Error('Drive (download ' + c + ')');
  return Utilities.base64Encode(r.getContent());
}


/* ======================================================================
   PAINEL GERAL DO PORTAL (todas as empresas juntas)
   Indicadores de cada cliente no mês, tirados do resumo (AAAA-MM.json).
   Guardados em cache por arquivo+data de alteração; a cada chamada processa
   o que der em ~25 s e avisa se faltou (o portal chama de novo).
   ====================================================================== */
var CAB_REG = ['Contabilidade', 'Cliente (como aparece no portal; filial: "CLIENTE / FILIAL")', 'Regime (SIMPLES, MEI, PRESUMIDO ou REAL)', 'Observação'];
function abaRegimes_(ss) {
  var a = ss.getSheetByName('Regimes');
  if (a) return a;
  a = ss.insertSheet('Regimes');
  a.getRange(1, 1, 1, CAB_REG.length).setValues([CAB_REG]).setFontWeight('bold').setBackground('#0f6b55').setFontColor('#ffffff');
  a.setFrozenRows(1); a.setColumnWidth(1, 200); a.setColumnWidth(2, 380); a.setColumnWidth(3, 260); a.setColumnWidth(4, 300);
  a.getRange(2, 4).setValue('Preencha só quando o portal identificar errado ou não conseguir identificar.');
  return a;
}
function regimeTexto_(v) {
  var s = normal_(v || '');
  if (!s) return '';
  if (/MEI/.test(s)) return 'MEI';
  if (/SIMPLES|^SN$/.test(s)) return 'SN';
  if (/PRESUMIDO/.test(s)) return 'PRESUMIDO';
  if (/REAL/.test(s)) return 'REAL';
  if (/NORMAL/.test(s)) return 'NORMAL';
  return '';
}

var CSOSN_ = { '101': 1, '102': 1, '103': 1, '201': 1, '202': 1, '203': 1, '300': 1, '400': 1, '500': 1, '900': 1 };
var CFOP_VENDA_ = /^[567](10[1-9]|11\d|12[0-5]|40[1-5]|50[12])$/;
function indicadores_(r) {
  var arred = function (v) { return Math.round((Number(v) || 0) * 100) / 100; };
  var tot = r.totais || {}, trib = r.tributacao || [];
  var o = { cnpj: r.cnpj || '', geradoEm: r.geradoEm || '', agente: r.agente || '',
    vendas: 0, saidas: 0, icms: 0, st: 0, ipi: 0, pis: 0, cofins: 0, ibs: 0, cbs: 0,
    compras: (tot.Compras || {}).valor || 0, comprasQtd: (tot.Compras || {}).qtd || 0, comprasST: (tot.Compras || {}).vST || 0,
    nfeQtd: (tot.NFe || {}).qtd || 0, nfeValor: (tot.NFe || {}).valor || 0, nfceQtd: (tot.NFCe || {}).qtd || 0, nfceValor: (tot.NFCe || {}).valor || 0,
    cancQtd: (r.canceladas || []).length, cancValor: 0, devVenda: 0, devVendaQtd: 0, devCompra: 0, devCompraQtd: 0,
    falhas: 0, inut: (r.inutilizacoes || []).length, cteQtd: (r.cte || {}).qtd || 0, cteValor: (r.cte || {}).valor || 0, mdfe: r.mdfe || 0 };
  var vSn = 0, vCst = 0;
  trib.forEach(function (x) {
    if (x.es !== 'S' || x.origem === 'Compras') return;
    o.saidas += x.valor || 0; o.icms += x.vICMS || 0; o.st += x.vST || 0; o.ipi += x.vIPI || 0; o.pis += x.vPIS || 0; o.cofins += x.vCOFINS || 0; o.ibs += x.vIBS || 0; o.cbs += x.vCBS || 0;
    if (CFOP_VENDA_.test(String(x.cfop))) o.vendas += x.valor || 0;
    var c = String(x.cst || '');
    if (CSOSN_[c]) vSn += x.valor || 0; else if (/^\d{2}$/.test(c)) vCst += x.valor || 0;
  });
  (r.canceladas || []).forEach(function (c) { o.cancValor += c.valor || 0; });
  (r.devolucoes || []).forEach(function (d) { if (/^Devolu..o de venda/.test(d.tipo)) { o.devVenda += d.valor || 0; o.devVendaQtd++; } else { o.devCompra += d.valor || 0; o.devCompraQtd++; } });
  (r.falhasNumeracao || []).forEach(function (f) { o.falhas += f.quantidade || 0; });
  // regime: 1) CRT do emitente (agente 1.3+)  2) CST x CSOSN das saídas  3) alíquota efetiva de PIS (presumido x real)
  var reg = '', fonte = '';
  var crt = String(r.crt || '');
  if (crt === '1' || crt === '2') { reg = 'SN'; fonte = 'CRT ' + crt; }
  else if (crt === '4') { reg = 'MEI'; fonte = 'CRT 4'; }
  else if (crt === '3') { reg = 'NORMAL'; fonte = 'CRT 3'; }
  else if (vSn > vCst) { reg = 'SN'; fonte = 'CSOSN nas saídas'; }
  else if (vCst > 0) { reg = 'NORMAL'; fonte = 'CST nas saídas'; }
  if (reg === 'NORMAL') {
    var bPis = 0, vPis = 0;
    (r.pisCofins || []).forEach(function (x) { if (x.origem !== 'Compras' && (x.cstPis === '01' || x.cstPis === '02')) { bPis += x.valor || 0; vPis += x.vPIS || 0; } });
    o.pisEfetivo = bPis ? Math.round(10000 * vPis / bPis) / 100 : null;
    if (bPis > 0 && o.pisEfetivo >= 1.0) { reg = 'REAL'; fonte += ' + PIS ' + o.pisEfetivo + '%'; }
    else if (bPis > 0 && o.pisEfetivo > 0.3) { reg = 'PRESUMIDO'; fonte += ' + PIS ' + o.pisEfetivo + '%'; }
  }
  o.regime = reg; o.regimeFonte = fonte;
  // segregação no DAS (monofásico PIS/COFINS e ICMS ST nas saídas) e CEST faltando em produto com ST
  var ST_ = { '10': 1, '30': 1, '60': 1, '70': 1, '201': 1, '202': 1, '203': 1, '500': 1 };
  o.monofasico = 0; o.stSaidas = 0;
  (r.pisCofins || []).forEach(function (x) { if (x.origem !== 'Compras' && x.cstPis === '04') o.monofasico += x.valor || 0; });
  trib.forEach(function (x) { if (x.es === 'S' && x.origem !== 'Compras' && ST_[String(x.cst)] && CFOP_VENDA_.test(String(x.cfop))) o.stSaidas += x.valor || 0; });
  var semCest = {};
  (r.ncm || []).forEach(function (x) { if (x.origem !== 'Compras' && ST_[String(x.cst)] && !x.cest) semCest[x.ncm] = 1; });
  o.ncmSemCest = Object.keys(semCest).length;
  // pendências do sistema (agente 1.5+): em digitação, rejeitadas, contingência, sem XML
  o.comPendencias = !!r.comPendencias;
  o.pendencias = (r.pendencias || []).slice(0, 40);
  o.pendQtd = (r.pendencias || []).length;
  o.semXml = 0;
  (r.porDia || []).forEach(function (d) { o.semXml += Math.max(0, (d.sisNfe || 0) - (d.sisNfeXml || 0)) + Math.max(0, (d.sisNfce || 0) - (d.sisNfceXml || 0)); });
  o.falhasLista = (r.falhasNumeracao || []).slice(0, 10);
  // reforma tributária (IBS/CBS): agente 2.0+ conta documento a documento; antes disso, só pelos valores destacados
  var rf = r.reforma, em = { docs: 0, docsCom: 0, itens: 0, itensCom: 0, itensSemClass: 0 };
  if (rf && rf.porOrigem) {
    ['NFe', 'NFCe'].forEach(function (k) { var x = rf.porOrigem[k]; if (x) for (var c in em) em[c] += Number(x[c]) || 0; });
    var cp = rf.porOrigem.Compras || {};
    o.rf = { det: true, docs: em.docs, docsCom: em.docsCom, itens: em.itens, itensCom: em.itensCom, semClass: em.itensSemClass,
      comprasDocs: cp.docs || 0, comprasCom: cp.docsCom || 0, forn: (rf.fornecedores || {}).total || 0, fornCom: (rf.fornecedores || {}).com || 0,
      semGrupo: (rf.semGrupo || []).slice(0, 5) };
  } else {
    o.rf = { det: false, docs: (o.nfeQtd || 0) + (o.nfceQtd || 0) };
  }
  o.rf.vIBS = arred(o.ibs); o.rf.vCBS = arred(o.cbs);
  // conferência dos valores de IBS/CBS (agente 2.2+): notas com base, alíquota, redução ou valor diferente do cálculo oficial
  var cf = r.rtc;
  if (cf && cf.porOrigem) {
    var ss = { conf: 0, ok: 0, erro: 0, dif: 0 }, cp2 = cf.porOrigem.Compras || {};
    ['NFe', 'NFCe'].forEach(function (k) { var x = cf.porOrigem[k]; if (x) { ss.conf += Number(x.conferidos) || 0; ss.ok += Number(x.ok) || 0; ss.erro += Number(x.comErro) || 0; ss.dif += Number(x.difTrib) || 0; } });
    o.rf.cf = { saiConf: ss.conf, saiErro: ss.erro, saiDif: arred(ss.dif), entConf: Number(cp2.conferidos) || 0, entErro: Number(cp2.comErro) || 0, entDif: arred(cp2.difTrib),
      entSemGrupo: Number(cp2.semGrupo) || 0, fornErro: (cf.fornecedores || []).filter(function (f) { return f.comErro > 0; }).length, tabela: (cf.tabela || {}).fonte || '' };
  }
  o.monofasico = arred(o.monofasico); o.stSaidas = arred(o.stSaidas);
  ['vendas', 'saidas', 'icms', 'st', 'ipi', 'pis', 'cofins', 'ibs', 'cbs', 'compras', 'comprasST', 'cancValor', 'devVenda', 'devCompra', 'nfeValor', 'nfceValor', 'cteValor'].forEach(function (k) { o[k] = arred(o[k]); });
  return o;
}

function portalIndicadores(token, mes) { return portalIndicadoresLote(token, [mes])[mes]; }

// Indicadores de vários meses numa chamada só. Guardados em cache (6 h) e num arquivo por mês
// em _PORTAL_DADOS/cache, para não recalcular quando o cache expira.
function pastaCache_() {
  var props = PropertiesService.getScriptProperties(), id = props.getProperty('CACHE_ID');
  if (id) { try { var f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) { } }
  var p = filha_(filha_(pastaRaiz_(), PASTA_PORTAL), 'cache');
  props.setProperty('CACHE_ID', p.getId());
  return p;
}
function lerMemoria_(mes) {
  try { var it = pastaCache_().getFilesByName('ind_' + mes + '.json'); while (it.hasNext()) { var f = it.next(); if (!f.isTrashed()) return { arq: f, mapa: JSON.parse(f.getBlob().getDataAsString('UTF-8')) }; } } catch (e) { }
  return { arq: null, mapa: {} };
}
function portalIndicadoresLote(token, meses) {
  var s = sessao_(token);
  meses = (meses || []).filter(function (m) { return /^\d{4}-\d{2}$/.test(String(m)); }).slice(0, 24);
  var unid = arvorePortal_().filter(function (u) { return podeVer_(s, u.contabilidade, u.cliente); });
  var cache = CacheService.getScriptCache(), inicio = Date.now(), res = {};
  meses.forEach(function (mes) {
    var lista = unid.filter(function (u) { return u.arqs[mes]; });
    var chaves = lista.map(function (u) { var f = u.arqs[mes]; return 'ind4_' + f.id + '_' + f.mod; });
    var tudo = {};
    for (var i = 0; i < chaves.length; i += 100) { var g = cache.getAll(chaves.slice(i, i + 100)); for (var k in g) tudo[k] = g[k]; }
    var mem = null, mudou = false, itens = [], faltam = 0;
    lista.forEach(function (u, i) {
      var ck = chaves[i], ind = null;
      if (tudo[ck]) ind = JSON.parse(tudo[ck]);
      else {
        if (!mem) mem = lerMemoria_(mes);
        if (mem.mapa[ck]) { ind = mem.mapa[ck]; try { cache.put(ck, JSON.stringify(ind), 21600); } catch (e) { } }
        else if (Date.now() - inicio < 25000) {
          try {
            ind = indicadores_(JSON.parse(DriveApp.getFileById(u.arqs[mes].id).getBlob().getDataAsString('UTF-8')));
            try { cache.put(ck, JSON.stringify(ind), 21600); } catch (e) { }
            mem.mapa[ck] = ind; mudou = true;
          } catch (e) { ind = { erro: String(e.message || e) }; }
        } else { faltam++; return; }
      }
      ind.contabilidade = u.contabilidade; ind.cliente = u.cliente; ind.subpasta = u.subpasta;
      itens.push(ind);
    });
    if (mudou) {
      // guarda só as chaves dos arquivos atuais (as antigas saem)
      var validas = {}; arvorePortal_().forEach(function (u) { var f = u.arqs[mes]; if (f) validas['ind4_' + f.id + '_' + f.mod] = 1; });
      var limpo = {}; for (var k2 in mem.mapa) if (validas[k2]) limpo[k2] = mem.mapa[k2];
      var lock = LockService.getScriptLock();
      if (lock.tryLock(5000)) {
        try { var txt = JSON.stringify(limpo); if (mem.arq) mem.arq.setContent(txt); else pastaCache_().createFile('ind_' + mes + '.json', txt, 'application/json'); }
        catch (e) { } finally { lock.releaseLock(); }
      }
    }
    res[mes] = { mes: mes, itens: itens, faltam: faltam, total: lista.length };
  });
  return res;
}

/* ======================================================================
   CONFIGURAÇÕES (só para logins com * em Contabilidades)
   Logins dos contadores, contabilidades, clientes e regimes direto pelo portal.
   ====================================================================== */
function versaoCfg_() { return PropertiesService.getScriptProperties().getProperty('CFG_V') || '0'; }
function mudouCfg_() { PropertiesService.getScriptProperties().setProperty('CFG_V', String(Date.now())); }
function admin_(token) {
  var s = sessao_(token);
  if (s.contabs.indexOf('*') < 0) throw new Error('Só o administrador pode mexer nas configurações.');
  return s;
}
function nomePasta_(n) { return String(n || '').replace(/[\\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim().toUpperCase(); }

// Árvore do Drive: contabilidades > clientes > (subpastas usadas dentro de "XML AAAA")
function estrutura_() {
  var raizId = pastaRaiz_().getId();
  var pastas = driveLista_("mimeType='application/vnd.google-apps.folder' and trashed=false", 'id,name,parents');
  var filhos = {};
  pastas.forEach(function (f) { (f.parents || []).forEach(function (p) { (filhos[p] = filhos[p] || []).push(f); }); });
  var ordena = function (a, b) { return a.name.localeCompare(b.name, 'pt-BR'); };
  return (filhos[raizId] || []).filter(function (c) { return c.name.charAt(0) !== '_'; }).sort(ordena).map(function (c) {
    return { nome: c.name, clientes: (filhos[c.id] || []).sort(ordena).map(function (cl) {
      var anos = [], subs = [];
      (filhos[cl.id] || []).forEach(function (a) {
        var m = a.name.match(/^XML\s*(\d{4})$/i); if (!m) return;
        anos.push(m[1]);
        (filhos[a.id] || []).forEach(function (s) { if (!/^\d{1,2}[.\-_ ]\d{4}$/.test(s.name) && subs.indexOf(s.name) < 0) subs.push(s.name); });
      });
      return { nome: cl.name, anos: anos.sort(), subpastas: subs.sort() };
    }) };
  });
}

// registro de acessos ao portal (aba "Acessos" da planilha): login e downloads
function abaAcessos_(ss) {
  var a = ss.getSheetByName('Acessos');
  if (a) return a;
  a = ss.insertSheet('Acessos');
  a.getRange(1, 1, 1, 4).setValues([['Data/hora', 'Login', 'Ação', 'Detalhe']]).setFontWeight('bold').setBackground('#0f6b55').setFontColor('#ffffff');
  a.setFrozenRows(1);
  return a;
}
function logAcesso_(login, acao, detalhe) {
  try { abaAcessos_(planilha_()).appendRow([new Date(), login, acao, String(detalhe || '').slice(0, 200)]); } catch (e) { }
}

function portalAdmin(token) {
  admin_(token);
  var aba = abaUsuarios_(planilha_()), d = aba.getDataRange().getValues(), usuarios = [];
  for (var i = 1; i < d.length; i++) {
    if (!String(d[i][0]).trim()) continue;
    usuarios.push({ login: String(d[i][0]).trim(), nome: String(d[i][1] || ''), contabs: String(d[i][2] || '').split(/[,;\n]/).map(function (s) { return s.trim(); }).filter(String),
      temSenha: !!(d[i][4] || d[i][3]), ativo: String(d[i][5]).trim().toUpperCase() !== 'N', ultimo: d[i][6] instanceof Date ? d[i][6].toISOString() : '', empresa: String(d[i][7] || '') });
  }
  var regimes = [], rg = abaRegimes_(planilha_()).getDataRange().getValues();
  for (var j = 1; j < rg.length; j++) if (rg[j][0] && rg[j][1]) regimes.push({ contabilidade: String(rg[j][0]), cliente: String(rg[j][1]), regime: regimeTexto_(rg[j][2]) });
  // uso do portal nos últimos 30 dias
  var uso = {}, limite = Date.now() - 30 * 86400000;
  try {
    var ac = abaAcessos_(planilha_()), n = ac.getLastRow();
    if (n > 1) {
      var ini = Math.max(2, n - 5000), lin = ac.getRange(ini, 1, n - ini + 1, 3).getValues();
      lin.forEach(function (l) {
        if (!(l[0] instanceof Date) || l[0].getTime() < limite) return;
        var k = String(l[1]).toLowerCase(), u = uso[k] = uso[k] || { acessos: 0, downloads: 0, ultimo: '' };
        if (l[2] === 'login') u.acessos++; else if (l[2] === 'download') u.downloads++;
        var iso = l[0].toISOString(); if (iso > u.ultimo) u.ultimo = iso;
      });
    }
  } catch (e) { }
  usuarios.forEach(function (u) { var x = uso[u.login.toLowerCase()] || {}; u.acessos30 = x.acessos || 0; u.downloads30 = x.downloads || 0; });
  return { usuarios: usuarios, estrutura: estrutura_(), regimes: regimes, versao: VERSAO };
}

function portalSalvarUsuario(token, u) {
  var s = admin_(token);
  var login = String(u.login || '').trim().toLowerCase();
  if (!/^[a-z0-9._@-]{3,40}$/.test(login)) throw new Error('Login: use de 3 a 40 letras, números, ponto, hífen ou @ (sem espaço).');
  var contabs = (u.contabs || []).map(function (c) { return String(c).trim(); }).filter(String);
  if (!contabs.length) throw new Error('Escolha ao menos uma contabilidade.');
  if (u.senha && String(u.senha).length < 6) throw new Error('A senha precisa ter pelo menos 6 caracteres.');
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var aba = abaUsuarios_(planilha_()), d = aba.getDataRange().getValues(), lin = -1;
    var original = String(u.original || '').trim().toLowerCase();
    for (var i = 1; i < d.length; i++) {
      var l = String(d[i][0]).trim().toLowerCase();
      if (l === login && l !== original) throw new Error('Já existe o login "' + login + '".');
      if (original && l === original) lin = i + 1;
    }
    if (original && lin < 0) throw new Error('Login não encontrado. Atualize a página.');
    if (!original && !u.senha) throw new Error('Informe a senha do login novo.');
    if (original === s.login && (contabs.indexOf('*') < 0 || u.ativo === false)) throw new Error('Você não pode tirar o seu próprio acesso de administrador.');
    if (lin < 0) lin = Math.max(aba.getLastRow(), 1) + 1;
    var hash = lin <= d.length ? String(d[lin - 1][4] || '') : '';
    if (u.senha) { var sal = Utilities.getUuid().replace(/-/g, '').slice(0, 16); hash = sal + '$' + hashSenha_(sal, String(u.senha)); }
    aba.getRange(lin, 1, 1, 6).setValues([[login, String(u.nome || login), contabs.join(', '), '', hash, u.ativo === false ? 'N' : 'S']]);
  } finally { lock.releaseLock(); }
  return portalAdmin(token);
}

function portalExcluirUsuario(token, login) {
  var s = admin_(token);
  login = String(login || '').trim().toLowerCase();
  if (login === s.login) throw new Error('Você não pode excluir o seu próprio login.');
  var aba = abaUsuarios_(planilha_()), d = aba.getDataRange().getValues();
  for (var i = d.length - 1; i >= 1; i--) if (String(d[i][0]).trim().toLowerCase() === login) aba.deleteRow(i + 1);
  return portalAdmin(token);
}

function portalCriarContabilidade(token, nome) {
  admin_(token);
  nome = nomePasta_(nome);
  if (nome.length < 2 || nome.charAt(0) === '_') throw new Error('Nome inválido.');
  var raiz = pastaRaiz_();
  if (existente_(raiz, nome)) throw new Error('Já existe a contabilidade "' + nome + '".');
  raiz.createFolder(nome);
  mudouCfg_();
  return portalAdmin(token);
}

function portalCriarCliente(token, contab, cliente, subpastas, ano) {
  admin_(token);
  cliente = nomePasta_(cliente);
  if (cliente.length < 2) throw new Error('Nome do cliente inválido.');
  var c = existente_(pastaRaiz_(), contab);
  if (!c) throw new Error('Contabilidade não encontrada.');
  if (existente_(c, cliente)) throw new Error('Já existe o cliente "' + cliente + '" em ' + contab + '.');
  var pasta = c.createFolder(cliente);
  var a = pasta.createFolder(formatar_(CONFIG.FORMATO_ANO, Number(ano) || new Date().getFullYear(), 1));
  (subpastas || []).map(nomePasta_).filter(String).forEach(function (s) { filha_(a, s); });
  mudouCfg_();
  return portalAdmin(token);
}

function portalSalvarRegime(token, contab, cliente, regime) {
  admin_(token);
  var aba = abaRegimes_(planilha_()), d = aba.getDataRange().getValues(), lin = -1;
  for (var i = 1; i < d.length; i++) if (normal_(d[i][0]) === normal_(contab) && normal_(d[i][1]) === normal_(cliente)) { lin = i + 1; break; }
  var txt = { SN: 'SIMPLES', MEI: 'MEI', PRESUMIDO: 'PRESUMIDO', REAL: 'REAL' }[regime] || '';
  if (!txt) { if (lin > 0) aba.deleteRow(lin); }
  else {
    if (lin < 0) lin = Math.max(aba.getLastRow(), 1) + 1;
    aba.getRange(lin, 1, 1, 3).setValues([[contab, cliente, txt]]);
  }
  mudouCfg_();
  return portalAdmin(token);
}

/* ======================================================================
   JUNTAR CLIENTES (1.26): o mesmo cliente com dois nomes ou em duas contabilidades.
   Move os meses de XML da ORIGEM para o DESTINO (XML AAAA/[SUBPASTA]/MM.AAAA). Arquivo com o mesmo nome
   nos dois lados: fica o maior, o outro vai para _PORTAL_DADOS/_unificados (nada é apagado).
   Os resumos da origem vão para _unificados (o cliente some do portal) e os do destino nos meses mexidos
   são apagados para o processador refazer com tudo junto.
   origem: { contabilidade, cliente, subpasta ('' = meses soltos) }   destino: { contabilidade, cliente, subpasta }
   ====================================================================== */
function juntarClientes_(req) {
  var o = req.origem || {}, d = req.destino || {};
  if (!o.contabilidade || !o.cliente || !d.contabilidade || !d.cliente) throw new Error('origem e destino obrigatórios');
  if (normal_(o.contabilidade) === normal_(d.contabilidade) && normal_(o.cliente) === normal_(d.cliente) && normal_(o.subpasta || '') === normal_(d.subpasta || '')) throw new Error('origem e destino iguais');
  var lock = LockService.getScriptLock(); lock.waitLock(60000);
  try {
    var raiz = pastaRaiz_(), pd = filha_(raiz, PASTA_PORTAL);
    var sob = filha_(filha_(filha_(pd, '_unificados'), o.contabilidade), o.cliente + (o.subpasta ? ' - ' + o.subpasta : ''));
    var oc = existente_(existente_(raiz, o.contabilidade), o.cliente);
    var dc = filha_(filha_(raiz, d.contabilidade), d.cliente);
    var tot = { movidos: 0, conflitos: 0, meses: [], semPastaXml: !oc };
    // sem pasta de XML na origem: só sobraram os resumos (cliente "fantasma" no portal) -> só tira os resumos
    if (oc) pastasDe_(oc).forEach(function (pa) {
      if (!RE_ANO_PASTA.test(pa.getName())) return;
      var base = o.subpasta ? existente_(pa, o.subpasta) : pa; if (!base) return;
      pastasDe_(base).forEach(function (pm) {
        if (!RE_MES_PASTA.test(pm.getName())) return;
        var fs = arquivosDe_(pm), sps = pastasDe_(pm); if (!fs.length && !sps.length) return;
        var dpa = filha_(dc, pa.getName()), dsub = d.subpasta ? filha_(dpa, d.subpasta) : dpa, dm = filha_(dsub, pm.getName());
        // subpastas dentro do mês (ex.: 06.2026/NOME DA EMPRESA/...) vão inteiras
        sps.forEach(function (sp) { sp.moveTo(dm); tot.movidos++; });
        var mm = pm.getName().split('.'); var mes = mm[1] + '-' + mm[0]; if (tot.meses.indexOf(mes) < 0) tot.meses.push(mes);
        fs.forEach(function (f) {
          var it = dm.getFilesByName(f.getName()), g = null;
          while (it.hasNext()) { var y = it.next(); if (!y.isTrashed()) { g = y; break; } }
          if (!g) { f.moveTo(dm); tot.movidos++; return; }
          tot.conflitos++;
          if (f.getSize() > g.getSize()) { g.moveTo(filha_(filha_(sob, 'xml'), pm.getName())); f.moveTo(dm); } else f.moveTo(filha_(filha_(sob, 'xml'), pm.getName()));
        });
      });
    });
    // resumos da origem saem da árvore do portal (o cliente duplicado some)
    var po = existente_(existente_(pd, o.contabilidade), o.cliente); if (po && o.subpasta) po = existente_(po, o.subpasta);
    var rMov = 0;
    if (po) arquivosDe_(po).forEach(function (f) { if (RE_JSON_MES.test(f.getName())) { f.moveTo(filha_(sob, 'resumos')); rMov++; } });
    // resumos do destino nos meses mexidos: apagados para o processador refazer com tudo junto
    var pdd = existente_(existente_(pd, d.contabilidade), d.cliente); if (pdd && d.subpasta) pdd = existente_(pdd, d.subpasta);
    var rApag = 0;
    if (pdd) tot.meses.forEach(function (mes) { var it = pdd.getFilesByName(mes + '.json'); while (it.hasNext()) { var j = it.next(); if (!j.isTrashed()) { j.setTrashed(true); rApag++; } } });
    logAtualizacao_('juntar clientes', o.contabilidade + ' / ' + o.cliente + (o.subpasta ? ' / ' + o.subpasta : ''), d.contabilidade + ' / ' + d.cliente + (d.subpasta ? ' / ' + d.subpasta : ''), tot.movidos + ' arquivo(s) movido(s), ' + tot.conflitos + ' repetido(s)');
    return { ok: true, movidos: tot.movidos, conflitos: tot.conflitos, meses: tot.meses, semPastaXml: tot.semPastaXml, resumosOrigem: rMov, resumosDestinoRefazer: rApag };
  } finally { lock.releaseLock(); }
}

/* ======================================================================
   LGPD: XML de outra empresa dentro da pasta de um cliente
   A auditoria (Supabase, zz-auditoria) abre cada XML e acha os que não são do cliente.
   Esta ação tira o arquivo da pasta do cliente e guarda em _PORTAL_DADOS/_QUARENTENA_LGPD (pasta privada, nada é apagado).
   - sem "tirar": o arquivo inteiro é de outra empresa -> vai inteiro para a quarentena
   - com "tirar" (nomes dos XML dentro do ZIP): monta um ZIP novo só com o que é do cliente, no mesmo lugar,
     e o original vai para a quarentena
   Depois apaga o resumo daquele mês (AAAA-MM.json) para o processador refazer sem os XML estranhos.
   ====================================================================== */
function lgpdQuarentena_(req) {
  obrigatorios_(req, ['id', 'contabilidade', 'cliente', 'mes']);
  var f = DriveApp.getFileById(req.id);
  var pais = f.getParents(), pai = pais.hasNext() ? pais.next() : null;
  var q = filha_(filha_(filha_(pastaPortal_('_QUARENTENA_LGPD'), req.contabilidade), req.cliente + (req.subpasta ? ' - ' + req.subpasta : '')), req.mes);
  var novo = null, ficou = 0;
  if (req.novoZip) {
    // 1.25: o ZIP já vem pronto (montado na auditoria, copiando só as entradas do cliente, sem recompactar)
    if (!pai) throw new Error('arquivo sem pasta');
    var bz = Utilities.newBlob(Utilities.base64Decode(req.novoZip), 'application/zip', f.getName());
    novo = pai.createFile(bz); ficou = Number(req.ficaram || 0);
  } else if (req.tirar && req.tirar.length) {
    if (!pai) throw new Error('arquivo sem pasta');
    // compara pelo caminho completo e também só pelo nome do arquivo (alguns ZIP voltam do Utilities.unzip sem as pastas)
    var base = function (n) { return String(n).split(/[\/\\]/).pop(); };
    var tirar = {}, tirarBase = {}, contaBase = {};
    req.tirar.forEach(function (n) { tirar[n] = 1; var b = base(n); contaBase[b] = (contaBase[b] || 0) + 1; tirarBase[b] = 1; });
    var blob = f.getBlob(); blob.setContentType('application/zip');
    var todas = Utilities.unzip(blob), manter = [], tirados = 0, nomesBase = {};
    todas.forEach(function (b) { var k = base(b.getName()); nomesBase[k] = (nomesBase[k] || 0) + 1; });
    todas.forEach(function (b) {
      var k = base(b.getName());
      if (tirar[b.getName()] || (tirarBase[k] && nomesBase[k] === 1 && contaBase[k] === 1)) tirados++; else manter.push(b);
    });
    if (tirados !== req.tirar.length) throw new Error('ZIP: esperava tirar ' + req.tirar.length + ' e achei ' + tirados + ' (nada foi mexido)');
    ficou = manter.length;
    if (manter.length) novo = pai.createFile(Utilities.zip(manter, f.getName()));
  }
  f.setName(f.getName().replace(/(\.[^.]+)?$/, ' (de ' + (req.cliente + '').slice(0, 40) + ')$1'));
  f.moveTo(q);
  var resumo = false;
  try {
    var p = existente_(existente_(existente_(pastaRaiz_(), PASTA_PORTAL), req.contabilidade), req.cliente);
    if (p && req.subpasta) p = existente_(p, req.subpasta);
    if (p) { var it = p.getFilesByName(req.mes + '.json'); while (it.hasNext()) { var j = it.next(); if (!j.isTrashed()) { j.setTrashed(true); resumo = true; } } }
  } catch (e) { }
  return { ok: true, quarentena: q.getId(), novo: novo ? novo.getId() : null, ficaram: ficou, resumoApagado: resumo };
}

/* ======================================================================
   XML ENVIADOS À MÃO (clientes sem agente)
   O "processador" (lcxml.ps1 -Manuais, num computador do escritório) pede a lista de meses,
   baixa os ZIP/XML em partes, monta o resumo fiscal e devolve para o portal.
   ====================================================================== */
var TIPOS_ARQ = ['application/zip', 'application/x-zip-compressed', 'application/x-zip', 'text/xml', 'application/xml', 'application/json'];

function driveLista_(q, campos) {
  var out = [], token = null, tk = ScriptApp.getOAuthToken();
  do {
    var url = 'https://www.googleapis.com/drive/v3/files?pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true&q=' + encodeURIComponent(q) +
      '&fields=' + encodeURIComponent('nextPageToken,files(' + campos + ')') + (token ? '&pageToken=' + encodeURIComponent(token) : '');
    var r = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + tk }, muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) throw new Error('Drive (lista): ' + r.getContentText().slice(0, 200));
    var j = JSON.parse(r.getContentText());
    out = out.concat(j.files || []); token = j.nextPageToken;
  } while (token);
  return out;
}

function listarMeses_(req) {
  var raizId = pastaRaiz_().getId();
  var q = "trashed=false and (mimeType='application/vnd.google-apps.folder' or " + TIPOS_ARQ.map(function (m) { return "mimeType='" + m + "'"; }).join(' or ') + ')';
  var todos = driveLista_(q, 'id,name,mimeType,parents,modifiedTime,size');
  var filhos = {};
  todos.forEach(function (f) { (f.parents || []).forEach(function (p) { (filhos[p] = filhos[p] || []).push(f); }); });
  var pastas = function (id) { return (filhos[id] || []).filter(function (f) { return f.mimeType === 'application/vnd.google-apps.folder'; }); };
  var arquivos = function (id) { return (filhos[id] || []).filter(function (f) { return f.mimeType !== 'application/vnd.google-apps.folder'; }); };
  var reAno = /^XML\s*(\d{4})$/i, reMes = /^(\d{1,2})[.\-_ ](\d{4})$/;

  // resumos existentes: _PORTAL_DADOS / CONTAB / CLIENTE [/ SUB] / AAAA-MM.json
  var resumos = {};
  pastas(raizId).forEach(function (pp) {
    if (pp.name !== PASTA_PORTAL) return;
    pastas(pp.id).forEach(function (c) {
      pastas(c.id).forEach(function (cl) {
        var marca = function (pasta, sub) { arquivos(pasta.id).forEach(function (a) { var m = a.name.match(/^(\d{4}-\d{2})\.json$/); if (m) resumos[[normal_(c.name), normal_(cl.name), normal_(sub), m[1]].join('|')] = a.modifiedTime; }); };
        marca(cl, ''); pastas(cl.id).forEach(function (s) { marca(s, s.name); });
      });
    });
  });

  var itens = [];
  var arqsMes = function (pastaMes) {
    var ok = function (a) { return /\.(zip|xml)$/i.test(a.name); };
    var l = arquivos(pastaMes.id).filter(ok);
    pastas(pastaMes.id).forEach(function (sub) { l = l.concat(arquivos(sub.id).filter(ok)); });
    return l.map(function (a) { return { id: a.id, nome: a.name, tamanho: Number(a.size || 0), mod: a.modifiedTime }; });
  };
  var porChave = {};
  var addMes = function (contab, cli, subNome, pm, m) {
    var mes = m[2] + '-' + ('0' + m[1]).slice(-2);
    var arqs = arqsMes(pm); if (!arqs.length) return;
    var ch = [normal_(contab.name), normal_(cli.name), normal_(subNome), mes].join('|');
    if (porChave[ch]) { porChave[ch].arquivos = porChave[ch].arquivos.concat(arqs); return; }   // mesmo mês em dois lugares: junta
    porChave[ch] = { contabilidade: contab.name.trim(), cliente: cli.name.trim(), subpasta: subNome, mes: mes, arquivos: arqs, resumoMod: resumos[ch] || null };
    itens.push(porChave[ch]);
  };
  pastas(raizId).forEach(function (contab) {
    if (contab.name === PASTA_PORTAL) return;
    pastas(contab.id).forEach(function (cli) {
      var anos = pastas(cli.id).filter(function (a) { return reAno.test(a.name.trim()); });
      // subpastas (MATRIZ/FILIAL...) que têm meses dentro, em qualquer ano do cliente
      var subs = {};
      anos.forEach(function (ano) { pastas(ano.id).forEach(function (x) {
        if (!reMes.test(x.name.trim()) && pastas(x.id).some(function (pm) { return reMes.test(pm.name.trim()); })) subs[normal_(x.name)] = x.name.trim();
      }); });
      var nomes = Object.keys(subs);
      // se o cliente tem UMA subpasta só (ex.: o LC envia em MATRIZ), os meses soltos vão para ela -> um cliente só no portal
      var destinoSoltos = nomes.length === 1 ? subs[nomes[0]] : '';
      anos.forEach(function (ano) {
        pastas(ano.id).forEach(function (x) {
          var m = x.name.trim().match(reMes);
          if (m) addMes(contab, cli, destinoSoltos, x, m);
          else pastas(x.id).forEach(function (pm) { var m2 = pm.name.trim().match(reMes); if (m2) addMes(contab, cli, x.name.trim(), pm, m2); });
        });
      });
    });
  });
  return { ok: true, itens: itens };
}

// Baixa um pedaço de um arquivo (até 8 MB) direto da API do Drive - funciona com arquivos de qualquer tamanho
function baixarParte_(req) {
  obrigatorios_(req, ['id']);
  var ini = Number(req.inicio || 0), tam = Math.min(Number(req.tamanho || 8388608), 8388608);
  var r = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(req.id) + '?alt=media&supportsAllDrives=true', {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), Range: 'bytes=' + ini + '-' + (ini + tam - 1) }, muteHttpExceptions: true });
  var c = r.getResponseCode();
  if (c === 416) return { ok: true, dados: '', fim: true };
  if (c !== 200 && c !== 206) throw new Error('Drive (download ' + c + '): ' + r.getContentText().slice(0, 200));
  var b = r.getContent();
  return { ok: true, dados: Utilities.base64Encode(b), lidos: b.length };
}

/* Refaz a aba Painel a partir do Histórico (uma linha por contabilidade + cliente + mês, com o envio mais recente).
   As contagens de notas voltam completas no próximo envio de cada cliente. Rodar uma vez pelo editor. */
function REFAZER_PAINEL() {
  var ss = planilha_(), p = abaPainel_(ss), h = ss.getSheetByName('Histórico');
  var hd = h.getDataRange().getValues(), atual = p.getDataRange().getValues(), ult = {};
  var chave = function (c, cl, m) { return normal_(c) + '|' + normal_(cl) + '|' + mesTxt_(m); };
  var existe = {}; for (var i = 1; i < atual.length; i++) existe[chave(atual[i][0], atual[i][1], atual[i][3])] = 1;
  for (var j = 1; j < hd.length; j++) {
    var r = hd[j]; if (!r[1] || !r[2] || !r[3]) continue;
    var k = chave(r[1], r[2], r[3]);
    if (!ult[k] || (r[0] instanceof Date && r[0] > ult[k][0])) ult[k] = r;
  }
  var novas = [];
  Object.keys(ult).forEach(function (k) {
    if (existe[k]) return;
    var r = ult[k], l = [r[1], r[2], '', mesTxt_(r[3]), r[0], r[4]];
    for (var n = 0; n < CHAVES.length; n++) l.push('');
    l.push(r[5], r[6], r[7], '', 'refeito do histórico: ' + String(r[8] || ''), '');
    novas.push(l);
  });
  if (!novas.length) { Logger.log('Nada a refazer.'); return; }
  var ini = Math.max(p.getLastRow(), 1) + 1;
  p.getRange(ini, 4, novas.length, 1).setNumberFormat('@');          // texto ANTES de gravar, senão vira data
  p.getRange(ini, 1, novas.length, CAB_PAINEL.length).setValues(novas);
  p.getRange(ini, 5, novas.length, 1).setNumberFormat('dd/MM/yyyy HH:mm');
  for (var x = 0; x < novas.length; x++) p.getRange(ini + x, CAB_PAINEL.length).setFormula('=INT(NOW()-E' + (ini + x) + ')');
  PropertiesService.getScriptProperties().setProperty('DADOS_V', String(Date.now()));
  Logger.log(novas.length + ' linha(s) recolocadas no Painel.');
}

/* Mês do Painel/Histórico sempre como 'AAAA-MM', venha como texto, data da planilha
   ou texto de data ("Thu Oct 01 2026 00:00:00 GMT-0500 ..."). */
var FUSO_PLAN_ = null;
function mesTxt_(v) {
  if (v instanceof Date) {
    if (!FUSO_PLAN_) { try { FUSO_PLAN_ = planilha_().getSpreadsheetTimeZone(); } catch (e) { FUSO_PLAN_ = Session.getScriptTimeZone(); } }
    return Utilities.formatDate(v, FUSO_PLAN_, 'yyyy-MM');
  }
  var t = String(v == null ? '' : v).trim().replace(/^'/, ''), m;
  if ((m = t.match(/^(\d{4})-(\d{1,2})(?:\D|$)/))) return m[1] + '-' + ('0' + m[2]).slice(-2);
  if ((m = t.match(/^[A-Za-z]{3}\s+([A-Za-z]{3})\s+\d{1,2}\s+(\d{4})/))) {
    var ix = 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[1].toLowerCase());
    if (ix >= 0 && ix % 3 === 0) return m[2] + '-' + ('0' + (ix / 3 + 1)).slice(-2);
  }
  if ((m = t.match(/^\d{1,2}\/(\d{1,2})\/(\d{4})/))) return m[2] + '-' + ('0' + m[1]).slice(-2);   // dd/MM/aaaa
  if ((m = t.match(/^(\d{1,2})\/(\d{4})$/))) return m[2] + '-' + ('0' + m[1]).slice(-2);           // MM/aaaa
  return t;
}

/* Conserta a aba Painel (rodar UMA vez pelo editor depois de atualizar para 1.7.1):
   - coluna Mês volta a ser texto 'AAAA-MM' (o REFAZER_PAINEL antigo gravou como data);
   - linhas repetidas da mesma contabilidade + cliente + mês viram uma só (fica a do contato mais recente,
     completando com as contagens de notas da outra quando a mais recente veio sem elas). */
function CORRIGIR_PAINEL() {
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var ss = planilha_(), p = abaPainel_(ss);
    var d = p.getDataRange().getValues(), n = CAB_PAINEL.length;
    if (d.length < 2) { Logger.log('Painel vazio.'); return; }
    var porChave = {}, ordem = [], antes = d.length - 1;
    for (var i = 1; i < d.length; i++) {
      var r = d[i].slice(0, n);
      if (!String(r[0]).trim() && !String(r[1]).trim()) continue;
      r[3] = mesTxt_(r[3]);
      var k = normal_(r[0]) + '|' + normal_(r[1]) + '|' + r[3];
      var t = r[4] instanceof Date ? r[4].getTime() : 0;
      if (!porChave[k]) { porChave[k] = { r: r, t: t }; ordem.push(k); continue; }
      var a = porChave[k], novo = t > a.t ? r : a.r, velho = t > a.t ? a.r : r;
      for (var c = 6; c < 6 + CHAVES.length; c++) if (novo[c] === '' || novo[c] == null) novo[c] = velho[c];   // contagens
      if (!novo[2]) novo[2] = velho[2];                                                                     // CNPJ
      porChave[k] = { r: novo, t: Math.max(t, a.t) };
    }
    var linhas = ordem.map(function (k) { var r = porChave[k].r; r[n - 1] = ''; return r; });
    linhas.sort(function (x, y) { return normal_(x[0]).localeCompare(normal_(y[0])) || normal_(x[1]).localeCompare(normal_(y[1])) || String(x[3]).localeCompare(String(y[3])); });
    // grava: limpa o corpo, põe Mês como texto ANTES, depois os valores
    p.getRange(2, 1, Math.max(p.getMaxRows() - 1, 1), n).clearContent().setBackground('#ffffff');
    if (linhas.length) {
      p.getRange(2, 4, linhas.length, 1).setNumberFormat('@');
      p.getRange(2, 1, linhas.length, n).setValues(linhas);
      p.getRange(2, 5, linhas.length, 1).setNumberFormat('dd/MM/yyyy HH:mm');
      var f = []; for (var x = 0; x < linhas.length; x++) f.push(['=INT(NOW()-E' + (x + 2) + ')']);
      p.getRange(2, n, linhas.length, 1).setFormulas(f);
      var cores = linhas.map(function (r) { var cor = /ERRO/.test(String(r[5])) ? '#fbe9e7' : '#ffffff'; var l = []; for (var c = 0; c < n; c++) l.push(cor); return l; });
      p.getRange(2, 1, linhas.length, n).setBackgrounds(cores);
    }
    var sobra = p.getMaxRows() - (linhas.length + 1);
    if (sobra > 50) p.deleteRows(linhas.length + 2, sobra - 20);
    // Histórico: só o formato da coluna Mês daqui pra frente (os valores antigos são lidos certo pelo mesTxt_)
    var h = ss.getSheetByName('Histórico'); if (h) h.getRange('D:D').setNumberFormat('@');
    PropertiesService.getScriptProperties().setProperty('DADOS_V', String(Date.now()));
    Logger.log('Painel corrigido: ' + antes + ' linha(s) antes, ' + linhas.length + ' depois (' + (antes - linhas.length) + ' repetida(s) unificada(s)).');
  } finally { lock.releaseLock(); }
}

/* ======================================================================
   SERVIDORES DOS CLIENTES: backup do banco e vigia do MySQL (só administrador)
   Abas "Servidores" (uma linha por cliente com LC) e "Eventos MySQL" (travamentos e reinícios)
   ====================================================================== */
var CAB_SRV = ['Contabilidade', 'Cliente', 'Máquina', 'Versão', 'Banco', 'Serviço MySQL', 'Fazer backup (S/N)', 'Reiniciar MySQL de madrugada (S/N)',
  'Último contato', 'Último backup OK', 'Tamanho backup (MB)', 'Tamanho banco (MB)', 'Situação backup', 'Mensagem backup', 'Arquivo backup (id)', 'Espaço usado (MB)', 'Último sinal do vigia',
  'Último monitor', 'Monitor (discos, temperatura...)', 'Acesso remoto (S/N)', 'RustDesk ID', 'RustDesk senha', 'Horário do envio (HH:MM)'];
var CAB_EVT = ['Data/hora', 'Contabilidade', 'Cliente', 'Máquina', 'Tipo', 'Detalhe', 'Segundos', 'Forçado'];

function pastaBackup_() {
  if (CONFIG.PASTA_BACKUP_ID) return DriveApp.getFolderById(CONFIG.PASTA_BACKUP_ID);
  var props = PropertiesService.getScriptProperties(), id = props.getProperty('BACKUP_ID');
  if (id) { try { var f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) { } }
  var p = filha_(DriveApp.getRootFolder(), '_BACKUPS_CPUSIS');
  props.setProperty('BACKUP_ID', p.getId());
  return p;
}
function abaServidores_(ss) {
  var a = ss.getSheetByName('Servidores');
  if (a) return a;
  a = ss.insertSheet('Servidores');
  a.getRange(1, 1, 1, CAB_SRV.length).setValues([CAB_SRV]).setFontWeight('bold').setBackground('#0f6b55').setFontColor('#ffffff');
  a.setFrozenRows(1);
  return a;
}
function abaEventos_(ss) {
  var a = ss.getSheetByName('Eventos MySQL');
  if (a) return a;
  a = ss.insertSheet('Eventos MySQL');
  a.getRange(1, 1, 1, CAB_EVT.length).setValues([CAB_EVT]).setFontWeight('bold').setBackground('#0f6b55').setFontColor('#ffffff');
  a.setFrozenRows(1);
  return a;
}
// acha (ou cria) a linha do servidor; devolve { aba, lin, linha[] }
function linhaServidor_(contab, cliente) {
  var aba = abaServidores_(planilha_()), d = aba.getDataRange().getValues();
  for (var i = 1; i < d.length; i++) if (normal_(d[i][0]) === normal_(contab) && normal_(d[i][1]) === normal_(cliente)) return { aba: aba, lin: i + 1, linha: d[i] };
  var lin = Math.max(aba.getLastRow(), 1) + 1, nova = [contab, cliente, '', '', '', '', 'S', 'N', '', '', '', '', '', '', '', '', ''];
  aba.getRange(lin, 1, 1, nova.length).setValues([nova]);
  return { aba: aba, lin: lin, linha: nova };
}
// horário em que o agente roda no servidor do cliente (vazio = meia-noite)
function horaValida_(v) {
  if (v instanceof Date) v = Utilities.formatDate(v, Session.getScriptTimeZone(), 'HH:mm');
  var h = String(v == null ? '' : v).trim(); var m = h.match(/^(\d{1,2}):(\d{2})$/);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return '';
  return ('0' + Number(m[1])).slice(-2) + ':' + m[2];
}
function horarioDe_(linha) { return horaValida_(linha[22]) || '00:00'; }
// BPO: estrutura do banco do LC (só nomes de tabelas/colunas e quantidade de linhas, nenhum dado) para montar a leitura do financeiro
function lcEstrutura_(req) {
  obrigatorios_(req, ['contabilidade', 'cliente']);
  var p = filha_(pastaPortal_('_estrutura_lc'), 'LC');
  var nome = String(req.contabilidade) + ' - ' + String(req.cliente) + (req.tipo ? ' - ' + String(req.tipo).replace(/[^a-z]/gi, '') : '') + '.json';
  var txt = JSON.stringify({ recebidoEm: new Date().toISOString(), maquina: req.maquina || '', versao: req.versao || '', banco: req.banco || '', tabelas: req.tabelas || [] });
  var it = p.getFilesByName(nome); if (it.hasNext()) it.next().setContent(txt); else p.createFile(nome, txt, 'application/json');
  return { ok: true };
}
// o agente pergunta (a cada hora, pelo vigia) em que horário deve rodar
function horario_(req) {
  obrigatorios_(req, ['contabilidade', 'cliente']);
  var d = abaServidores_(planilha_()).getDataRange().getValues();
  for (var i = 1; i < d.length; i++) if (normal_(d[i][0]) === normal_(req.contabilidade) && normal_(d[i][1]) === normal_(req.cliente)) return { ok: true, horario: horarioDe_(d[i]) };
  return { ok: true, horario: '00:00' };
}
function sn_(v, padrao) { var s = String(v == null ? '' : v).trim().toUpperCase(); if (!s) return padrao; return s === 'S' || s === 'SIM' || s === 'TRUE'; }

// o agente pede as opções no começo da rodada da noite
function servidor_(req) {
  obrigatorios_(req, ['contabilidade', 'cliente']);
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var x = linhaServidor_(req.contabilidade, req.cliente);
    x.aba.getRange(x.lin, 3, 1, 4).setValues([[req.maquina || '', txt_(req.versao), req.banco || '', req.servico || '']]);
    x.aba.getRange(x.lin, 9).setValue(new Date()).setNumberFormat('dd/MM/yyyy HH:mm');
    var backup = sn_(x.linha[6], true), reiniciar = sn_(x.linha[7], false), horario = horarioDe_(x.linha);
  } finally { lock.releaseLock(); }
  var senha = String(segredo_('SENHA_BACKUP') || '');
  if (!senha || /^TROQUE/.test(senha)) { backup = false; senha = ''; }   // sem senha definida: não faz backup
  var bpo = null; try { bpo = bpoDoAgente_(req.contabilidade, req.cliente); } catch (e) { }
  return { ok: true, backup: backup, reiniciar: reiniciar, senhaBackup: senha, bpo: bpo, horario: horario };
}

function backupConcluir_(req) {
  obrigatorios_(req, ['contabilidade', 'cliente', 'situacao']);
  var apagados = 0, espaco = 0, id = '';
  if (req.situacao === 'OK') {
    try { var g = limparBackups_(req.contabilidade, req.cliente, req.arquivo); apagados = g.apagados; espaco = g.espaco; id = g.id; } catch (e) { }
  }
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var x = linhaServidor_(req.contabilidade, req.cliente);
    x.aba.getRange(x.lin, 3, 1, 2).setValues([[req.maquina || '', txt_(req.versao)]]);
    x.aba.getRange(x.lin, 9).setValue(new Date()).setNumberFormat('dd/MM/yyyy HH:mm');
    if (req.situacao === 'OK') {
      x.aba.getRange(x.lin, 10, 1, 7).setValues([[new Date(), Math.round(Number(req.tamanho || 0) / 1048576 * 10) / 10, Math.round(Number(req.tamanhoSql || 0) / 1048576 * 10) / 10,
        'OK', String(req.mensagem || '').slice(0, 300), id, Math.round(espaco / 1048576 * 10) / 10]]);
      x.aba.getRange(x.lin, 10).setNumberFormat('dd/MM/yyyy HH:mm');
    } else {
      x.aba.getRange(x.lin, 13, 1, 2).setValues([['ERRO', String(req.mensagem || '').slice(0, 300)]]);
    }
  } finally { lock.releaseLock(); }
  return { ok: true, apagados: apagados };
}

// Guarda os últimos N dias, o último de cada uma das N semanas e de cada um dos N meses; apaga o resto (de vez, para liberar espaço)
function limparBackups_(contab, cliente, atual) {
  var pasta = filha_(filha_(pastaBackup_(), contab), cliente);
  var arqs = [], it = pasta.getFiles();
  while (it.hasNext()) {
    var f = it.next(); if (f.isTrashed()) continue;
    var m = f.getName().match(/_(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})\.lcbk$/); if (!m) continue;
    arqs.push({ f: f, nome: f.getName(), d: new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]), tam: f.getSize() });
  }
  arqs.sort(function (a, b) { return b.d - a.d; });
  var manter = {}, dias = {}, semanas = {}, meses = {};
  var semana = function (d) { var x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x.toDateString(); };
  var limite = new Date(); limite.setHours(0, 0, 0, 0); limite.setDate(limite.getDate() - (CONFIG.GUARDAR_DIAS - 1));
  arqs.forEach(function (a) {
    var kd = a.d.toDateString(), ks = semana(a.d), km = a.d.getFullYear() + '-' + a.d.getMonth();
    if (!dias[kd] && Object.keys(dias).length < CONFIG.GUARDAR_DIAS && a.d >= limite) { dias[kd] = 1; manter[a.nome] = 1; }
    if (!semanas[ks] && Object.keys(semanas).length < CONFIG.GUARDAR_SEMANAS) { semanas[ks] = 1; manter[a.nome] = 1; }
    if (!meses[km] && Object.keys(meses).length < CONFIG.GUARDAR_MESES) { meses[km] = 1; manter[a.nome] = 1; }
  });
  if (atual) manter[atual] = 1;
  var apagados = 0, espaco = 0, id = '';
  arqs.forEach(function (a) {
    if (a.nome === atual) id = a.f.getId();
    if (manter[a.nome]) { espaco += a.tam; return; }
    var r = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + a.f.getId() + '?supportsAllDrives=true',
      { method: 'delete', headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
    if (r.getResponseCode() < 300) apagados++; else espaco += a.tam;
  });
  return { apagados: apagados, espaco: espaco, id: id };
}

// eventos do vigia (travou, reiniciou, falhou...) e sinal de vida
var TIPO_EVT = { reiniciado: 'Travou e foi reiniciado', falhou: 'Reinício falhou', limite: 'Travando sem parar', travado: 'Travado (sem reinício automático)', programado: 'Reinício programado', acesso: 'Acesso recusado (senha do banco)' };
function eventos_(req) {
  obrigatorios_(req, ['contabilidade', 'cliente']);
  var evs = req.eventos || [], linhas = [], sinal = null;
  evs.forEach(function (e) {
    var q = String(e.quando || '').match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/);
    var d = q ? new Date(+q[1], +q[2] - 1, +q[3], +q[4], +q[5], +q[6]) : new Date();
    if (!sinal || d > sinal) sinal = d;
    if (e.tipo === 'sinal') return;
    linhas.push([d, req.contabilidade, req.cliente, req.maquina || '', TIPO_EVT[e.tipo] || String(e.tipo), String(e.detalhe || '').slice(0, 400), e.segundos || '', e.forcado ? 'S' : '']);
  });
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var ss = planilha_();
    if (linhas.length) { var a = abaEventos_(ss), ini = Math.max(a.getLastRow(), 1) + 1; a.getRange(ini, 1, linhas.length, CAB_EVT.length).setValues(linhas); a.getRange(ini, 1, linhas.length, 1).setNumberFormat('dd/MM/yyyy HH:mm:ss'); }
    var x = linhaServidor_(req.contabilidade, req.cliente);
    if (req.maquina) x.aba.getRange(x.lin, 3, 1, 2).setValues([[req.maquina, txt_(req.versao)]]);
    if (sinal) x.aba.getRange(x.lin, 17).setValue(sinal).setNumberFormat('dd/MM/yyyy HH:mm');
  } finally { lock.releaseLock(); }
  return { ok: true, gravados: linhas.length };
}

// ---- portal (administrador)
function portalServidores(token) {
  admin_(token);
  var ss = planilha_(), d = abaServidores_(ss).getDataRange().getValues(), ev = abaEventos_(ss).getDataRange().getValues();
  var iso = function (v) { return v instanceof Date ? v.toISOString() : ''; };
  var limite = Date.now() - 30 * 864e5, cont = {};
  var eventos = [];
  for (var j = ev.length - 1; j >= 1; j--) {
    var dt = ev[j][0]; if (!(dt instanceof Date)) continue;
    var k = normal_(ev[j][1]) + '|' + normal_(ev[j][2]);
    if (dt.getTime() >= limite && ev[j][4] !== TIPO_EVT.programado) { cont[k] = cont[k] || { n: 0, ult: null }; cont[k].n++; if (!cont[k].ult || dt > cont[k].ult) cont[k].ult = dt; }
    if (eventos.length < 80) eventos.push({ quando: iso(dt), contabilidade: String(ev[j][1]), cliente: String(ev[j][2]), maquina: String(ev[j][3]), tipo: String(ev[j][4]), detalhe: String(ev[j][5]), segundos: ev[j][6] || '', forcado: ev[j][7] === 'S' });
  }
  var srv = [];
  for (var i = 1; i < d.length; i++) {
    if (!d[i][0] && !d[i][1]) continue;
    var c = cont[normal_(d[i][0]) + '|' + normal_(d[i][1])] || { n: 0, ult: null };
    srv.push({ contabilidade: String(d[i][0]), cliente: String(d[i][1]), maquina: String(d[i][2]), versao: verTxt_(d[i][3]), banco: String(d[i][4]), servico: String(d[i][5]),
      backup: sn_(d[i][6], true), reiniciar: sn_(d[i][7], false), contato: iso(d[i][8]), ultimoBackup: iso(d[i][9]), tamanhoMB: Number(d[i][10] || 0), bancoMB: Number(d[i][11] || 0),
      situacao: String(d[i][12] || ''), mensagem: String(d[i][13] || ''), arquivoId: String(d[i][14] || ''), espacoMB: Number(d[i][15] || 0), sinal: iso(d[i][16]),
      monitorEm: iso(d[i][17]), monitor: (function () { try { return d[i][18] ? JSON.parse(String(d[i][18])) : null; } catch (e) { return null; } })(),
      remoto: sn_(d[i][19], false), rdId: String(d[i][20] || ''), rdSenha: String(d[i][21] || ''), horario: horarioDe_(d[i]),
      travamentos30: c.n, ultimoTravamento: c.ult ? c.ult.toISOString() : '' });
  }
  var senhaOk = !!segredo_('SENHA_BACKUP');
  var cmds = [];
  try {
    var cm = abaComandos_(ss).getDataRange().getValues();
    for (var q = cm.length - 1; q >= 1 && cmds.length < 60; q--) {
      if (!cm[q][0]) continue;
      cmds.push({ id: String(cm[q][0]), quando: iso(cm[q][1]), contabilidade: String(cm[q][2]), cliente: String(cm[q][3]), cmd: String(cm[q][4]), args: String(cm[q][5] || ''),
        quem: String(cm[q][6] || ''), situacao: String(cm[q][7] || ''), resultado: String(cm[q][8] || ''), fim: iso(cm[q][9]) });
    }
  } catch (e) { }
  return { servidores: srv, eventos: eventos, comandos: cmds, senhaOk: senhaOk, pasta: (function () { try { return pastaBackup_().getUrl(); } catch (e) { return ''; } })() };
}
function portalSalvarServidor(token, s) {
  admin_(token);
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var x = linhaServidor_(String(s.contabilidade || ''), String(s.cliente || ''));
    x.aba.getRange(x.lin, 7, 1, 2).setValues([[s.backup ? 'S' : 'N', s.reiniciar ? 'S' : 'N']]);
    if (s.remoto !== undefined) { cabSrv_(x.aba); x.aba.getRange(x.lin, 20).setValue(s.remoto ? 'S' : 'N'); }
    if (s.horario !== undefined) {
      var h = horaValida_(s.horario); if (s.horario && !h) throw new Error('Horário inválido: use HH:MM (ex.: 18:30).');
      if (!String(x.aba.getRange(1, 23).getValue())) x.aba.getRange(1, 23).setValue(CAB_SRV[22]).setFontWeight('bold').setBackground('#0f6b55').setFontColor('#ffffff');
      x.aba.getRange(x.lin, 23).setNumberFormat('@').setValue(h === '00:00' ? '' : h);
    }
  } finally { lock.releaseLock(); }
  return portalServidores(token);
}

/* ======================================================================
   ATUALIZAÇÃO AUTOMÁTICA PELO GITHUB (Farol Contábil)
   A cada 15 minutos o carregador lê versao.json no repositório público
   CPUSISCODE/farol.contabil e, se houver versão nova:
     1) receptor: o carregador baixa este arquivo e passa a usá-lo na hora (mesma URL /exec);
     2) portal:   troca _PORTAL_DADOS/portal/Portal.html no Drive;
     3) agente:   troca _PORTAL_DADOS/agente/lcxml.ps1 no Drive (os agentes baixam sozinhos na próxima execução).
   Tudo fica registrado na aba "Atualizações" da planilha.
   ====================================================================== */
var GITHUB_RAW = 'https://raw.githubusercontent.com/CPUSISCODE/FAROL.CONTABIL/main/';

/* Rodar UMA VEZ pelo editor depois de colar este código. Faz tudo:
   guarda as senhas nas Propriedades, cria as abas, conserta o Painel, liga a verificação a cada 15 min
   e já aplica o que estiver pendente no GitHub (inclusive publica a versão nova do App da Web). */
function INSTALAR_FAROL() {
  var props = PropertiesService.getScriptProperties();
  ['SENHA', 'SENHA_BACKUP'].forEach(function (k) {
    var c = String(CONFIG[k] || '');
    if (c && !/^TROQUE/.test(c)) props.setProperty(k, c);
    if (!props.getProperty(k)) Logger.log('ATENÇÃO: falta a propriedade ' + k + ' (Configurações do projeto > Propriedades do script).');
  });
  TESTAR_E_AUTORIZAR();
  try {   // nome do portal: Farol Contábil (só se ainda estiver com o nome padrão antigo)
    var ap = abaAparencia_(planilha_()), d = ap.getDataRange().getValues();
    for (var i = 1; i < d.length; i++) if (d[i][0] === 'Nome do portal' && String(d[i][1]).trim() === 'Portal Contábil') ap.getRange(i + 1, 2).setValue('Farol Contábil');
    CacheService.getScriptCache().remove('aparencia');
  } catch (e) { }
  if (!props.getProperty('PAINEL_171')) { CORRIGIR_PAINEL(); props.setProperty('PAINEL_171', '1'); }
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'VERIFICAR_ATUALIZACAO') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('VERIFICAR_ATUALIZACAO').timeBased().everyMinutes(15).create();
  Logger.log('Verificação automática ligada (a cada 15 min).');
  var r = ATUALIZAR_AGORA();
  Logger.log(JSON.stringify(r));
}

// Gatilho de 15 em 15 minutos
function VERIFICAR_ATUALIZACAO() {
  var props = PropertiesService.getScriptProperties();
  // tarefas que rodam uma vez depois de uma atualização do receptor
  try { if (!props.getProperty('PAINEL_171')) { CORRIGIR_PAINEL(); props.setProperty('PAINEL_171', '1'); } } catch (e) { logAtualizacao_('painel', '', '', 'ERRO: ' + e.message); }
  try { ATUALIZAR_AGORA(); } catch (e) { logAtualizacao_('verificação', '', '', 'ERRO: ' + e.message); }
  try { SINCRONIZAR_BANCO(); } catch (e) { logAtualizacao_('banco', '', '', 'ERRO: ' + e.message); }
  try { BACKUP_BANCO_NOITE_(); } catch (e) { logAtualizacao_('backup do banco', '', '', 'ERRO: ' + e.message); }
}

// Pode rodar pelo editor para forçar a verificação na hora
function ATUALIZAR_AGORA() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return { ok: false, erro: 'outra atualização em andamento' };
  var props = PropertiesService.getScriptProperties(), feito = {};
  try {
    var v = JSON.parse(baixarGit_('versao.json').getDataAsString('UTF-8'));
    // 1) receptor
    // 1) receptor: quem atualiza é o carregador (Carregador.gs) — aqui só portal e agente
    // 2) portal
    if (v.portal && props.getProperty('INST_PORTAL') !== String(v.portal)) {
      try {
        var html = baixarGit_('receptor/Portal.html');
        if (!/<\/html>\s*$/i.test(html.getDataAsString('UTF-8'))) throw new Error('Portal.html incompleto');
        trocarArquivoDrive_(pastaPortal_('portal'), 'Portal.html', html, 'text/html');
        props.setProperty('INST_PORTAL', String(v.portal)); feito.portal = v.portal;
        logAtualizacao_('portal', '', v.portal, 'OK');
      } catch (e) { logAtualizacao_('portal', '', v.portal, 'ERRO: ' + e.message); }
    }
    // 2b) Robô do Avante: guarda robo.js e rodar.ps1 no Drive; o agente do PC do robô pega pela ação 'robo'
    if (v.robo && props.getProperty('INST_ROBO') !== String(v.robo)) {
      try {
        var rj = baixarGit_('robo-avante/robo.js'), rp = baixarGit_('robo-avante/rodar.ps1');
        if (rj.getDataAsString('UTF-8').indexOf("const VERSAO = '" + v.robo + "'") < 0) throw new Error('robo.js do GitHub não é a versão ' + v.robo);
        trocarArquivoDrive_(pastaPortal_('robo'), 'robo.js', rj, 'application/octet-stream');
        trocarArquivoDrive_(pastaPortal_('robo'), 'rodar.ps1', rp, 'application/octet-stream');
        props.setProperty('INST_ROBO', String(v.robo)); feito.robo = v.robo;
        logAtualizacao_('robo', '', v.robo, 'OK (o PC do robô pega na próxima execução)');
      } catch (e) { logAtualizacao_('robo', '', v.robo, 'ERRO: ' + e.message); }
    }
    // 3a) agente em teste só para as máquinas do piloto
    var pil = v.agentePiloto || null, marcaPil = pil ? JSON.stringify(pil) : '';
    if (props.getProperty('INST_PILOTO') !== marcaPil) {
      try {
        if (pil && pil.versao) {
          var pp = baixarGit_('agente/lcxml_piloto.ps1'), mp = pp.getDataAsString('UTF-8').match(/\$VERSAO\s*=\s*'([\d.]+)'/);
          if (!mp || mp[1] !== String(pil.versao)) throw new Error('lcxml_piloto.ps1 do GitHub não é a versão ' + pil.versao);
          trocarArquivoDrive_(pastaPortal_('agente'), 'lcxml_piloto.ps1', pp, 'application/octet-stream');
        }
        props.setProperty('AGENTE_PILOTO', JSON.stringify(pil && pil.maquinas || []));
        props.setProperty('INST_PILOTO', marcaPil);
        logAtualizacao_('agente piloto', '', pil ? pil.versao + ' em ' + (pil.maquinas || []).join(', ') : '(sem piloto)', 'OK');
      } catch (e) { logAtualizacao_('agente piloto', '', pil ? pil.versao : '', 'ERRO: ' + e.message); }
    }
    // 3) agente (só depois que o receptor já está na versão exigida)
    var publicada = props.getProperty('FAROL_RECEPTOR') ? VERSAO : String(props.getProperty('VERSAO_PUBLICADA') || '0');   // pelo carregador, o código que roda é o publicado
    if (v.agente && props.getProperty('INST_AGENTE') !== String(v.agente) && !versaoMaior_(String(v.receptorMinimoAgente || '0'), publicada)) {
      try {
        var ps = baixarGit_('agente/lcxml.ps1'), txt = ps.getDataAsString('UTF-8');
        var m = txt.match(/\$VERSAO\s*=\s*'([\d.]+)'/);
        if (!m || m[1] !== String(v.agente)) throw new Error('lcxml.ps1 do GitHub não é a versão ' + v.agente);
        trocarArquivoDrive_(pastaPortal_('agente'), 'lcxml.ps1', ps, 'application/octet-stream');
        props.setProperty('INST_AGENTE', String(v.agente)); feito.agente = v.agente;
        logAtualizacao_('agente', '', v.agente, 'OK (os agentes pegam na próxima execução)');
      } catch (e) { logAtualizacao_('agente', '', v.agente, 'ERRO: ' + e.message); }
    }
  } finally { lock.releaseLock(); }
  return { ok: true, feito: feito };
}

function baixarGit_(caminho) {
  // repositório privado: chave só de leitura em Propriedades do script > GITHUB_TOKEN (colocada pelo José)
  var h = { 'Cache-Control': 'no-cache' }, tk = PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN');
  if (tk) h.Authorization = 'token ' + tk;
  var r = UrlFetchApp.fetch(GITHUB_RAW + caminho + '?t=' + Date.now(), { muteHttpExceptions: true, headers: h });
  if (r.getResponseCode() !== 200) throw new Error('GitHub ' + caminho + ': HTTP ' + r.getResponseCode());
  return r.getBlob();
}

function pastaPortal_(sub) { return filha_(filha_(pastaRaiz_(), PASTA_PORTAL), sub); }

// Troca o conteúdo do arquivo (mantém o mesmo ID); cria se não existir
function trocarArquivoDrive_(pasta, nome, blob, tipo) {
  var it = pasta.getFilesByName(nome), f = null;
  while (it.hasNext()) { var x = it.next(); if (!x.isTrashed()) { f = x; break; } }
  if (!f) { pasta.createFile(blob.setName(nome).setContentType(tipo)); return; }
  var r = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files/' + f.getId() + '?uploadType=media&supportsAllDrives=true', {
    method: 'patch', contentType: tipo, payload: blob.getBytes(), muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }
  });
  if (r.getResponseCode() !== 200) throw new Error('Drive: ' + r.getContentText().slice(0, 200));
}

function logAtualizacao_(oque, de, para, resultado) {
  try {
    var ss = planilha_(), a = ss.getSheetByName('Atualizações');
    if (!a) { a = ss.insertSheet('Atualizações'); a.getRange(1, 1, 1, 5).setValues([['Data/hora', 'O quê', 'De', 'Para', 'Resultado']]).setFontWeight('bold').setBackground('#0f6b55').setFontColor('#ffffff'); a.setFrozenRows(1); a.getRange('C:D').setNumberFormat('@'); }
    a.appendRow([new Date(), oque, "'" + (de || ''), "'" + (para || ''), resultado]);
  } catch (e) { }
}


/* ======================================================================
   UNIFICAR CLIENTES DUPLICADOS (ex.: "COMERCIAL 59" e "COMERCIAL 59 / MATRIZ")
   Mesmo cliente com meses soltos (sem subpasta, em geral os enviados à mão) e meses numa subpasta
   (em geral MATRIZ, a do agente). Fica só a subpasta: o que faltar nela vem da parte solta.
   Quando os dois lados têm o mesmo arquivo, fica o maior na subpasta e o outro vai para
   _PORTAL_DADOS/_unificados (nada é apagado). Depois disso, envios novos sem subpasta desse cliente
   vão sozinhos para a subpasta (propriedade UNIFICADOS).
   Portal > Configurações > Clientes duplicados (primeiro mostra a prévia, depois executa).
   ====================================================================== */
var RE_MES_PASTA = /^\d{2}\.\d{4}$/, RE_ANO_PASTA = /^XML \d{4}$/i, RE_JSON_MES = /^\d{4}-\d{2}\.json$/;

function mapaUnificados_() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('UNIFICADOS') || '{}'); } catch (e) { return {}; } }
// envio sem subpasta de cliente já unificado: manda para a subpasta que ficou
function redirecionarUnificado_(req) {
  if (['iniciar', 'concluir', 'manuais'].indexOf(req.acao) < 0) return true;
  if (req.subpasta || !req.contabilidade || !req.cliente || req.destino === 'backup') return true;
  var alvo = mapaUnificados_()[normal_(req.contabilidade) + '|' + normal_(req.cliente)];
  if (alvo) req.subpasta = alvo;
  return true;
}
function pastasDe_(pai) { var o = [], it = pai.getFolders(); while (it.hasNext()) { var f = it.next(); if (!f.isTrashed()) o.push(f); } return o; }
function arquivosDe_(pai) { var o = [], it = pai.getFiles(); while (it.hasNext()) { var f = it.next(); if (!f.isTrashed()) o.push(f); } return o; }

// Levanta os casos: [{contabilidade, cliente, destino, ambiguo, subpastas, json:{mover,conflito}, xml:{mover,mesclar}}]
function casosUnificar_() {
  var raiz = pastaRaiz_(), pd = existente_(raiz, PASTA_PORTAL), casos = {};
  var caso = function (c, k) { var ch = normal_(c) + '|' + normal_(k); return casos[ch] = casos[ch] || { contabilidade: c, cliente: k, subs: {}, jsonsSoltos: [], mesesXmlSoltos: [] }; };
  // resumos do portal
  if (pd) pastasDe_(pd).forEach(function (pc) {
    if (['agente', 'portal', 'cache', 'receptor'].indexOf(pc.getName()) >= 0 || pc.getName().charAt(0) === '_') return;
    pastasDe_(pc).forEach(function (pk) {
      var x = caso(pc.getName(), pk.getName());
      arquivosDe_(pk).forEach(function (f) { if (RE_JSON_MES.test(f.getName())) x.jsonsSoltos.push(f.getName().slice(0, 7)); });
      pastasDe_(pk).forEach(function (ps) { x.subs[ps.getName().toUpperCase()] = 1; });
    });
  });
  // pastas dos XML
  pastasDe_(raiz).forEach(function (pc) {
    if (pc.getName() === PASTA_PORTAL || pc.getName().charAt(0) === '_') return;
    pastasDe_(pc).forEach(function (pk) {
      var x = null;
      pastasDe_(pk).forEach(function (pa) {
        if (!RE_ANO_PASTA.test(pa.getName())) return;
        pastasDe_(pa).forEach(function (pm) {
          x = x || caso(pc.getName(), pk.getName());
          if (RE_MES_PASTA.test(pm.getName())) x.mesesXmlSoltos.push(pa.getName() + ' / ' + pm.getName());
          else x.subs[pm.getName().toUpperCase()] = 1;
        });
      });
    });
  });
  return Object.keys(casos).map(function (k) { return casos[k]; }).filter(function (x) {
    return (x.jsonsSoltos.length || x.mesesXmlSoltos.length) && Object.keys(x.subs).length;
  }).map(function (x) {
    var subs = Object.keys(x.subs).sort();
    return { contabilidade: x.contabilidade, cliente: x.cliente, subpastas: subs, destino: subs.length === 1 ? subs[0] : '',
      ambiguo: subs.length !== 1, jsons: x.jsonsSoltos.sort(), xml: x.mesesXmlSoltos.sort() };
  }).sort(function (a, b) { return (a.contabilidade + a.cliente).localeCompare(b.contabilidade + b.cliente); });
}

// Move tudo de "de" para "para"; mesmo nome nos dois: fica o maior em "para", o outro vai para "sobras"
function mesclarPasta_(de, para, sobras, rel) {
  var r = { movidos: 0, conflitos: 0 };
  arquivosDe_(de).forEach(function (f) {
    var it = para.getFilesByName(f.getName()), g = null;
    while (it.hasNext()) { var y = it.next(); if (!y.isTrashed()) { g = y; break; } }
    if (!g) { f.moveTo(para); r.movidos++; return; }
    r.conflitos++;
    var dest = filha_(sobras, rel);
    if (f.getSize() > g.getSize()) { g.moveTo(dest); f.moveTo(para); } else f.moveTo(dest);
  });
  pastasDe_(de).forEach(function (sub) {
    var alvo = existente_(para, sub.getName());
    if (!alvo) { sub.moveTo(para); r.movidos++; return; }
    var q = mesclarPasta_(sub, alvo, sobras, rel + ' - ' + sub.getName()); r.movidos += q.movidos; r.conflitos += q.conflitos;
  });
  if (!arquivosDe_(de).length && !pastasDe_(de).length) de.setTrashed(true);
  return r;
}

// escolhas: [{contabilidade, cliente, destino}] (sem escolhas = só a prévia)
function portalUnificar(token, escolhas) {
  admin_(token);
  var todos = casosUnificar_();
  if (!escolhas || !escolhas.length) return { casos: todos };
  var casos = [];
  escolhas.forEach(function (e) {
    var x = todos.filter(function (c) { return normal_(c.contabilidade) === normal_(e.contabilidade) && normal_(c.cliente) === normal_(e.cliente); })[0];
    if (!x) return;
    var d = x.subpastas.filter(function (s) { return normal_(s) === normal_(e.destino); })[0];
    if (!d) throw new Error('Subpasta inválida para ' + x.cliente + ': ' + e.destino);
    x.destino = d; x.ambiguo = false; casos.push(x);
  });
  var lock = LockService.getScriptLock(); lock.waitLock(60000);
  var feitos = [], props = PropertiesService.getScriptProperties(), mapa = mapaUnificados_();
  try {
    var raiz = pastaRaiz_(), pd = filha_(raiz, PASTA_PORTAL), sobras = filha_(pd, '_unificados');
    casos.forEach(function (x) {
      if (x.ambiguo) return;
      var tot = { movidos: 0, conflitos: 0 }, soma = function (q) { tot.movidos += q.movidos; tot.conflitos += q.conflitos; };
      var sob = filha_(filha_(sobras, x.contabilidade), x.cliente);
      // resumos do portal: CLIENTE/AAAA-MM.json -> CLIENTE/SUBPASTA/
      var pk = existente_(existente_(pd, x.contabilidade), x.cliente);
      if (pk) {
        var alvoJ = existente_(pk, x.destino) || filha_(pk, x.destino);
        arquivosDe_(pk).forEach(function (f) {
          if (!RE_JSON_MES.test(f.getName())) return;
          var it = alvoJ.getFilesByName(f.getName()), g = null;
          while (it.hasNext()) { var y = it.next(); if (!y.isTrashed()) { g = y; break; } }
          if (!g) { f.moveTo(alvoJ); tot.movidos++; }
          else { tot.conflitos++; if (f.getSize() > g.getSize()) { g.moveTo(filha_(sob, 'resumos')); f.moveTo(alvoJ); } else f.moveTo(filha_(sob, 'resumos')); }
        });
      }
      // XML: CLIENTE/XML AAAA/MM.AAAA -> CLIENTE/XML AAAA/SUBPASTA/MM.AAAA
      var ck = existente_(existente_(raiz, x.contabilidade), x.cliente);
      if (ck) pastasDe_(ck).forEach(function (pa) {
        if (!RE_ANO_PASTA.test(pa.getName())) return;
        var alvoS = null;
        pastasDe_(pa).forEach(function (pm) {
          if (!RE_MES_PASTA.test(pm.getName())) return;
          alvoS = alvoS || existente_(pa, x.destino) || filha_(pa, x.destino);
          var alvoM = existente_(alvoS, pm.getName());
          if (!alvoM) { pm.moveTo(alvoS); tot.movidos++; }
          else soma(mesclarPasta_(pm, alvoM, sob, pa.getName() + ' - ' + pm.getName()));
        });
      });
      renomearClientePlanilha_(x.contabilidade, x.cliente, x.cliente + ' / ' + x.destino);
      mapa[normal_(x.contabilidade) + '|' + normal_(x.cliente)] = x.destino;
      feitos.push({ contabilidade: x.contabilidade, cliente: x.cliente, destino: x.destino, movidos: tot.movidos, conflitos: tot.conflitos });
    });
    props.setProperty('UNIFICADOS', JSON.stringify(mapa));
    props.setProperty('DADOS_V', String(Date.now())); mudouCfg_();
  } finally { lock.releaseLock(); }
  if (feitos.length) { try { CORRIGIR_PAINEL(); } catch (e) { } }   // junta as linhas do Painel que ficaram iguais
  try { logAcesso_(sessao_(token).login, 'unificar', feitos.map(function (f) { return f.contabilidade + '/' + f.cliente + '>' + f.destino; }).join('; ').slice(0, 400)); } catch (e) { }
  return { feitos: feitos, casos: casosUnificar_() };
}

// Painel e Histórico: "CLIENTE" passa a ser "CLIENTE / SUBPASTA"
function renomearClientePlanilha_(contab, de, para) {
  var ss = planilha_();
  [['Painel', 0, 1], ['Histórico', 1, 2]].forEach(function (a) {
    var aba = ss.getSheetByName(a[0]); if (!aba || aba.getLastRow() < 2) return;
    var col = aba.getRange(2, a[2] + 1, aba.getLastRow() - 1, 1).getValues(), cs = aba.getRange(2, a[1] + 1, aba.getLastRow() - 1, 1).getValues(), mudou = false;
    for (var i = 0; i < col.length; i++) if (normal_(cs[i][0]) === normal_(contab) && normal_(col[i][0]) === normal_(de)) { col[i][0] = para; mudou = true; }
    if (mudou) aba.getRange(2, a[2] + 1, col.length, 1).setValues(col);
  });
}

/* ======================================================================
   FINANCEIRO (BPO) — clientes com o serviço ligado na aba "BPO" da planilha
   Dados no Drive: _PORTAL_DADOS/_financeiro/CONTABILIDADE/CLIENTE/
       indice.json                       contas bancárias, meses, última importação
       contas/<conta>/<AAAA-MM>.json      lançamentos do extrato (OFX), já categorizados
       regras.json                       regras aprendidas deste cliente
       ofx/  anexos/                     arquivos originais e comprovantes
   Quem vê: administrador (operador CPUSIS) tudo; contabilidade só consulta os clientes dela;
   login de empresa vê só a própria empresa e responde as pendências.
   ====================================================================== */
var CAB_BPO = ['Contabilidade', 'Cliente', 'BPO ativo (S/N)', 'Início (AAAA-MM-DD)', 'Operador', 'Observação', 'Último OFX', 'Pendências abertas', 'Saldo nos bancos (R$)', 'Atualizado em', 'WhatsApp autorizados (separe por vírgula)'];

// Plano de contas padrão (comércio). g = grupo da DRE; fora = não entra na DRE (só no fluxo de caixa)
var PLANO_FIN = [
  { id: 'rec_vendas', nome: 'Vendas / recebimentos de clientes', g: 'Receitas' },
  { id: 'rec_cartao', nome: 'Recebimentos de cartão', g: 'Receitas' },
  { id: 'rec_pix', nome: 'PIX recebidos', g: 'Receitas' },
  { id: 'rec_boleto', nome: 'Boletos recebidos', g: 'Receitas' },
  { id: 'rec_deposito', nome: 'Depósitos em dinheiro', g: 'Receitas' },
  { id: 'rec_outras', nome: 'Outras receitas', g: 'Receitas' },
  { id: 'imp_impostos', nome: 'Impostos (DAS, ICMS, federais)', g: 'Impostos' },
  { id: 'cus_mercadorias', nome: 'Compras de mercadorias (revenda)', g: 'Custo das mercadorias' },
  { id: 'cus_frete', nome: 'Fretes sobre compras', g: 'Custo das mercadorias' },
  { id: 'des_folha', nome: 'Salários e encargos (FGTS, INSS)', g: 'Despesas com pessoal' },
  { id: 'des_prolabore', nome: 'Pró-labore', g: 'Despesas com pessoal' },
  { id: 'des_aluguel', nome: 'Aluguel e condomínio', g: 'Despesas operacionais' },
  { id: 'des_energia', nome: 'Energia elétrica', g: 'Despesas operacionais' },
  { id: 'des_agua', nome: 'Água e esgoto', g: 'Despesas operacionais' },
  { id: 'des_telefone', nome: 'Telefone e internet', g: 'Despesas operacionais' },
  { id: 'des_combustivel', nome: 'Combustível', g: 'Despesas operacionais' },
  { id: 'des_manutencao', nome: 'Manutenção e reparos', g: 'Despesas operacionais' },
  { id: 'des_material', nome: 'Material de uso e consumo', g: 'Despesas operacionais' },
  { id: 'des_sistemas', nome: 'Sistemas e software', g: 'Despesas operacionais' },
  { id: 'des_contabilidade', nome: 'Contabilidade e honorários', g: 'Despesas operacionais' },
  { id: 'des_marketing', nome: 'Marketing e propaganda', g: 'Despesas operacionais' },
  { id: 'des_outras', nome: 'Outras despesas', g: 'Despesas operacionais' },
  { id: 'fin_tarifas', nome: 'Tarifas bancárias', g: 'Despesas financeiras' },
  { id: 'fin_taxas_cartao', nome: 'Taxas de cartão', g: 'Despesas financeiras' },
  { id: 'fin_juros', nome: 'Juros e multas', g: 'Despesas financeiras' },
  { id: 'fin_iof', nome: 'IOF', g: 'Despesas financeiras' },
  { id: 'fin_rendimentos', nome: 'Rendimentos de aplicações', g: 'Receitas financeiras' },
  { id: 'nop_transf', nome: 'Transferência entre contas da empresa', g: 'Fora da DRE', fora: true },
  { id: 'nop_aplicacao', nome: 'Aplicação financeira', g: 'Fora da DRE', fora: true },
  { id: 'nop_resgate', nome: 'Resgate de aplicação', g: 'Fora da DRE', fora: true },
  { id: 'nop_emprestimo_in', nome: 'Empréstimo recebido', g: 'Fora da DRE', fora: true },
  { id: 'nop_emprestimo_out', nome: 'Pagamento de empréstimo', g: 'Fora da DRE', fora: true },
  { id: 'nop_retirada', nome: 'Retirada de sócios', g: 'Fora da DRE', fora: true },
  { id: 'nop_aporte', nome: 'Aporte de sócios', g: 'Fora da DRE', fora: true },
  { id: 'nop_ativo', nome: 'Compra de ativo imobilizado', g: 'Fora da DRE', fora: true }
];
// Regras padrão pelo texto do extrato (s: C = só entradas, D = só saídas, '' = as duas)
var REGRAS_FIN = [
  [/\bIOF\b/, 'fin_iof', 'D'],
  [/TARIFA|\bTAR\b|CESTA DE SERV|PACOTE DE SERV|PACOTE SERV|MANUT(ENCAO)? (DE )?CONTA|ANUIDADE|TX\.? ?MANUT|\bTAXA DE SERV/, 'fin_tarifas', 'D'],
  [/JUROS|MULTA|ENCARGO|\bMORA\b|ADIANT(AMENTO)? A DEPOSITANTE|\bCHEQUE ESPECIAL/, 'fin_juros', 'D'],
  [/RENDIMENTO|REND\.? APLIC|REMUNERACAO (DE )?APLIC|JUROS S\/ ?CAPITAL/, 'fin_rendimentos', 'C'],
  [/CIELO|REDE ?CARD|\bREDE\b|STONE|GETNET|PAGSEGURO|PAGBANK|SUMUP|SAFRAPAY|MERCADO ?PAGO|MERCADOPAGO|SIPAG|\bVERO\b|\bTON\b|BIN ?SERV|GLOBAL ?PAYMENTS|FISERV|CABAL|VISA ELECTRON|MASTERCARD|ELO SERV|ANTECIPACAO (DE )?RECEB/, 'rec_cartao', 'C'],
  [/SIMPLES NAC|\bDAS\b|RECEITA FED|\bDARF\b|SEFAZ|\bICMS\b|\bGNRE\b|\bIPVA\b|\bIPTU\b|PREFEITURA|\bDAE\b|TRIBUT/, 'imp_impostos', 'D'],
  [/\bFGTS\b|\bINSS\b|\bGPS\b|SALARIO|FOLHA (DE )?PAG|\bFERIAS\b|RESCISAO|13O SAL/, 'des_folha', 'D'],
  [/PRO ?LABORE/, 'des_prolabore', 'D'],
  [/ENERGISA|ELETROACRE|ELETROBRAS|ENERGIA|\bCEMIG\b|\bCOPEL\b|EQUATORIAL|NEOENERGIA|\bENEL\b|\bLIGHT\b|CELPA|COELBA/, 'des_energia', 'D'],
  [/SANEAMENTO|DEPASA|\bSAAE\b|SANEAGO|SABESP|AGUAS? (DE|DO)|CAERD|COSANPA/, 'des_agua', 'D'],
  [/\bVIVO\b|\bCLARO\b|\bTIM\b|TELEFONICA|\bOI\b|EMBRATEL|STARLINK|INTERNET|TELECOM|PROVEDOR/, 'des_telefone', 'D'],
  [/ALUGUEL|CONDOMINIO|LOCACAO DE IMOVEL/, 'des_aluguel', 'D'],
  [/\bPOSTO\b|COMBUST|SHELL|IPIRANGA|PETROBRAS|\bBR DISTRIB|AUTO POSTO/, 'des_combustivel', 'D'],
  [/HONORARIO|CONTABIL/, 'des_contabilidade', 'D'],
  [/APLICACAO|APLIC\.? ?(AUT|FINANC|CDB|RDB)|\bCDB\b|\bRDB\b|POUPANCA|INVEST(IMENTO)? AUT/, 'nop_aplicacao', 'D'],
  [/RESGATE|RESG\.? ?(AUT|APLIC|CDB|RDB)/, 'nop_resgate', 'C'],
  [/EMPRESTIMO|EMPREST|FINANCIAMENTO|CAPITAL DE GIRO|\bCCB\b/, 'nop_emprestimo_in', 'C'],
  [/EMPRESTIMO|EMPREST|FINANCIAMENTO|PARC(ELA)? (DE )?EMPR|CAPITAL DE GIRO|\bCCB\b|CONSORCIO/, 'nop_emprestimo_out', 'D'],
  [/MESMA TITULARIDADE|ENTRE CONTAS|TRANSF(ERENCIA)? (ENTRE|P\/ ?MESMA)|\bTEF\b/, 'nop_transf', ''],
  [/DEP(OSITO)?\.? ?(EM )?(DINHEIRO|ESPECIE)|DEP\.? ?CX|DEPOSITO ?(ONLINE|CAIXA|BALCAO|TERMINAL)|DEP ATM|DEPOSITO$/, 'rec_deposito', 'C'],
  [/COBRANCA|LIQ(UIDACAO)?\.? ?(DE )?(BOLETO|TITULO|COBR)|CRED(ITO)? ?COBR|BOLETO RECEB|TITULO RECEB/, 'rec_boleto', 'C'],
  [/PIX ?(RECEBIDO|REC|CRED|-? ?CREDITO|ENTRADA)|RECEBIMENTO PIX|CRED(ITO)? PIX|TRANSF(ERENCIA)? RECEBIDA|TED RECEBIDA|DOC RECEBIDO/, 'rec_pix', 'C']
];

function planoFin_() { var o = {}; PLANO_FIN.forEach(function (c) { o[c.id] = c; }); return o; }
function finTexto_(t) { return normal_(String(t || '')).replace(/[^A-Z0-9\/\.\- ]/g, ' ').replace(/\s+/g, ' ').trim(); }
// "PIX ENVIADO 12/11 JOAO DA SILVA 123456" -> "PIX ENVIADO JOAO DA SILVA" (chave das regras aprendidas)
function finChave_(t) { return finTexto_(t).replace(/\b\d+([\/\.\-]\d+)*\b/g, ' ').replace(/[\/\.\-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60); }

function finCategorizar_(tr, regras) {
  var txt = finTexto_(tr.desc), ch = finChave_(tr.desc), sinal = tr.valor < 0 ? 'D' : 'C';
  for (var i = 0; i < regras.length; i++) {   // regras deste cliente primeiro (aprendidas com o operador)
    var r = regras[i];
    if ((!r.sinal || r.sinal === sinal) && r.chave && (ch === r.chave || (r.chave.length >= 8 && ch.indexOf(r.chave) >= 0))) return { cat: r.cat, origem: 'regra' };
  }
  for (var j = 0; j < REGRAS_FIN.length; j++) {
    var p = REGRAS_FIN[j];
    if ((!p[2] || p[2] === sinal) && p[0].test(txt)) return { cat: p[1], origem: 'padrao' };
  }
  return { cat: '', origem: '' };
}

/* ---------- planilha "BPO" ---------- */
function abaBpo_(ss) {
  var a = ss.getSheetByName('BPO');
  if (a) return a;
  a = ss.insertSheet('BPO');
  a.getRange(1, 1, 1, CAB_BPO.length).setValues([CAB_BPO]).setFontWeight('bold').setBackground('#0f6b55').setFontColor('#ffffff');
  a.setFrozenRows(1); a.getRange('D:D').setNumberFormat('@');
  return a;
}
function bpoLinhas_() {
  var d = abaBpo_(planilha_()).getDataRange().getValues(), o = [];
  for (var i = 1; i < d.length; i++) {
    if (!String(d[i][0]).trim() || !String(d[i][1]).trim()) continue;
    var ini = d[i][3] instanceof Date ? Utilities.formatDate(d[i][3], Session.getScriptTimeZone(), 'yyyy-MM-dd') : String(d[i][3] || '').trim();
    o.push({ lin: i + 1, contabilidade: String(d[i][0]).trim(), cliente: String(d[i][1]).trim(), ativo: sn_(d[i][2], false), inicio: ini, operador: String(d[i][4] || ''),
      obs: String(d[i][5] || ''), ultimoOfx: d[i][6] instanceof Date ? d[i][6].toISOString() : '', pendencias: Number(d[i][7] || 0), saldo: Number(d[i][8] || 0),
      telefones: String(d[i][10] || '').split(/[,;\s]+/).map(foneNormal_).filter(String) });
  }
  return o;
}
function bpoDe_(contab, cliente) {
  return bpoLinhas_().filter(function (b) { return normal_(b.contabilidade) === normal_(contab) && normal_(b.cliente) === normal_(cliente); })[0] || null;
}
// o agente pergunta toda noite; ele manda o nome do cliente sem a subpasta ("COMERCIAL 59" vale para "COMERCIAL 59 / MATRIZ")
function bpoDoAgente_(contab, cliente) {
  var b = bpoLinhas_().filter(function (x) { return x.ativo && normal_(x.contabilidade) === normal_(contab) && normal_(x.cliente.split(' / ')[0]) === normal_(cliente); });
  if (!b.length) return { ativo: false };
  return { ativo: true, inicio: b.map(function (x) { return x.inicio; }).sort()[0] || '', empresas: b.map(function (x) { return { cliente: x.cliente, inicio: x.inicio }; }) };
}

/* ---------- acesso ---------- */
// nivel: 'ver' (contabilidade e empresa), 'responder' (empresa e operador), 'operar' (só operador)
function finAcesso_(token, contab, cliente, nivel) {
  var s = sessao_(token), adm = s.contabs.indexOf('*') >= 0;
  if (adm) return { s: s, operador: true };
  if (s.empresa) {
    if (normal_(s.empresa.contabilidade) !== normal_(contab) || normal_(s.empresa.cliente) !== normal_(cliente)) throw new Error('Sem acesso a esta empresa.');
    if (nivel === 'operar') throw new Error('Só o operador do BPO pode fazer isso.');
    return { s: s, empresa: true };
  }
  if (nivel !== 'ver' || !podeVer_(s, contab)) throw new Error('Sem acesso a esta empresa.');
  return { s: s, contabilidade: true };
}

/* ---------- Drive ---------- */
function finRaiz_() {
  var props = PropertiesService.getScriptProperties(), id = props.getProperty('FIN_ID');
  if (id) { try { var f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) { } }
  var p = filha_(filha_(pastaRaiz_(), PASTA_PORTAL), '_financeiro'); props.setProperty('FIN_ID', p.getId()); return p;
}
function finPasta_(contab, cliente) { return filha_(filha_(finRaiz_(), contab), cliente); }
function arqJson_(pasta, nome) { var it = pasta.getFilesByName(nome); while (it.hasNext()) { var f = it.next(); if (!f.isTrashed()) return f; } return null; }
function lerJson_(pasta, nome, padrao) { var f = arqJson_(pasta, nome); if (!f) return padrao; try { return JSON.parse(f.getBlob().getDataAsString('UTF-8')); } catch (e) { return padrao; } }
function gravarJson_(pasta, nome, obj) { var f = arqJson_(pasta, nome), t = JSON.stringify(obj); if (f) f.setContent(t); else pasta.createFile(nome, t, 'application/json'); }
function finIdConta_(c) { return [c.banco || 'banco', c.agencia || '0', c.conta || '0'].join('-').replace(/[^\w\-]/g, ''); }

var BANCOS_BR = { '001': 'Banco do Brasil', '003': 'Banco da Amazônia', '004': 'Banco do Nordeste', '033': 'Santander', '041': 'Banrisul', '070': 'BRB', '077': 'Inter', '104': 'Caixa',
  '136': 'Unicred', '197': 'Stone', '208': 'BTG Pactual', '212': 'Original', '237': 'Bradesco', '260': 'Nubank', '290': 'PagBank', '323': 'Mercado Pago', '336': 'C6 Bank',
  '341': 'Itaú', '380': 'PicPay', '403': 'Cora', '422': 'Safra', '748': 'Sicredi', '756': 'Sicoob', '085': 'Ailos', '133': 'Cresol', '274': 'Grafeno', '332': 'Acesso', '637': 'Sofisa' };

/* ---------- carteira (operador) ---------- */
function portalFinPlano(token) { sessao_(token); return { plano: PLANO_FIN, bancos: BANCOS_BR }; }

function portalFinCarteira(token) {
  var s = sessao_(token), adm = s.contabs.indexOf('*') >= 0;
  var L = bpoLinhas_().filter(function (b) { return adm || podeVer_(s, b.contabilidade); });
  var usu = abaUsuarios_(planilha_()).getDataRange().getValues(), logins = {};
  for (var i = 1; i < usu.length; i++) if (usu[i][7]) logins[normal_(String(usu[i][7]).replace(/\s*\|\s*/, '|'))] = String(usu[i][0]);
  L.forEach(function (b) { b.login = logins[normal_(b.contabilidade + '|' + b.cliente)] || ''; delete b.lin; });
  return { carteira: L, operador: adm, plano: PLANO_FIN };
}
function portalFinSalvarBpo(token, b) {
  admin_(token);
  var contab = String(b.contabilidade || '').trim(), cliente = String(b.cliente || '').trim();
  if (!contab || !cliente) throw new Error('Escolha a contabilidade e o cliente.');
  if (b.inicio && !/^\d{4}-\d{2}-\d{2}$/.test(b.inicio)) throw new Error('Data de início inválida.');
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var aba = abaBpo_(planilha_()), x = bpoDe_(contab, cliente), lin = x ? x.lin : Math.max(aba.getLastRow(), 1) + 1;
    aba.getRange(lin, 4).setNumberFormat('@');
    aba.getRange(lin, 1, 1, 6).setValues([[contab, cliente, b.ativo ? 'S' : 'N', b.inicio || '', String(b.operador || ''), String(b.obs || '')]]);
    if (b.telefones !== undefined) {
      if (!String(aba.getRange(1, 11).getValue())) aba.getRange(1, 11).setValue(CAB_BPO[10]).setFontWeight('bold').setBackground('#0f6b55').setFontColor('#ffffff');
      var fones = String(b.telefones || '').split(/[,;\n]+/).map(foneNormal_).filter(String);
      fones.forEach(function (f) { if (f.length < 12 || f.length > 13) throw new Error('Telefone inválido: ' + f + ' (use DDD + número, ex.: 68 99999-1234)'); });
      var outro = bpoLinhas_().filter(function (o) { return o.lin !== lin && o.telefones.some(function (t) { return fones.indexOf(t) >= 0; }); })[0];
      if (outro) throw new Error('Este telefone já está autorizado para ' + outro.cliente + '.');
      aba.getRange(lin, 11).setNumberFormat('@').setValue(fones.join(', '));
    }
  } finally { lock.releaseLock(); }
  return portalFinCarteira(token);
}
// cria/atualiza o login da empresa (vê só o financeiro dela)
function portalFinLoginEmpresa(token, u) {
  admin_(token);
  var login = String(u.login || '').trim().toLowerCase();
  if (!/^[a-z0-9._@-]{3,40}$/.test(login)) throw new Error('Login: use de 3 a 40 letras, números, ponto, hífen ou @ (sem espaço).');
  if (u.senha && String(u.senha).length < 6) throw new Error('A senha precisa ter pelo menos 6 caracteres.');
  var emp = String(u.contabilidade || '').trim() + ' | ' + String(u.cliente || '').trim();
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var aba = abaUsuarios_(planilha_()), d = aba.getDataRange().getValues(), lin = -1;
    if (!String(aba.getRange(1, 8).getValue())) aba.getRange(1, 8).setValue(CAB_USU[7]).setFontWeight('bold').setBackground('#0f6b55').setFontColor('#ffffff');
    for (var i = 1; i < d.length; i++) {
      var l = String(d[i][0]).trim().toLowerCase();
      if (l === login) { if (normal_(String(d[i][7] || '').replace(/\s*\|\s*/, '|')) !== normal_(emp.replace(/\s*\|\s*/, '|'))) throw new Error('Já existe o login "' + login + '" para outro uso.'); lin = i + 1; }
    }
    if (lin < 0 && !u.senha) throw new Error('Informe a senha do login novo.');
    if (lin < 0) lin = Math.max(aba.getLastRow(), 1) + 1;
    var hash = lin <= d.length ? String(d[lin - 1][4] || '') : '';
    if (u.senha) { var sal = Utilities.getUuid().replace(/-/g, '').slice(0, 16); hash = sal + '$' + hashSenha_(sal, String(u.senha)); }
    aba.getRange(lin, 1, 1, 8).setValues([[login, String(u.nome || login), '', '', hash, u.ativo === false ? 'N' : 'S', lin <= d.length ? d[lin - 1][6] : '', emp]]);
  } finally { lock.releaseLock(); }
  return portalFinCarteira(token);
}

/* ---------- dados de um cliente ---------- */
// mes = 'AAAA-MM' (vazio = o mais recente com extrato)
function portalFinCliente(token, contab, cliente, mes) {
  var ac = finAcesso_(token, contab, cliente, 'ver');
  var bpo = bpoDe_(contab, cliente);
  if (!bpo && !ac.operador) throw new Error('Esta empresa não está no BPO.');
  var pasta = finPasta_(contab, cliente), ind = lerJson_(pasta, 'indice.json', { contas: {}, meses: [] });
  var meses = (ind.meses || []).slice().sort().reverse();
  var hoje = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM');
  if (!mes || !/^\d{4}-\d{2}$/.test(mes)) mes = meses.indexOf(hoje) >= 0 ? hoje : (meses.filter(function (m) { return m <= hoje; })[0] || meses[0] || hoje);
  var contas = {};
  Object.keys(ind.contas || {}).forEach(function (id) {
    var pc = existente_(existente_(pasta, 'contas'), id);
    contas[id] = pc ? lerJson_(pc, mes + '.json', null) : null;
  });
  // pendências abertas de todos os meses (para a fila), sem carregar meses inteiros duas vezes
  var pend = [];
  meses.slice(0, 6).forEach(function (m) {
    Object.keys(ind.contas || {}).forEach(function (id) {
      var d = m === mes ? contas[id] : (function () { var pc = existente_(existente_(pasta, 'contas'), id); return pc ? lerJson_(pc, m + '.json', null) : null; })();
      (d && d.trans || []).forEach(function (t) { if (t.st && t.st !== 'ok') pend.push({ conta: id, mes: m, t: t }); });
    });
  });
  return { bpo: bpo ? { ativo: bpo.ativo, inicio: bpo.inicio, operador: bpo.operador } : null, indice: ind, meses: meses, mes: mes, contas: contas,
    pendencias: pend, regras: ac.operador ? lerJson_(pasta, 'regras.json', []) : [], plano: PLANO_FIN, papel: ac.operador ? 'operador' : (ac.empresa ? 'empresa' : 'contabilidade') };
}

/* ---------- importação do OFX (lido no navegador, conferido aqui) ---------- */
function portalFinImportar(token, contab, cliente, ofx) {
  finAcesso_(token, contab, cliente, 'operar');
  if (!ofx || !Array.isArray(ofx.trans)) throw new Error('Arquivo OFX sem lançamentos.');
  var conta = { banco: String(ofx.banco || '').replace(/\D/g, '').slice(-3).padStart(3, '0'), agencia: String(ofx.agencia || '').trim(), conta: String(ofx.conta || '').trim() };
  conta.nome = BANCOS_BR[conta.banco] || String(ofx.bancoNome || ('Banco ' + conta.banco));
  var id = finIdConta_(conta), pasta = finPasta_(contab, cliente), regras = lerJson_(pasta, 'regras.json', []);
  var lock = LockService.getScriptLock(); lock.waitLock(60000);
  var res = { conta: conta.nome + ' ag ' + conta.agencia + ' cc ' + conta.conta, novos: 0, repetidos: 0, pendentes: 0, meses: [] };
  try {
    try { if (ofx.texto) filha_(pasta, 'ofx').createFile(Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd_HHmm') + '_' + String(ofx.arquivo || 'extrato.ofx').replace(/[\\\/:*?"<>|]/g, '-'), String(ofx.texto), 'text/plain'); } catch (e) { }
    var porMes = {};
    ofx.trans.forEach(function (t, i) {
      var data = String(t.data || ''); if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return;
      var valor = Math.round(Number(t.valor) * 100) / 100; if (!isFinite(valor) || !valor) return;
      var tid = String(t.fitid || '').trim() || (data + '_' + valor + '_' + finChave_(t.desc).slice(0, 20) + '_' + i);
      (porMes[data.slice(0, 7)] = porMes[data.slice(0, 7)] || []).push({ id: tid, data: data, valor: valor, desc: String(t.desc || '').slice(0, 200), doc: String(t.doc || '').slice(0, 40) });
    });
    var pc = filha_(filha_(pasta, 'contas'), id);
    Object.keys(porMes).sort().forEach(function (m) {
      var d = lerJson_(pc, m + '.json', { conta: id, mes: m, trans: [] }), ja = {};
      d.trans.forEach(function (t) { ja[t.id] = 1; });
      porMes[m].forEach(function (t) {
        if (ja[t.id]) { res.repetidos++; return; }
        var c = finCategorizar_(t, regras);
        t.cat = c.cat; t.orig = c.origem; t.st = c.cat ? 'ok' : 'pend';
        if (t.valor < 0) { try { ligarComprovante_(pasta, t, id, m); } catch (e) { } }
        if (!c.cat) res.pendentes++;
        d.trans.push(t); ja[t.id] = 1; res.novos++;
      });
      d.trans.sort(function (a, b) { return a.data < b.data ? -1 : a.data > b.data ? 1 : 0; });
      gravarJson_(pc, m + '.json', d); res.meses.push(m);
    });
    try { gravarComprovantes_(pasta); } catch (e) { }
    var ind = lerJson_(pasta, 'indice.json', { contas: {}, meses: [] });
    var ci = ind.contas[id] || {}; ci.banco = conta.banco; ci.nome = conta.nome; ci.agencia = conta.agencia; ci.conta = conta.conta;
    if (ofx.saldo != null && ofx.dataSaldo && (!ci.dataSaldo || String(ofx.dataSaldo) >= ci.dataSaldo)) { ci.saldo = Number(ofx.saldo); ci.dataSaldo = String(ofx.dataSaldo); }
    ci.ultimaImportacao = new Date().toISOString(); ind.contas[id] = ci;
    res.meses.forEach(function (m) { if (ind.meses.indexOf(m) < 0) ind.meses.push(m); }); ind.meses.sort();
    ind.ultimoOfx = ci.ultimaImportacao;
    gravarJson_(pasta, 'indice.json', ind);
  } finally { lock.releaseLock(); }
  finAtualizarPlanilha_(contab, cliente);
  return res;
}

// conta pendências e saldo e grava na aba BPO (visão da carteira)
function finAtualizarPlanilha_(contab, cliente) {
  try {
    var pasta = finPasta_(contab, cliente), ind = lerJson_(pasta, 'indice.json', { contas: {}, meses: [] }), pend = 0, saldo = 0;
    Object.keys(ind.contas).forEach(function (id) {
      saldo += Number(ind.contas[id].saldo || 0);
      var pc = existente_(existente_(pasta, 'contas'), id);
      (ind.meses || []).slice(-6).forEach(function (m) { var d = pc ? lerJson_(pc, m + '.json', null) : null; (d && d.trans || []).forEach(function (t) { if (t.st && t.st !== 'ok') pend++; }); });
    });
    lerJson_(pasta, 'comprovantes.json', []).forEach(function (c) { if (c.st && c.st !== 'ok') pend++; });
    var x = bpoDe_(contab, cliente); if (!x) return;
    abaBpo_(planilha_()).getRange(x.lin, 7, 1, 4).setValues([[ind.ultimoOfx ? new Date(ind.ultimoOfx) : '', pend, Math.round(saldo * 100) / 100, new Date()]]);
  } catch (e) { }
}

function finAlterar_(contab, cliente, conta, mes, fn) {
  var pasta = finPasta_(contab, cliente), pc = existente_(existente_(pasta, 'contas'), conta);
  if (!pc) throw new Error('Conta não encontrada.');
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try { var d = lerJson_(pc, mes + '.json', null); if (!d) throw new Error('Mês não encontrado.'); var r = fn(d, pasta); gravarJson_(pc, mes + '.json', d); return r; }
  finally { lock.releaseLock(); }
}

// operador define a categoria; com "regra", vale para os próximos lançamentos parecidos (e os pendentes deste mês)
function portalFinCategorizar(token, contab, cliente, conta, mes, ids, cat, criarRegra) {
  finAcesso_(token, contab, cliente, 'operar');
  if (!planoFin_()[cat]) throw new Error('Categoria inválida.');
  ids = [].concat(ids || []);
  var n = finAlterar_(contab, cliente, conta, mes, function (d, pasta) {
    var alvo = d.trans.filter(function (t) { return ids.indexOf(t.id) >= 0; }), extra = 0;
    alvo.forEach(function (t) { t.cat = cat; t.orig = 'manual'; t.st = 'ok'; });
    if (criarRegra && alvo.length) {
      var regras = lerJson_(pasta, 'regras.json', []), ch = finChave_(alvo[0].desc), sinal = alvo[0].valor < 0 ? 'D' : 'C';
      if (ch.length >= 4) {
        regras = regras.filter(function (r) { return !(r.chave === ch && r.sinal === sinal); });
        regras.unshift({ chave: ch, sinal: sinal, cat: cat, criada: new Date().toISOString() });
        gravarJson_(pasta, 'regras.json', regras.slice(0, 500));
        d.trans.forEach(function (t) { if (t.st === 'pend' && finCategorizar_(t, regras).cat === cat && finCategorizar_(t, regras).origem === 'regra') { t.cat = cat; t.orig = 'regra'; t.st = 'ok'; extra++; } });
      }
    }
    return alvo.length + extra;
  });
  finAtualizarPlanilha_(contab, cliente);
  return { ok: true, alterados: n };
}
// operador pede para a empresa justificar
function portalFinSolicitar(token, contab, cliente, conta, mes, ids, pergunta) {
  finAcesso_(token, contab, cliente, 'operar');
  ids = [].concat(ids || []);
  finAlterar_(contab, cliente, conta, mes, function (d) {
    d.trans.forEach(function (t) { if (ids.indexOf(t.id) >= 0 && t.st !== 'ok') { t.st = 'cliente'; t.pergunta = String(pergunta || '').slice(0, 300); } });
  });
  return { ok: true };
}
// empresa (ou operador) responde; anexo = { nome, tipo, base64 } até 5 MB
function portalFinJustificar(token, contab, cliente, conta, mes, id, texto, anexo) {
  var ac = finAcesso_(token, contab, cliente, 'responder');
  if (!String(texto || '').trim() && !anexo) throw new Error('Escreva a justificativa ou anexe o comprovante.');
  var anexoId = '';
  if (anexo && anexo.base64) {
    var bytes = Utilities.base64Decode(anexo.base64);
    if (bytes.length > 5 * 1024 * 1024) throw new Error('O comprovante pode ter no máximo 5 MB.');
    var nome = mes + '_' + String(id).replace(/[^\w\-]/g, '').slice(0, 30) + '_' + String(anexo.nome || 'comprovante').replace(/[\\\/:*?"<>|]/g, '-');
    anexoId = filha_(finPasta_(contab, cliente), 'anexos').createFile(Utilities.newBlob(bytes, anexo.tipo || 'application/octet-stream', nome)).getId();
  }
  finAlterar_(contab, cliente, conta, mes, function (d) {
    var t = d.trans.filter(function (x) { return x.id === id; })[0]; if (!t) throw new Error('Lançamento não encontrado.');
    t.just = { texto: String(texto || '').slice(0, 1000), anexo: anexoId || (t.just && t.just.anexo) || '', anexoNome: anexo ? String(anexo.nome || '') : ((t.just && t.just.anexoNome) || ''), quem: ac.s.nome, quando: new Date().toISOString() };
    if (t.st !== 'ok') t.st = 'just';
  });
  finAtualizarPlanilha_(contab, cliente);
  return { ok: true };
}
function portalFinAnexo(token, contab, cliente, anexoId) {
  finAcesso_(token, contab, cliente, 'ver');
  var f = DriveApp.getFileById(anexoId), pai = f.getParents();
  var anx = filha_(finPasta_(contab, cliente), 'anexos'), ids = [anx.getId(), filha_(anx, 'comprovantes').getId()], ok = false;
  while (pai.hasNext()) { if (ids.indexOf(pai.next().getId()) >= 0) ok = true; }
  if (!ok) throw new Error('Arquivo não pertence a esta empresa.');
  var b = f.getBlob(); return { nome: f.getName(), tipo: b.getContentType(), base64: Utilities.base64Encode(b.getBytes()) };
}
function portalFinRemoverRegra(token, contab, cliente, chave, sinal) {
  finAcesso_(token, contab, cliente, 'operar');
  var pasta = finPasta_(contab, cliente), regras = lerJson_(pasta, 'regras.json', []);
  gravarJson_(pasta, 'regras.json', regras.filter(function (r) { return !(r.chave === chave && r.sinal === sinal); }));
  return { ok: true };
}


/* ======================================================================
   MONITOR DOS SERVIDORES + COMANDOS DO PORTAL + ACESSO REMOTO (agente 1.7+)
   A cada 10 min o agente manda: online, discos (espaço, saúde, temperatura), memória, MySQL, ID do RustDesk.
   Na resposta recebe os comandos pendentes (aba "Comandos") e se o acesso remoto está ligado.
   Comandos são uma lista fechada: nada de comando livre.
   ====================================================================== */
var CAB_CMD = ['ID', 'Pedido em', 'Contabilidade', 'Cliente', 'Comando', 'Detalhe', 'Quem pediu', 'Situação', 'Resultado', 'Concluído em'];
var COMANDOS_OK = { reiniciar_mysql: 'Reiniciar o MySQL', backup_agora: 'Fazer backup agora', reenviar_mes: 'Reenviar os XML de um mês', atualizar_agente: 'Rodar o agente agora (atualiza)', enviar_log: 'Mandar o log do agente', info: 'Informações do sistema' };

function abaComandos_(ss) {
  var a = ss.getSheetByName('Comandos');
  if (a) return a;
  a = ss.insertSheet('Comandos');
  a.getRange(1, 1, 1, CAB_CMD.length).setValues([CAB_CMD]).setFontWeight('bold').setBackground('#0f6b55').setFontColor('#ffffff');
  a.setFrozenRows(1); a.getRange('F:F').setNumberFormat('@');
  return a;
}
function cabSrv_(aba) {
  if (String(aba.getRange(1, 18).getValue())) return;
  aba.getRange(1, 18, 1, CAB_SRV.length - 17).setValues([CAB_SRV.slice(17)]).setFontWeight('bold').setBackground('#0f6b55').setFontColor('#ffffff');
}

function monitor_(req) {
  obrigatorios_(req, ['contabilidade', 'cliente']);
  var ss = planilha_(), comandos = [], ativo = false;
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var x = linhaServidor_(req.contabilidade, req.cliente);
    cabSrv_(x.aba);
    x.aba.getRange(x.lin, 3, 1, 2).setValues([[req.maquina || '', txt_(req.versao)]]);
    var mon = JSON.stringify(req.sistema || {}); if (mon.length > 45000) mon = mon.slice(0, 45000);
    x.aba.getRange(x.lin, 18, 1, 2).setValues([[new Date(), mon]]);
    x.aba.getRange(x.lin, 18).setNumberFormat('dd/MM/yyyy HH:mm');
    if (req.remoto && req.remoto.id) x.aba.getRange(x.lin, 21).setValue("'" + String(req.remoto.id));
    if (req.remoto && req.remoto.senha) x.aba.getRange(x.lin, 22).setValue(String(req.remoto.senha));
    ativo = sn_(x.linha[19], false);
    // comandos pendentes deste cliente
    var aba = abaComandos_(ss), d = aba.getDataRange().getValues();
    for (var i = 1; i < d.length; i++) {
      if (String(d[i][7]) !== 'pendente') continue;
      if (normal_(d[i][2]) !== normal_(req.contabilidade) || normal_(d[i][3]) !== normal_(req.cliente)) continue;
      comandos.push({ id: String(d[i][0]), cmd: String(d[i][4]), args: String(d[i][5] || '') });
      aba.getRange(i + 1, 8).setValue('enviado');
    }
  } finally { lock.releaseLock(); }
  return { ok: true, comandos: comandos, remoto: { ativo: ativo, servidor: String(PropertiesService.getScriptProperties().getProperty('RUSTDESK_CONFIG') || '') } };
}
function comandoResultado_(req) {
  obrigatorios_(req, ['id']);
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var aba = abaComandos_(planilha_()), d = aba.getDataRange().getValues();
    for (var i = 1; i < d.length; i++) {
      if (String(d[i][0]) !== String(req.id)) continue;
      aba.getRange(i + 1, 8, 1, 3).setValues([[req.ok ? 'ok' : 'erro', String(req.saida || '').slice(0, 45000), new Date()]]);
      break;
    }
  } finally { lock.releaseLock(); }
  return { ok: true };
}
function portalComando(token, contab, cliente, cmd, args) {
  var s = admin_(token);
  if (!COMANDOS_OK[cmd]) throw new Error('Comando não permitido.');
  if (cmd === 'reenviar_mes' && !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(args || ''))) throw new Error('Informe o mês no formato AAAA-MM.');
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var aba = abaComandos_(planilha_()), lin = Math.max(aba.getLastRow(), 1) + 1;
    aba.getRange(lin, 6).setNumberFormat('@');
    aba.getRange(lin, 1, 1, 8).setValues([['c' + Date.now().toString(36) + Math.floor(Math.random() * 1e4), new Date(), contab, cliente, cmd, String(args || ''), s.login, 'pendente']]);
  } finally { lock.releaseLock(); }
  logAcesso_(s.login, 'comando', contab + ' / ' + cliente + ': ' + cmd + (args ? ' ' + args : ''));
  return portalServidores(token);
}

/* ======================================================================
   COMPROVANTES (BPO): chegam pelo WhatsApp ou pelo portal, a IA lê (PDF ou imagem),
   o sistema categoriza, liga ao lançamento do extrato (OFX) e o que não entende vai para o operador.
   A baixa é só no Farol (nunca no LC).
   Propriedades do script (Configurações do projeto > Propriedades):
     ANTHROPIC_KEY      chave da API do Claude (leitura dos comprovantes)
     ANTHROPIC_MODELO   opcional (padrão claude-haiku-5-5)
     WA_TOKEN, WA_PHONE_ID, WA_SEGREDO, WA_VERSAO   WhatsApp oficial (Meta) + ponte
   ====================================================================== */
function foneNormal_(f) {
  var d = String(f || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.length === 10 || d.length === 11) d = '55' + d;               // DDD + número
  if (d.length === 12 && /^55\d{2}[6-9]/.test(d)) d = d.slice(0, 4) + '9' + d.slice(4);   // celular sem o 9
  return d;
}
function bpoPorFone_(fone) {
  var f = foneNormal_(fone);
  return bpoLinhas_().filter(function (b) { return b.ativo && b.telefones.indexOf(f) >= 0; })[0] || null;
}

function lerComprovanteIA_(b64, mime, texto) {
  var props = PropertiesService.getScriptProperties(), key = props.getProperty('ANTHROPIC_KEY');
  if (!key) return { ok: false, motivo: 'leitura automática desligada (falta a chave da IA)' };
  mime = String(mime || '').toLowerCase();
  var bloco;
  if (/pdf/.test(mime)) bloco = { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64 } };
  else if (/image\/(jpe?g|png|gif|webp)/.test(mime)) bloco = { type: 'image', source: { type: 'base64', media_type: mime.replace('jpg', 'jpeg'), data: b64 } };
  else return { ok: false, motivo: 'formato não suportado (' + mime + ')' };
  var cats = PLANO_FIN.map(function (c) { return c.id + ' = ' + c.nome; }).join('\n');
  var pedido = 'Você lê comprovantes de pagamento de empresas brasileiras (PIX, boleto, TED, cartão, DAS, guias).\n' +
    (texto ? 'Mensagem que o cliente mandou junto: "' + String(texto).slice(0, 500) + '"\n' : '') +
    'Responda SOMENTE com um JSON, sem texto antes ou depois, com estes campos:\n' +
    '{"tipo_documento":"comprovante|boleto|nota|outro","entrada":false,"valor":0.00,"data":"AAAA-MM-DD","hora":"HH:MM","forma":"PIX|BOLETO|TED|DOC|TRANSFERENCIA|CARTAO|DINHEIRO|DEBITO_AUTOMATICO|OUTRO",' +
    '"pagador":"","recebedor":"","documento_recebedor":"","banco":"","observacao":"","codigo_barras":"","descricao":"","categoria":"","confianca":0.0}\n' +
    '- entrada = true só se o documento for de dinheiro RECEBIDO pela empresa.\n' +
    '- observacao = o texto de descrição/mensagem escrito no próprio comprovante, se houver.\n' +
    '- descricao = uma frase curta dizendo o que foi o pagamento.\n' +
    '- categoria = um dos códigos abaixo, só se tiver segurança pelo recebedor, observação, código de barras ou mensagem; senão "".\n' + cats + '\n' +
    '- confianca de 0 a 1. Campos que não aparecem: "" ou 0.';
  var r = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    payload: JSON.stringify({ model: props.getProperty('ANTHROPIC_MODELO') || 'claude-haiku-5-5', max_tokens: 700, messages: [{ role: 'user', content: [bloco, { type: 'text', text: pedido }] }] })
  });
  if (r.getResponseCode() !== 200) return { ok: false, motivo: 'IA respondeu ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 200) };
  try {
    var txt = (JSON.parse(r.getContentText()).content || []).map(function (c) { return c.text || ''; }).join('');
    var d = JSON.parse((txt.match(/\{[\s\S]*\}/) || ['{}'])[0]);
    d.valor = Math.abs(Number(String(d.valor).replace(',', '.')) || 0);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d.data || ''))) d.data = '';
    return { ok: true, dados: d };
  } catch (e) { return { ok: false, motivo: 'não entendi a resposta da IA' }; }
}

// categoria do comprovante: regra aprendida > sugestão da IA > regras gerais
function categoriaComprovante_(c, regras) {
  var desc = [c.recebedor, c.obs, c.descricao, c.texto].filter(String).join(' ');
  var r = finCategorizar_({ desc: desc, valor: c.entrada ? c.valor : -c.valor }, regras);
  if (r.origem === 'regra') return { cat: r.cat, origem: 'regra' };
  if (c.catIA && planoFin_()[c.catIA]) return { cat: c.catIA, origem: 'ia' };
  if (r.cat) return { cat: r.cat, origem: 'padrao' };
  if (/^8\d{2}[0-9]/.test(String(c.codigoBarras || '').replace(/\D/g, ''))) {   // boletos de concessionária/tributo começam com 8
    var seg = String(c.codigoBarras).replace(/\D/g, '').charAt(1);
    if (seg === '1') return { cat: 'imp_impostos', origem: 'padrao' };
  }
  return { cat: '', origem: '' };
}

// cache por execução: comprovantes de um cliente (usado na importação do OFX)
var COMP_CACHE_ = {};
function comprovantesDe_(pasta) { var k = pasta.getId(); if (!COMP_CACHE_[k]) COMP_CACHE_[k] = { lista: lerJson_(pasta, 'comprovantes.json', []), mudou: false }; return COMP_CACHE_[k]; }
function gravarComprovantes_(pasta) { var c = COMP_CACHE_[pasta.getId()]; if (c && c.mudou) { gravarJson_(pasta, 'comprovantes.json', c.lista.slice(-3000)); c.mudou = false; } }
function diasEntre_(a, b) { return Math.abs((Date.parse(a + 'T12:00:00Z') - Date.parse(b + 'T12:00:00Z')) / 864e5); }

// lançamento do extrato novo: procura comprovante do mesmo valor (até 3 dias de diferença) e usa a categoria dele
function ligarComprovante_(pasta, t, conta, mes) {
  var C = comprovantesDe_(pasta);
  var c = C.lista.filter(function (x) { return !x.conciliado && !x.entrada === (t.valor < 0) && x.valor && Math.abs(x.valor - Math.abs(t.valor)) < 0.005 && (!x.data || diasEntre_(x.data, t.data) <= 3); })[0];
  if (!c) return;
  c.conciliado = { conta: conta, mes: mes, id: t.id, data: t.data }; C.mudou = true;
  t.comprovante = c.id;
  if (c.cat) { t.cat = c.cat; t.orig = 'comprovante'; t.st = 'ok'; }
  if (c.texto || c.descricao) t.just = { texto: c.texto || c.descricao, anexo: c.arquivoId, anexoNome: c.arquivoNome, quem: c.de || 'comprovante', quando: c.recebidoEm };
}
// comprovante novo: procura lançamento do extrato já importado (mesmo valor, até 3 dias)
function conciliarComprovante_(pasta, c) {
  if (!c.valor || !c.data) return null;
  var ind = lerJson_(pasta, 'indice.json', { contas: {}, meses: [] }), m0 = c.data.slice(0, 7), achou = null;
  var meses = (ind.meses || []).filter(function (m) { return Math.abs((Date.parse(m + '-01') - Date.parse(m0 + '-01')) / 864e5) <= 40; });
  Object.keys(ind.contas || {}).some(function (id) {
    var pc = existente_(existente_(pasta, 'contas'), id); if (!pc) return false;
    return meses.some(function (m) {
      var d = lerJson_(pc, m + '.json', null); if (!d) return false;
      var t = d.trans.filter(function (x) { return !x.comprovante && (x.valor < 0) === !c.entrada && Math.abs(Math.abs(x.valor) - c.valor) < 0.005 && diasEntre_(x.data, c.data) <= 3; })[0];
      if (!t) return false;
      t.comprovante = c.id;
      if (c.cat && (t.st !== 'ok' || t.orig !== 'manual')) { t.cat = c.cat; t.orig = 'comprovante'; t.st = 'ok'; }
      if (!t.just && (c.texto || c.descricao)) t.just = { texto: c.texto || c.descricao, anexo: c.arquivoId, anexoNome: c.arquivoNome, quem: c.de || 'comprovante', quando: c.recebidoEm };
      gravarJson_(pc, m + '.json', d);
      achou = { conta: id, mes: m, id: t.id, data: t.data };
      return true;
    });
  });
  return achou;
}

// núcleo: recebe o arquivo, lê, categoriza, concilia e devolve a mensagem de resposta
function novoComprovante_(contab, cliente, arq, texto, origem, de) {
  if (!arq || !arq.base64) throw new Error('Envie o comprovante (foto ou PDF).');
  var bytes = Utilities.base64Decode(arq.base64);
  if (bytes.length > 8 * 1024 * 1024) throw new Error('Arquivo grande demais (máximo 8 MB).');
  var pasta = finPasta_(contab, cliente), agora = new Date();
  var id = 'cp' + agora.getTime().toString(36) + Math.floor(Math.random() * 1e3);
  var nome = Utilities.formatDate(agora, Session.getScriptTimeZone(), 'yyyy-MM-dd_HHmm') + '_' + id + '_' + String(arq.nome || 'comprovante').replace(/[\\\/:*?"<>|]/g, '-').slice(-60);
  var f = filha_(filha_(pasta, 'anexos'), 'comprovantes').createFile(Utilities.newBlob(bytes, arq.tipo || 'application/octet-stream', nome));
  var leitura = lerComprovanteIA_(arq.base64, arq.tipo, texto);
  var d = leitura.ok ? leitura.dados : {};
  var c = { id: id, recebidoEm: agora.toISOString(), origem: origem, de: de || '', arquivoId: f.getId(), arquivoNome: nome, tipoArquivo: arq.tipo || '',
    texto: String(texto || '').slice(0, 500), lido: !!leitura.ok, motivo: leitura.ok ? '' : leitura.motivo,
    valor: Number(d.valor || 0), data: d.data || '', hora: d.hora || '', forma: d.forma || '', recebedor: d.recebedor || '', docRecebedor: d.documento_recebedor || '',
    banco: d.banco || '', obs: d.observacao || '', codigoBarras: d.codigo_barras || '', descricao: d.descricao || '', catIA: d.categoria || '', confianca: Number(d.confianca || 0),
    entrada: d.entrada === true, tipoDoc: d.tipo_documento || '' };
  var cat = categoriaComprovante_(c, lerJson_(pasta, 'regras.json', []));
  c.cat = cat.cat; c.origemCat = cat.origem;
  c.st = !c.lido ? 'ler' : (c.cat ? 'ok' : 'pend');
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    try { c.conciliado = conciliarComprovante_(pasta, c); } catch (e) { }
    var lista = lerJson_(pasta, 'comprovantes.json', []); lista.push(c); gravarJson_(pasta, 'comprovantes.json', lista.slice(-3000));
  } finally { lock.releaseLock(); }
  finAtualizarPlanilha_(contab, cliente);
  return { comprovante: c, msg: msgComprovante_(c, cliente) };
}
function msgComprovante_(c, cliente) {
  var brl = function (v) { return 'R$ ' + Number(v || 0).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.'); };
  var dt = c.data ? c.data.slice(8, 10) + '/' + c.data.slice(5, 7) + '/' + c.data.slice(0, 4) : '';
  if (!c.lido) return '📎 Recebido! Nossa equipe vai conferir e lançar este comprovante. (' + cliente + ')';
  var linha = brl(c.valor) + (c.recebedor ? ' · ' + c.recebedor : '') + (c.forma ? ' · ' + c.forma : '') + (dt ? ' · ' + dt : '');
  if (c.cat) return '✅ Recebido e lançado – ' + cliente + '\n' + linha + '\nCategoria: ' + (planoFin_()[c.cat] || {}).nome;
  return '⚠️ Recebido – ' + cliente + '\n' + linha + '\nNão consegui identificar o que foi este pagamento. Responda esta mensagem com uma frase explicando (ex.: compra de material de limpeza).';
}

/* ---------- portal ---------- */
function portalFinComprovante(token, contab, cliente, arq, texto) {
  var ac = finAcesso_(token, contab, cliente, 'responder');
  return novoComprovante_(contab, cliente, arq, texto, 'portal', ac.s.nome);
}
function portalFinComprovantes(token, contab, cliente) {
  finAcesso_(token, contab, cliente, 'ver');
  var l = lerJson_(finPasta_(contab, cliente), 'comprovantes.json', []);
  return { comprovantes: l.slice(-400).reverse(), iaLigada: !!PropertiesService.getScriptProperties().getProperty('ANTHROPIC_KEY') };
}
// operador corrige o que a IA leu (ou preenche quando ela não leu) e pode ensinar a regra
function portalFinCorrigirComprovante(token, contab, cliente, id, campos, criarRegra) {
  finAcesso_(token, contab, cliente, 'operar');
  var pasta = finPasta_(contab, cliente), res = null;
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var lista = lerJson_(pasta, 'comprovantes.json', []), c = lista.filter(function (x) { return x.id === id; })[0];
    if (!c) throw new Error('Comprovante não encontrado.');
    if (campos.valor !== undefined) c.valor = Math.abs(Number(String(campos.valor).replace(',', '.')) || 0);
    if (campos.data !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(campos.data)) c.data = campos.data;
    ['recebedor', 'forma', 'descricao'].forEach(function (k) { if (campos[k] !== undefined) c[k] = String(campos[k]).slice(0, 200); });
    if (campos.cat !== undefined) { if (campos.cat && !planoFin_()[campos.cat]) throw new Error('Categoria inválida.'); c.cat = campos.cat; c.origemCat = 'manual'; }
    c.lido = true; c.st = c.cat ? 'ok' : 'pend';
    if (criarRegra && c.cat && c.recebedor) {
      var regras = lerJson_(pasta, 'regras.json', []), ch = finChave_(c.recebedor);
      if (ch.length >= 4) { regras = regras.filter(function (r) { return !(r.chave === ch && r.sinal === 'D'); }); regras.unshift({ chave: ch, sinal: c.entrada ? 'C' : 'D', cat: c.cat, criada: new Date().toISOString() }); gravarJson_(pasta, 'regras.json', regras.slice(0, 500)); }
    }
    if (!c.conciliado) { try { c.conciliado = conciliarComprovante_(pasta, c); } catch (e) { } }
    else if (c.cat) {   // já ligado: leva a categoria para o lançamento do extrato
      var pc = existente_(existente_(pasta, 'contas'), c.conciliado.conta), d = pc && lerJson_(pc, c.conciliado.mes + '.json', null);
      if (d) { d.trans.forEach(function (t) { if (t.id === c.conciliado.id && t.orig !== 'manual') { t.cat = c.cat; t.orig = 'comprovante'; t.st = 'ok'; } }); gravarJson_(pc, c.conciliado.mes + '.json', d); }
    }
    gravarJson_(pasta, 'comprovantes.json', lista); res = c;
  } finally { lock.releaseLock(); }
  finAtualizarPlanilha_(contab, cliente);
  return { comprovante: res };
}

/* ---------- WhatsApp (API oficial da Meta, via ponte) ---------- */
// a ponte (supabase/functions/whatsapp) recebe da Meta e repassa: { acao:'whatsapp', segredo, de, nome, tipo, texto, mediaId, mime, arquivo }
function whatsapp_(req) {
  var props = PropertiesService.getScriptProperties(), seg = props.getProperty('WA_SEGREDO');
  if (!seg || req.segredo !== seg) return { ok: false, erro: 'não autorizado' };
  var b = bpoPorFone_(req.de);
  if (!b) return { ok: true, ignorado: 'número não autorizado' };   // números fora da lista: não responde nada
  var cache = CacheService.getScriptCache(), chUlt = 'wa_ult_' + foneNormal_(req.de), resposta = '';
  if (req.mediaId) {
    var arq = waBaixarMidia_(req.mediaId, req.mime, req.arquivo);
    var r = novoComprovante_(b.contabilidade, b.cliente, arq, req.texto || '', 'whatsapp', foneNormal_(req.de) + (req.nome ? ' (' + req.nome + ')' : ''));
    cache.put(chUlt, r.comprovante.id, 1800);
    resposta = r.msg;
  } else {
    var ult = cache.get(chUlt), txt = String(req.texto || '').trim();
    if (ult && txt) {   // texto logo depois de um comprovante = explicação dele
      var pasta = finPasta_(b.contabilidade, b.cliente), lista = lerJson_(pasta, 'comprovantes.json', []), c = lista.filter(function (x) { return x.id === ult; })[0];
      if (c) {
        c.texto = (c.texto ? c.texto + ' | ' : '') + txt.slice(0, 300);
        if (!c.cat) { var cat = categoriaComprovante_(c, lerJson_(pasta, 'regras.json', [])); if (cat.cat) { c.cat = cat.cat; c.origemCat = cat.origem; c.st = 'ok'; } else c.st = c.lido ? 'just' : 'ler'; }
        gravarJson_(pasta, 'comprovantes.json', lista);
        resposta = c.cat ? '✅ Anotado e lançado como: ' + planoFin_()[c.cat].nome : '📝 Anotado! Nossa equipe vai lançar com essa explicação.';
      }
    }
    if (!resposta) resposta = 'Olá! Este é o número do BPO financeiro da CPUSIS (' + b.cliente + '). Envie aqui a foto ou o PDF do comprovante de pagamento, de preferência dizendo o que foi.';
  }
  try { waEnviar_(req.de, resposta); } catch (e) { }
  return { ok: true, resposta: resposta };
}
function waVersao_() { return PropertiesService.getScriptProperties().getProperty('WA_VERSAO') || 'v24.0'; }
function waBaixarMidia_(mediaId, mime, nome) {
  var tk = PropertiesService.getScriptProperties().getProperty('WA_TOKEN');
  if (!tk) throw new Error('WhatsApp não configurado (falta WA_TOKEN).');
  var info = JSON.parse(UrlFetchApp.fetch('https://graph.facebook.com/' + waVersao_() + '/' + encodeURIComponent(mediaId), { headers: { Authorization: 'Bearer ' + tk } }).getContentText());
  var blob = UrlFetchApp.fetch(info.url, { headers: { Authorization: 'Bearer ' + tk } }).getBlob();
  return { nome: nome || ('whatsapp.' + (/pdf/.test(mime || info.mime_type) ? 'pdf' : 'jpg')), tipo: mime || info.mime_type || blob.getContentType(), base64: Utilities.base64Encode(blob.getBytes()) };
}
function waEnviar_(para, texto) {
  var p = PropertiesService.getScriptProperties(), tk = p.getProperty('WA_TOKEN'), fid = p.getProperty('WA_PHONE_ID');
  if (!tk || !fid) return;
  UrlFetchApp.fetch('https://graph.facebook.com/' + waVersao_() + '/' + fid + '/messages', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + tk },
    payload: JSON.stringify({ messaging_product: 'whatsapp', to: String(para).replace(/\D/g, ''), type: 'text', text: { body: String(texto).slice(0, 4000) } })
  });
}

/* ======================================================================
   BANCO DE DADOS (Supabase) — o portal passa a ler daqui
   O receptor continua dono dos arquivos (Drive) e da planilha; a cada 15 min (e logo depois
   de cada mudança nas Configurações) ele espelha no banco: usuários, regimes, aparência,
   painel de envios, histórico e os resumos de cada mês (com os indicadores já calculados).
   Pedidos do portal que mexem no Drive chegam pelo banco com acao 'portalInterno'.
   ====================================================================== */
var DB_URL_PADRAO = 'https://cidvuirvojpsmukfxpll.supabase.co/functions/v1/farol';
// ---------------------------------------------------------------- cópia de segurança do banco (todas as noites)
// Guarda numa pasta PRIVADA do Meu Drive (fora da pasta dos XML) o financeiro do BPO e as configurações,
// que só existem no banco. Mantém os últimos 30 dias. Roda uma vez por noite, entre 1h e 5h.
var BACKUP_BANCO_PASTA = '_FAROL_BACKUP_BANCO (privado)', BACKUP_BANCO_DIAS = 30;
function BACKUP_BANCO_NOITE_() {
  var props = PropertiesService.getScriptProperties(), agora = new Date(), fuso = Session.getScriptTimeZone();
  var hora = Number(Utilities.formatDate(agora, fuso, 'H')), dia = Utilities.formatDate(agora, fuso, 'yyyy-MM-dd');
  if (hora < 1 || hora >= 5 || props.getProperty('BACKUP_BANCO_DIA') === dia) return;
  BACKUP_BANCO();
}
// Pode rodar pelo editor para fazer a cópia na hora
function BACKUP_BANCO() {
  var props = PropertiesService.getScriptProperties(), fuso = Session.getScriptTimeZone(), agora = new Date();
  var url = dbUrl_().replace(/\/farol$/, '/backup');
  var r = UrlFetchApp.fetch(url, { method: 'post', contentType: 'application/json', muteHttpExceptions: true, payload: JSON.stringify({ senha: segredo_('SENHA') }) });
  var txt = r.getContentText('UTF-8'), j = {};
  try { j = JSON.parse(txt); } catch (e) { }
  if (r.getResponseCode() !== 200 || !j.ok || !j.tabelas) throw new Error('backup: ' + (j.erro || ('HTTP ' + r.getResponseCode())));
  var pasta = pastaBackupBanco_();
  var nome = 'banco_' + Utilities.formatDate(agora, fuso, 'yyyy-MM-dd_HHmm') + '.json';
  var gz = Utilities.gzip(Utilities.newBlob(txt, 'application/json', nome), nome + '.gz');
  var arq = pasta.createFile(gz);
  try { arq.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE); } catch (e) { }
  // apaga as cópias mais antigas que 30 dias (só as deste tipo, nesta pasta)
  var limite = agora.getTime() - BACKUP_BANCO_DIAS * 864e5, it = pasta.getFiles(), apagados = 0;
  while (it.hasNext()) { var f = it.next(); if (/^banco_.*\.json\.gz$/.test(f.getName()) && f.getDateCreated().getTime() < limite) { f.setTrashed(true); apagados++; } }
  var info = { em: agora.toISOString(), arquivo: nome + '.gz', bytes: gz.getBytes().length, contagem: j.contagem, apagados: apagados };
  props.setProperty('BACKUP_BANCO_DIA', Utilities.formatDate(agora, fuso, 'yyyy-MM-dd'));
  props.setProperty('BACKUP_BANCO_ULTIMO', JSON.stringify(info));
  Logger.log('Backup do banco: ' + JSON.stringify(info) + '  pasta: ' + pasta.getUrl());
  return info;
}
function pastaBackupBanco_() {
  var props = PropertiesService.getScriptProperties(), id = props.getProperty('BACKUP_BANCO_PASTA_ID'), pasta = null;
  if (id) { try { pasta = DriveApp.getFolderById(id); if (pasta.isTrashed()) pasta = null; } catch (e) { pasta = null; } }
  if (!pasta) {
    var it = DriveApp.getRootFolder().getFoldersByName(BACKUP_BANCO_PASTA);
    pasta = it.hasNext() ? it.next() : DriveApp.getRootFolder().createFolder(BACKUP_BANCO_PASTA);
    props.setProperty('BACKUP_BANCO_PASTA_ID', pasta.getId());
  }
  try { pasta.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE); } catch (e) { }
  return pasta;
}

function dbUrl_() { return PropertiesService.getScriptProperties().getProperty('FAROL_DB_URL') || DB_URL_PADRAO; }
function dbEnviar_(itens) {
  var r = UrlFetchApp.fetch(dbUrl_(), { method: 'post', contentType: 'text/plain;charset=utf-8', muteHttpExceptions: true,
    payload: JSON.stringify({ acao: 'sync', senha: segredo_('SENHA'), itens: itens }) });
  var j = {}; try { j = JSON.parse(r.getContentText()); } catch (e) { }
  if (r.getResponseCode() !== 200 || !j.ok) throw new Error('banco: ' + (j.erro || ('HTTP ' + r.getResponseCode())));
  return j;
}
function dataIso_(v) { return v instanceof Date && !isNaN(v) ? v.toISOString() : null; }

// pedido do portal repassado pelo banco: a sessão já foi conferida lá
var INTERNO_ = false;
function portalInterno_(req) {
  if (PORTAL_API.indexOf(String(req.fn)) < 0 || req.fn === 'portalLogin') return { ok: false, erro: 'Função não permitida: ' + req.fn };
  var args = Array.isArray(req.args) ? req.args.slice() : [];
  if (req.sessao) {
    var s = req.sessao, tok = 'int' + Utilities.getUuid().replace(/-/g, '');
    s.contabs = Array.isArray(s.contabs) ? s.contabs : [];
    CacheService.getScriptCache().put('s_' + tok, JSON.stringify(s), 300);
    args[0] = tok;
  }
  INTERNO_ = true;
  var r = portalApi_({ fn: req.fn, args: args });
  if (r.ok && /^portal(SalvarUsuario|ExcluirUsuario|SalvarRegime|Unificar|FinLoginEmpresa|CriarContabilidade|CriarCliente)$/.test(req.fn)) {
    try { dbSincronizarConfig_(); } catch (e) { }
    if (req.fn === 'portalUnificar') { try { dbSincronizarResumos_(60000); } catch (e) { } }
  }
  return r;
}

// usuários (só senha criptografada), regimes e aparência
function dbSincronizarConfig_() {
  var ss = planilha_(), aba = abaUsuarios_(ss), d = aba.getDataRange().getValues(), usu = [];
  for (var i = 1; i < d.length; i++) {
    var login = String(d[i][0] || '').trim().toLowerCase(); if (!login) continue;
    var guardado = String(d[i][4] || '');
    if (String(d[i][3] || '') !== '') {   // senha nova digitada na planilha: criptografa antes de mandar
      var sal = Utilities.getUuid().replace(/-/g, '').slice(0, 16);
      guardado = sal + '$' + hashSenha_(sal, String(d[i][3]));
      aba.getRange(i + 1, 4, 1, 2).setValues([['', guardado]]);
    }
    var emp = String(d[i][7] || '').split('|');
    usu.push({ login: login, nome: String(d[i][1] || login), contabs: String(d[i][2] || '').split(/[,;\n]/).map(function (s) { return s.trim(); }).filter(String),
      senha_hash: guardado, ativo: String(d[i][5]).trim().toUpperCase() !== 'N',
      empresa_contab: emp.length === 2 && emp[0].trim() && emp[1].trim() ? emp[0].trim() : null, empresa_cliente: emp.length === 2 && emp[0].trim() && emp[1].trim() ? emp[1].trim() : null });
  }
  var reg = [];
  try { abaRegimes_(ss).getDataRange().getValues().slice(1).forEach(function (l) { var r = regimeTexto_(l[2]); if (l[0] && l[1] && r) reg.push({ contabilidade: String(l[0]), cliente: String(l[1]), regime: r, obs: String(l[3] || '') }); }); } catch (e) { }
  CacheService.getScriptCache().remove('aparencia');
  var bpo = []; try { bpo = bpoLinhas_().map(function (b) { return { contabilidade: b.contabilidade, cliente: b.cliente, ativo: b.ativo, inicio: b.inicio, operador: b.operador, obs: b.obs, telefones: b.telefones }; }); } catch (e) { }
  return dbEnviar_([{ t: 'usuarios', linhas: usu }, { t: 'regimes', linhas: reg }, { t: 'aparencia', dados: aparencia_() }, { t: 'bpo', linhas: bpo }]);
}

// painel de envios (aba Painel) e histórico novo
function dbLinhaEnvio_(l) {
  var dados = {}; CHAVES.forEach(function (k, j) { dados[k] = Number(l[6 + j] || 0); });
  dados.arquivo = String(l[18] || ''); dados.tamanhoKb = Number(l[19] || 0);
  return { contabilidade: String(l[0]), cliente: String(l[1]), cnpj: String(l[2] || ''), mes: mesTxt_(l[3]), ultimo_contato: dataIso_(l[4]),
    situacao: String(l[5] || ''), mensagem: String(l[22] || ''), maquina: String(l[20] || ''), versao: String(verTxt_(l[21])).replace(/^'/, ''), dados: dados };
}
function dbSincronizarEnvios_() {
  var ss = planilha_(), props = PropertiesService.getScriptProperties();
  var linhas = abaPainel_(ss).getDataRange().getValues().slice(1).filter(function (l) { return l[0] && l[1]; }).map(dbLinhaEnvio_);
  var itens = [{ t: 'envios', linhas: linhas }];
  var h = ss.getSheetByName('Histórico'), ult = Number(props.getProperty('DB_HIST_LIN') || 1), fim = h ? h.getLastRow() : 1;
  if (h && fim > ult) {
    var hs = h.getRange(ult + 1, 1, Math.min(fim - ult, 3000), 9).getValues().map(function (l) {
      return { em: dataIso_(l[0]) || new Date().toISOString(), contabilidade: String(l[1]), cliente: String(l[2]), mes: mesTxt_(l[3]), situacao: String(l[4] || ''),
        arquivo: String(l[5] || ''), tamanho_kb: Number(l[6] || 0) || null, maquina: String(l[7] || ''), mensagem: String(l[8] || '') };
    });
    itens.push({ t: 'historico', linhas: hs });
    fim = ult + hs.length;
  }
  dbEnviar_(itens);
  if (h && fim > ult) props.setProperty('DB_HIST_LIN', String(fim));
}

// resumos (AAAA-MM.json do Drive) que mudaram desde a última vez, com os indicadores do painel
function dbSincronizarResumos_(limiteMs) {
  var inicio = Date.now(), pasta = pastaCache_(), arq = null, feitos = {};
  var it = pasta.getFilesByName('_banco_resumos.json'); if (it.hasNext()) { arq = it.next(); try { feitos = JSON.parse(arq.getBlob().getDataAsString('UTF-8')); } catch (e) { feitos = {}; } }
  var arv = arvorePortal_(), fila = [], vivos = {};
  arv.forEach(function (u) {
    vivos[normal_(u.contabilidade) + '|' + normal_(u.cliente) + '|' + normal_(u.subpasta)] = 1;
    Object.keys(u.arqs).forEach(function (mes) { var f = u.arqs[mes]; if (feitos[f.id] !== f.mod) fila.push({ u: u, mes: mes, f: f }); });
  });
  fila.sort(function (a, b) { return b.mes < a.mes ? -1 : b.mes > a.mes ? 1 : 0; });   // meses recentes primeiro
  var lote = [], tam = 0, enviados = 0, erros = 0, pulados = 0;
  var manda = function () {
    if (!lote.length) return;
    try { dbEnviar_(lote.map(function (x) { return x.item; })); lote.forEach(function (x) { feitos[x.id] = x.mod; }); enviados += lote.length; }
    catch (e) { erros += lote.length; logAtualizacao_('banco', '', '', 'ERRO resumos: ' + e.message); }
    lote = []; tam = 0;
  };
  for (var i = 0; i < fila.length && Date.now() - inicio < (limiteMs || 240000); i++) {
    var x = fila[i], txt;
    try { txt = DriveApp.getFileById(x.f.id).getBlob().getDataAsString('UTF-8'); } catch (e) { continue; }
    var dados; try { dados = JSON.parse(txt); } catch (e) { feitos[x.f.id] = x.f.mod; pulados++; continue; }
    var ind = null; try { ind = indicadores_(dados); } catch (e) { ind = { erro: String(e.message || e) }; }
    lote.push({ id: x.f.id, mod: x.f.mod, item: { t: 'resumo', contabilidade: x.u.contabilidade, cliente: x.u.cliente, subpasta: x.u.subpasta, pid: x.u.pid, mes: x.mes, dados: dados, ind: ind } });
    tam += txt.length;
    if (tam > 1500000 || lote.length >= 20) manda();
  }
  manda();
  // conferência com o banco (só quando a fila acabou):
  //  - mês que está no Drive e não está no banco volta para a fila (nada some do portal)
  //  - cliente que sumiu do Drive (unificado/excluído) sai do banco, com trava: no máximo 3 por vez
  //    e só se a leitura do Drive veio completa (evita apagar por uma falha momentânea do Google)
  if (erros === 0 && fila.length <= enviados + pulados) {
    try {
      var est = dbEnviar_([{ t: 'estado' }]), noBanco = {}, rem = {}, itens = [];
      (est.resumos || []).forEach(function (r) { noBanco[r.k] = 1; });
      arv.forEach(function (u) {
        var ku = normal_(u.contabilidade) + '|' + normal_(u.cliente) + '|' + normal_(u.subpasta);
        Object.keys(u.arqs).forEach(function (mes) { if (!noBanco[ku + '|' + mes]) delete feitos[u.arqs[mes].id]; });
      });
      (est.resumos || []).forEach(function (r) { var p = r.k.split('|'); var ku = p[0] + '|' + p[1] + '|' + p[2]; if (!vivos[ku] && !rem[ku]) { rem[ku] = 1; itens.push({ t: 'remover_unidade', contabilidade: p[0], cliente: p[1], subpasta: p[2] }); } });
      var unidBanco = {}; (est.resumos || []).forEach(function (r) { var p = r.k.split('|'); unidBanco[p[0] + '|' + p[1] + '|' + p[2]] = 1; });
      var totalBanco = Object.keys(unidBanco).length;
      // trava: só tira do banco se a leitura do Drive parece saudável; no máximo 5 por rodada (antes, com mais de 3 não tirava nenhum e as sobras ficavam para sempre)
      var saudavel = arv.length > 0 && arv.length >= totalBanco * 0.8;
      if (itens.length && saudavel) { dbEnviar_(itens.slice(0, 5)); if (itens.length > 5) logAtualizacao_('banco', '', '', 'AVISO: ' + itens.length + ' cliente(s) sumiram do Drive; 5 tirados agora, o resto nas próximas rodadas'); }
      else if (itens.length) logAtualizacao_('banco', '', '', 'AVISO: ' + itens.length + ' cliente(s) sumiram do Drive e NÃO foram tirados do banco (trava de segurança): ' + itens.map(function (x) { return x.cliente; }).join(', ').slice(0, 200));
    } catch (e) { }
  }
  var txt2 = JSON.stringify(feitos);
  if (arq) arq.setContent(txt2); else pasta.createFile('_banco_resumos.json', txt2, 'application/json');
  return { enviados: enviados, erros: erros, pulados: pulados, faltam: Math.max(0, fila.length - enviados - erros - pulados) };
}

function SINCRONIZAR_BANCO() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return { ok: false, erro: 'sincronização em andamento' };
  var r = {};
  try {
    try { dbSincronizarConfig_(); r.config = 'ok'; } catch (e) { r.config = e.message; }
    try { dbSincronizarEnvios_(); r.envios = 'ok'; } catch (e) { r.envios = e.message; }
  } finally { lock.releaseLock(); }
  try { r.resumos = dbSincronizarResumos_(240000); } catch (e) { r.resumos = e.message; }
  PropertiesService.getScriptProperties().setProperty('DB_ULTIMA', new Date().toISOString() + ' ' + JSON.stringify(r).slice(0, 300));
  return r;
}

// arquivos do financeiro (o banco guarda os dados; os arquivos ficam no Drive): salvar e ler
function finArquivo_(req) {
  var contab = String(req.contabilidade || '').trim(), cliente = String(req.cliente || '').trim();
  if (!contab || !cliente) return { ok: false, erro: 'empresa não informada' };
  var base = finPasta_(contab, cliente);
  if (req.op === 'salvar') {
    var pasta = base; String(req.pasta || 'anexos').split('/').forEach(function (p) { if (/^(anexos|comprovantes|ofx)$/.test(p)) pasta = filha_(pasta, p); });
    var bytes = Utilities.base64Decode(String(req.base64 || ''));
    if (bytes.length > 10 * 1024 * 1024) return { ok: false, erro: 'arquivo grande demais' };
    var nome = String(req.nome || 'arquivo').replace(/[\\\/:*?"<>|]/g, '-').slice(0, 150);
    return { ok: true, id: pasta.createFile(Utilities.newBlob(bytes, String(req.tipo || 'application/octet-stream'), nome)).getId() };
  }
  if (req.op === 'ler') {
    var f = DriveApp.getFileById(String(req.id)), pai = f.getParents(), anx = filha_(base, 'anexos');
    var ok = false, ids = [anx.getId(), filha_(anx, 'comprovantes').getId(), filha_(base, 'ofx').getId()];
    while (pai.hasNext()) { if (ids.indexOf(pai.next().getId()) >= 0) ok = true; }
    if (!ok) return { ok: false, erro: 'Arquivo não pertence a esta empresa.' };
    var b = f.getBlob(); return { ok: true, nome: f.getName(), tipo: b.getContentType(), base64: Utilities.base64Encode(b.getBytes()) };
  }
  return { ok: false, erro: 'operação inválida' };
}
