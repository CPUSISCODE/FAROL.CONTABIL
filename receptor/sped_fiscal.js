/* ================= SPED FISCAL (EFD ICMS/IPI) — versão de TESTE, só para usuários da Cem Por Um Sistemas =================
   Gera o arquivo .txt do mês a partir dos XML que já estão no portal (NF-e, NFC-e emitidas, notas de compra,
   cancelamentos e inutilizações). Leiaute 020 (períodos de 2026). O arquivo é para validar no PVA da Receita:
   o código dos produtos nas entradas ainda é provisório (código do fornecedor), não há inventário (Bloco H),
   guia do ICMS-ST (E250), DIFAL (E300) nem CT-e (Bloco D). Tudo isso aparece na lista de avisos. */
(function () {
  var COD_VER = { '2026': '020', '2027': '021' };
  var PERFIL_UF = { AC: 'B', AM: 'A' };
  var VENC_UF = { AC: 10, AM: 10 };   // dia de vencimento do ICMS normal (editável na tela)

  /* ---------- formatação ---------- */
  function v2(x) { x = Math.round((Number(x) || 0) * 100) / 100; return x.toFixed(2).replace('.', ','); }
  function vq(x) { var s = (Math.round((Number(x) || 0) * 100000) / 100000).toFixed(5).replace(/0+$/, '').replace(/\.$/, ''); return s.replace('.', ','); }
  function dt(iso) { return iso ? iso.slice(8, 10) + iso.slice(5, 7) + iso.slice(0, 4) : ''; }
  function tx(s, max) { s = String(s == null ? '' : s).replace(/[|\r\n\t]/g, ' ').replace(/\s+/g, ' ').trim(); return max ? s.slice(0, max) : s; }
  function n(x) { return Number(x) || 0; }
  function ultimoDia(mes) { var a = +mes.slice(0, 4), m = +mes.slice(5, 7); return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10); }
  function proxMes(mes) { var a = +mes.slice(0, 4), m = +mes.slice(5, 7) + 1; if (m > 12) { m = 1; a++; } return a + '-' + String(m).padStart(2, '0'); }

  /* ---------- leitura completa de uma NF-e/NFC-e ---------- */
  function lerNota(s) {
    var ide = xBloco(s, 'ide'), emit = xBloco(s, 'emit'), dest = xBloco(s, 'dest'), tot = xBloco(s, 'ICMSTot'), transp = xBloco(s, 'transp');
    var ee = xBloco(emit, 'enderEmit'), ed = xBloco(dest, 'enderDest');
    var pessoa = function (b, e) {
      return { cnpj: xTag(b, 'CNPJ'), cpf: xTag(b, 'CPF'), est: xTag(b, 'idEstrangeiro'), nome: xTag(b, 'xNome'), fant: xTag(b, 'xFant'), ie: xTag(b, 'IE'), crt: xTag(b, 'CRT'),
        lgr: xTag(e, 'xLgr'), nro: xTag(e, 'nro'), cpl: xTag(e, 'xCpl'), bairro: xTag(e, 'xBairro'), mun: xTag(e, 'cMun'), uf: xTag(e, 'UF'), cep: xTag(e, 'CEP'), fone: xTag(e, 'fone'), email: xTag(b, 'email') };
    };
    var itens = s.split(/<(?:\w+:)?det\s/).slice(1).map(function (det) {
      var pr = xBloco(det, 'prod'), im = xBloco(det, 'imposto'), ic = xBloco(im, 'ICMS'), ipi = xBloco(im, 'IPI');
      return { cProd: xTag(pr, 'cProd'), cEAN: xTag(pr, 'cEAN'), xProd: xTag(pr, 'xProd'), ncm: xTag(pr, 'NCM'), cest: xTag(pr, 'CEST'), cfop: xTag(pr, 'CFOP'), uCom: xTag(pr, 'uCom'),
        qCom: n(xTag(pr, 'qCom')), vProd: n(xTag(pr, 'vProd')), vDesc: n(xTag(pr, 'vDesc')), vFrete: n(xTag(pr, 'vFrete')), vSeg: n(xTag(pr, 'vSeg')), vOutro: n(xTag(pr, 'vOutro')),
        orig: xTag(ic, 'orig') || '0', cst: xTag(ic, 'CST'), csosn: xTag(ic, 'CSOSN'), vBC: n(xTag(ic, 'vBC')), pICMS: n(xTag(ic, 'pICMS')), vICMS: n(xTag(ic, 'vICMS')), pRedBC: n(xTag(ic, 'pRedBC')),
        vBCST: n(xTag(ic, 'vBCST')), pICMSST: n(xTag(ic, 'pICMSST')), vICMSST: n(xTag(ic, 'vICMSST')), vFCPST: n(xTag(ic, 'vFCPST')), vICMSDeson: n(xTag(ic, 'vICMSDeson')),
        pCredSN: n(xTag(ic, 'pCredSN')), vCredICMSSN: n(xTag(ic, 'vCredICMSSN')),
        vIPI: n(xTag(ipi, 'vIPI')), vBCIPI: n(xTag(ipi, 'vBC')), pIPI: n(xTag(ipi, 'pIPI')), difal: n(xTag(im, 'vICMSUFDest')) };
    });
    return { mod: xTag(ide, 'mod'), serie: xTag(ide, 'serie'), num: xTag(ide, 'nNF'), tpNF: xTag(ide, 'tpNF'), finNFe: xTag(ide, 'finNFe'),
      dhEmi: (xTag(ide, 'dhEmi') || xTag(ide, 'dEmi')).slice(0, 10), dhSaiEnt: (xTag(ide, 'dhSaiEnt') || xTag(ide, 'dSaiEnt')).slice(0, 10),
      emit: pessoa(emit, ee), dest: pessoa(dest, ed), itens: itens, aPrazo: /<(?:\w+:)?dup[\s>]/.test(s), modFrete: xTag(transp, 'modFrete'),
      t: { vProd: n(xTag(tot, 'vProd')), vDesc: n(xTag(tot, 'vDesc')), vFrete: n(xTag(tot, 'vFrete')), vSeg: n(xTag(tot, 'vSeg')), vOutro: n(xTag(tot, 'vOutro')), vNF: n(xTag(tot, 'vNF')),
        vBC: n(xTag(tot, 'vBC')), vICMS: n(xTag(tot, 'vICMS')), vBCST: n(xTag(tot, 'vBCST')), vST: n(xTag(tot, 'vST')), vIPI: n(xTag(tot, 'vIPI')), vPIS: n(xTag(tot, 'vPIS')),
        vCOFINS: n(xTag(tot, 'vCOFINS')), vICMSDeson: n(xTag(tot, 'vICMSDeson')) } };
  }

  /* ---------- regras de conversão ---------- */
  // CSOSN (Simples) → CST da Tabela B, quando o próprio cliente emitiu com CSOSN (Simples acima do sublimite)
  var CSOSN_CST = { '101': '90', '102': '90', '103': '90', '300': '90', '400': '90', '201': '10', '202': '10', '203': '10', '500': '60', '900': '90' };
  function cstSaida(it) { return it.orig.slice(-1) + (it.cst || CSOSN_CST[it.csosn] || '90'); }
  // entrada: CST e crédito a partir do que o fornecedor destacou
  function entradaIcms(it) {
    var o = it.orig.slice(-1);
    if (it.csosn) {
      var c = { '101': '90', '102': '90', '103': '90', '300': '90', '400': '90', '201': '10', '202': '10', '203': '10', '500': '60', '900': '90' }[it.csosn] || '90';
      var cred = it.vCredICMSSN > 0 ? it.vCredICMSSN : 0;
      return { cst: o + c, bc: cred ? it.vProd - it.vDesc : 0, aliq: cred ? it.pCredSN : 0, icms: cred, bcst: it.vBCST, aliqst: it.pICMSST, st: it.vICMSST };
    }
    var cst = it.cst || '90', credita = /^(00|10|20|51|70|90)$/.test(cst) && it.vICMS > 0;
    return { cst: o + cst, bc: credita ? it.vBC : 0, aliq: credita ? it.pICMS : 0, icms: credita ? it.vICMS : 0, bcst: it.vBCST, aliqst: it.pICMSST, st: it.vICMSST };
  }
  // Entrada: o CFOP do fornecedor (5/6/7xxx) vira o CFOP de entrada equivalente (1/2/3xxx).
  // Vendas que não têm "par" na entrada (ex.: 5109/6110 para Zona Franca/Área de Livre Comércio,
  // 5655 combustível) viram compra para comercialização: x102, ou x403 quando a mercadoria tem ST.
  var CFOP_ENTRADA_OK = ('101 102 111 113 116 117 118 120 121 122 124 125 126 128 151 152 153 154 201 202 203 204 205 206 207 208 209 ' +
    '251 252 253 254 255 256 257 301 302 303 304 305 306 351 352 353 354 355 356 360 401 403 406 407 408 409 410 411 414 415 ' +
    '451 452 501 503 504 505 506 551 552 553 554 555 556 557 651 652 653 658 659 660 661 662 663 664 901 902 903 904 905 906 ' +
    '907 908 909 910 911 912 913 914 915 916 917 918 919 920 921 922 923 924 925 926 931 932 933 934 949').split(' ');
  function temSt(it) { return it.vICMSST > 0 || /^(10|30|60|70)$/.test(it.cst || '') || /^(201|202|203|500)$/.test(it.csosn || ''); }
  function cfopEntrada(c, it, avisar) {
    c = String(c || ''); if (c.length !== 4) return c;
    var d = { '5': '1', '6': '2', '7': '3' }[c[0]] || c[0], r = c.slice(1), st = it && temSt(it);
    if (/^(401|402|403|405)$/.test(r)) r = '403';
    else if (/^1(0[1-9]|1\d|2\d)$/.test(r)) r = st ? '403' : '102';        // vendas (inclusive ZFM/ALC 109/110) = compra para comercialização
    else if (/^65[1-9]|^66[0-7]$/.test(r)) r = st ? '652' : '652';          // combustível = compra de combustível para comercialização
    if (CFOP_ENTRADA_OK.indexOf(r) < 0) { if (avisar) avisar('cfop' + c, 'CFOP ' + c + ' do fornecedor sem equivalente de entrada: lançado como ' + d + (st ? '403' : '102') + '; conferir'); r = st ? '403' : '102'; }
    return d + r;
  }
  // código do estado (IBGE) pelos 2 primeiros dígitos do município
  var UF_IBGE = { '11': 'RO', '12': 'AC', '13': 'AM', '14': 'RR', '15': 'PA', '16': 'AP', '17': 'TO', '21': 'MA', '22': 'PI', '23': 'CE', '24': 'RN', '25': 'PB', '26': 'PE', '27': 'AL', '28': 'SE', '29': 'BA',
    '31': 'MG', '32': 'ES', '33': 'RJ', '35': 'SP', '41': 'PR', '42': 'SC', '43': 'RS', '50': 'MS', '51': 'MT', '52': 'GO', '53': 'DF' };

  /* ---------- montagem do arquivo ---------- */
  function gerar(cfg, notas, inuts) {
    var L = [], cont = {}, av = [], part = {}, unid = {}, itens = {};
    var linha = function (campos) { L.push('|' + campos.join('|') + '|'); cont[campos[0]] = (cont[campos[0]] || 0) + 1; };
    var avisar = function (k, t) { if (!av.some(function (a) { return a.k === k; })) av.push({ k: k, t: t, n: 1 }); else av.filter(function (a) { return a.k === k; })[0].n++; };
    var cnpj = cfg.cnpj, mes = cfg.mes, dIni = mes + '-01', dFim = ultimoDia(mes);
    var noPeriodo = function (d) { return d < dIni ? dIni : d > dFim ? dFim : d; };
    var codPart = function (p) {
      var doc = soDig(p.cnpj || p.cpf); if (!doc) return '';
      if (!part[doc]) part[doc] = p; return doc;
    };
    var deb = 0, cred = 0, stSaida = 0, difal = 0, ufSt = {}, unPorCod = {};
    var C = [];
    // ---- documentos ----
    notas.forEach(function (x) {
      var d = x.doc, nt = x.nota, propria = x.propria, mod = d.mod || (nt && nt.mod) || '55';
      var serie = d.serie || '', num = d.num, chave = d.chave;
      if (d.sit === 'Cancelada' || d.sit === 'Denegada') {
        if (!propria) return;
        C.push(['C100', d.tpNF === '0' ? '0' : '1', '0', '', mod, d.sit === 'Cancelada' ? '02' : '04', serie, num, chave, '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '']);
        return;
      }
      var t = nt.t, oper = propria ? (nt.tpNF === '0' ? '0' : '1') : '0';
      var nfce = mod === '65';
      var cp = nfce ? '' : codPart(propria ? nt.dest : nt.emit);
      if (!nfce && !cp) avisar('semPart', 'NF-e sem CNPJ/CPF do destinatário ou fornecedor (ficou sem participante)');
      var dEs = noPeriodo(propria ? (nt.dhSaiEnt || nt.dhEmi) : (nt.dhSaiEnt || nt.dhEmi));
      // C190 e C170
      var grupos = {}, filhos = [], vIcmsDoc = 0;
      nt.itens.forEach(function (it, i) {
        var e = propria ? null : entradaIcms(it);
        var cst = propria ? cstSaida(it) : e.cst;
        var cfop = propria ? it.cfop : cfopEntrada(it.cfop, it, avisar);
        if (it.vICMSST > 0) { ufSt[cfg.emp.uf] = 1; var pu = (propria ? nt.dest : nt.emit); var ufp = pu && (pu.uf || UF_IBGE[String(pu.mun || '').slice(0, 2)]); if (ufp) ufSt[ufp] = 1; }
        var aliq = propria ? it.pICMS : e.aliq;
        var bc = propria ? it.vBC : e.bc, icms = propria ? it.vICMS : e.icms;
        var vopr = it.vProd - it.vDesc + it.vFrete + it.vSeg + it.vOutro + it.vICMSST + it.vFCPST + it.vIPI - it.vICMSDeson;
        var k = cst + '|' + cfop + '|' + v2(aliq);
        var g = grupos[k] || (grupos[k] = { cst: cst, cfop: cfop, aliq: aliq, opr: 0, bc: 0, icms: 0, bcst: 0, st: 0, red: 0, ipi: 0 });
        g.opr += vopr; g.bc += bc; g.icms += icms; g.bcst += it.vBCST; g.st += it.vICMSST; g.ipi += it.vIPI;
        if (/^.(20|70)$/.test(cst) && bc > 0) g.red += Math.max(0, it.vProd - it.vDesc - bc);
        vIcmsDoc += icms;
        if (propria && it.csosn) avisar('csosn', 'Notas próprias emitidas com CSOSN (Simples): convertidas para CST da Tabela B; conferir');
        if (propria && it.vICMSST > 0) stSaida += it.vICMSST;
        if (propria && it.difal > 0) difal += it.difal;
        if (!propria) {
          var un = tx(it.uCom || 'UN', 6).toUpperCase();
          var cod0 = tx('F' + soDig(nt.emit.cnpj || nt.emit.cpf).slice(0, 8) + '-' + it.cProd, 54);
          // mesmo produto do fornecedor em unidades diferentes: um código por unidade (sem 0220, que pediria o fator de conversão)
          var unCod = unPorCod[cod0] || (unPorCod[cod0] = un);
          var cod = unCod === un ? cod0 : tx(cod0 + '-' + un, 60);
          unid[un] = 1;
          if (!itens[cod]) itens[cod] = { cod: cod, desc: tx(it.xProd, 255), ean: /^\d{8,14}$/.test(it.cEAN) ? it.cEAN : '', un: un, ncm: it.ncm, cest: it.cest };
          filhos.push(['C170', String(i + 1), cod, '', vq(it.qCom), un, v2(it.vProd), v2(it.vDesc), '0', cst, cfop, '', v2(e.bc), v2(e.aliq), v2(e.icms), v2(e.bcst), v2(e.aliqst), v2(e.st), '',
            it.vIPI > 0 ? '49' : '', '', it.vIPI > 0 ? v2(it.vBCIPI) : '', it.vIPI > 0 ? v2(it.pIPI) : '', it.vIPI > 0 ? v2(it.vIPI) : '', '', '', '', '', '', '', '', '', '', '', '', '', '', v2(it.vICMSDeson)]);
        }
      });
      // acerto de centavos: a soma do C190 precisa bater com o valor do documento
      var gl = Object.keys(grupos).map(function (k) { return grupos[k]; });
      var somaOpr = gl.reduce(function (a, g) { return a + Math.round(g.opr * 100) / 100; }, 0);
      var dif = Math.round((t.vNF - somaOpr) * 100) / 100;
      if (gl.length && Math.abs(dif) >= 0.01) { gl.sort(function (a, b) { return b.opr - a.opr; })[0].opr += dif; if (Math.abs(dif) > 1) avisar('vopr', 'Notas em que a soma dos itens difere do total da nota em mais de R$ 1,00 (diferença lançada no maior grupo do C190)'); }
      var vIcms = propria ? t.vICMS : vIcmsDoc;
      if (oper === '1') deb += gl.reduce(function (a, g) { return a + Math.round(g.icms * 100) / 100; }, 0);
      else cred += gl.reduce(function (a, g) { return a + Math.round(g.icms * 100) / 100; }, 0);
      var c100 = ['C100', oper, propria ? '0' : '1', cp, mod, nt.finNFe === '2' ? '06' : '00', serie, num, chave, dt(nt.dhEmi), dt(dEs), v2(t.vNF), nfce ? '0' : (nt.aPrazo ? '1' : '0'),
        v2(t.vDesc), v2(t.vICMSDeson), v2(t.vProd), nfce ? '9' : (/^[012349]$/.test(nt.modFrete) ? nt.modFrete : '9'), v2(t.vFrete), v2(t.vSeg), v2(t.vOutro),
        v2(propria ? t.vBC : gl.reduce(function (a, g) { return a + g.bc; }, 0)), v2(propria ? t.vICMS : vIcms),
        nfce ? '' : v2(t.vBCST), nfce ? '' : v2(t.vST), nfce ? '' : v2(t.vIPI), nfce ? '' : v2(t.vPIS), nfce ? '' : v2(t.vCOFINS), nfce ? '' : '0,00', nfce ? '' : '0,00'];
      C.push(c100);
      filhos.forEach(function (f) { C.push(f); });
      gl.forEach(function (g) { C.push(['C190', g.cst, g.cfop, v2(g.aliq), v2(g.opr), v2(g.bc), v2(g.icms), v2(g.bcst), v2(g.st), v2(g.red), v2(g.ipi), '']); });
    });
    // ---- inutilizações: um C100 por número ----
    inuts.forEach(function (u) {
      for (var nn = u.ini; nn <= u.fim && nn - u.ini < 5000; nn++) C.push(['C100', '1', '0', '', u.mod, '05', u.serie, String(nn), '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '']);
    });
    // ---- Bloco 0 ----
    var e = cfg.emp, ct = cfg.contador || {};
    linha(['0000', COD_VER[mes.slice(0, 4)] || '020', '0', dt(dIni), dt(dFim), tx(e.nome, 100), cnpj, '', e.uf, soDig(e.ie), e.mun, '', '', cfg.perfil, '1']);
    linha(['0001', '0']);
    linha(['0005', tx(e.fant || e.nome, 60), soDig(e.cep), tx(e.lgr, 60), tx(e.nro, 10), tx(e.cpl, 60), tx(e.bairro, 60), soDig(e.fone).slice(-11), '', tx(ct.emailEmpresa || e.email, 60)]);
    linha(['0100', tx(ct.nome, 100), soDig(ct.cpf), tx(ct.crc, 15), soDig(ct.cnpj), soDig(ct.cep), tx(ct.end, 60), tx(ct.num, 10), '', tx(ct.bairro, 60), soDig(ct.fone).slice(-11), '', tx(ct.email, 60), soDig(ct.mun)]);
    if (!ct.nome || !ct.cpf || !ct.crc) avisar('contador', 'Dados do contador (registro 0100) incompletos: preencha nome, CPF e CRC');
    Object.keys(part).sort().forEach(function (doc) {
      var p = part[doc];
      linha(['0150', doc, tx(p.nome, 100), '1058', p.cnpj ? soDig(p.cnpj) : '', p.cpf ? soDig(p.cpf) : '', /^\d+$/.test(soDig(p.ie)) && soDig(p.ie) !== '' ? soDig(p.ie) : '', p.mun, '', tx(p.lgr, 60), tx(p.nro, 10), tx(p.cpl, 60), tx(p.bairro, 60)]);
    });
    Object.keys(unid).sort().forEach(function (u) { linha(['0190', u, u]); });
    Object.keys(itens).sort().forEach(function (k) {
      var it = itens[k];
      linha(['0200', it.cod, it.desc, it.ean, '', it.un, '00', soDig(it.ncm).length === 8 ? soDig(it.ncm) : '', '', soDig(it.ncm).slice(0, 2), '', '', soDig(it.cest)]);
    });
    if (Object.keys(itens).length) avisar('codItem', 'Entradas: o código do produto (0200/C170) é provisório, montado com o código do fornecedor. Na versão final ele vem do cadastro do LC pelo agente');
    linha(['0990', String(L.length + 1)]);
    // ---- Bloco B (só DF) ----
    linha(['B001', '1']); linha(['B990', '2']);
    // ---- Bloco C ----
    var iniC = L.length;
    linha(['C001', C.length ? '0' : '1']);
    C.forEach(linha);
    linha(['C990', String(L.length - iniC + 1)]);
    // ---- Bloco D (CT-e ainda não) ----
    linha(['D001', '1']); linha(['D990', '2']);
    // ---- Bloco E: apuração ----
    var iniE = L.length, sldAnt = n(cfg.sldAnt);
    deb = Math.round(deb * 100) / 100; cred = Math.round(cred * 100) / 100;
    var saldo = Math.round((deb - cred - sldAnt) * 100) / 100;
    var apurado = saldo > 0 ? saldo : 0, transp = saldo < 0 ? -saldo : 0;
    linha(['E001', '0']);
    linha(['E100', dt(dIni), dt(dFim)]);
    linha(['E110', v2(deb), '0,00', '0,00', '0,00', v2(cred), '0,00', '0,00', '0,00', v2(sldAnt), v2(apurado), '0,00', v2(apurado), v2(transp), '0,00']);
    if (apurado > 0) {
      var pm = proxMes(mes);
      linha(['E116', '000', v2(apurado), dt(pm + '-' + String(cfg.diaVenc || VENC_UF[e.uf] || 10).padStart(2, '0')), tx(cfg.codRec, 20), '', '', '', '', mes.slice(5, 7) + mes.slice(0, 4)]);
      if (!cfg.codRec) avisar('codRec', 'Código de receita do ICMS (E116) em branco: informe o código do estado antes de validar');
    }
    // ICMS-ST: o PVA exige E200/E210 para cada estado com valor de ST nas notas (o do cliente e o do fornecedor/cliente)
    if (stSaida > 0) ufSt[e.uf] = 1;
    Object.keys(ufSt).sort().forEach(function (uf) {
      linha(['E200', uf, dt(dIni), dt(dFim)]);
      var ret = uf === e.uf ? Math.round(stSaida * 100) / 100 : 0;
      linha(['E210', '1', '0,00', '0,00', '0,00', '0,00', '0,00', v2(ret), '0,00', '0,00', v2(ret), '0,00', v2(ret), '0,00', '0,00']);
    });
    linha(['E990', String(L.length - iniE + 1)]);
    if (Object.keys(ufSt).length) avisar('st0', 'Apuração do ICMS-ST (E200/E210) gerada para ' + Object.keys(ufSt).sort().join(', ') + ' só com o ST retido nas próprias vendas; a ST paga nas compras fica nas notas (C190). Conferir com o contador');
    if (stSaida > 0) avisar('st', 'O cliente reteve ICMS-ST nas próprias vendas (R$ ' + brl(stSaida) + '): falta o registro E250 (guia do ST), ainda não gerado');
    if (difal > 0) avisar('difal', 'Há vendas para consumidor de outro estado com DIFAL (R$ ' + brl(difal) + '): falta a apuração E300/E310, ainda não gerada');
    // ---- G, H, K, 1 ----
    linha(['G001', '1']); linha(['G990', '2']);
    linha(['H001', '1']); linha(['H990', '2']);
    if (mes.slice(5, 7) === '02') avisar('inv', 'Na EFD de fevereiro é obrigatório o inventário de 31/12 (Bloco H), ainda não gerado');
    linha(['K001', '1']); linha(['K990', '2']);
    linha(['1001', '0']); linha(['1010', 'N', 'N', 'N', 'N', 'N', 'N', 'N', 'N', 'N', 'N', 'N', 'N', 'N']); linha(['1990', '3']);
    // ---- Bloco 9 ----
    var regs = Object.keys(cont);
    var q9 = 1 + (regs.length + 4) + 1 + 1;   // 9001 + um 9900 por registro (inclusive 9001/9900/9990/9999) + 9990 + 9999
    linha(['9001', '0']);
    regs.concat(['9001', '9900', '9990', '9999']).forEach(function (r) {
      var q = r === '9001' || r === '9990' || r === '9999' ? 1 : r === '9900' ? regs.length + 4 : cont[r];
      L.push('|9900|' + r + '|' + q + '|');
    });
    L.push('|9990|' + q9 + '|');
    L.push('|9999|' + (L.length + 1) + '|');
    av.push({ k: 'bd', t: 'CT-e de frete (Bloco D) ainda não é gerado', n: 0 });
    return { txt: L.join('\r\n') + '\r\n', avisos: av, deb: deb, cred: cred, apurado: apurado, transp: transp, linhas: L.length, contagem: cont };
  }

  /* ---------- carga dos XML do mês ---------- */
  function carregar(u, mes, info) {
    var ck = chaveUnid(u.contabilidade, rotuloPainel(u));
    if (!BUSCA || BUSCA.ck !== ck) BUSCA = { ck: ck, meses: {}, docs: [], porChave: {}, sel: {}, ord: 'data', asc: false, cnpj: RESUMO && RESUMO.cnpj };
    return carregarMesBusca(u, mes, info).then(function () {
      var cnpj = soDig(RESUMO && RESUMO.cnpj);
      var docs = BUSCA.docs.filter(function (d) { return d.mes === mes; });
      var notas = [], inuts = [], ignoradas = { semDest: 0, entradaFornecedor: 0, semProt: 0 };
      docs.forEach(function (d) {
        if (d.tipo === 'inut' && d.sit === 'Homologada' && soDig(d.emitDoc) === cnpj) { inuts.push({ ini: d.ini, fim: d.fim, serie: d.serie, mod: d.mod }); return; }
        if (!/^(nfe|nfce|compra)$/.test(d.tipo)) return;
        if (d.sit === 'Sem protocolo' || /^cStat/.test(d.sit)) { ignoradas.semProt++; return; }
        var propria = d.tipo !== 'compra';
        if (!propria && soDig(d.destDoc) !== cnpj) { ignoradas.semDest++; return; }
        if (!propria && d.tpNF === '0') { ignoradas.entradaFornecedor++; return; }
        notas.push({ doc: d, propria: propria });
      });
      // lê o XML completo de cada nota (em paralelo, com limite)
      var i = 0, feitos = 0, utf = new TextDecoder('utf-8');
      var trab = function () {
        if (i >= notas.length) return Promise.resolve();
        var x = notas[i++];
        var p = x.doc.sit === 'Cancelada' || x.doc.sit === 'Denegada' ? Promise.resolve() : bytesXml(x.doc).then(function (b) { x.nota = lerNota(utf.decode(b)); });
        return p.catch(function () { x.erro = true; }).then(function () { feitos++; if (feitos % 300 === 0) info('Lendo as notas… ' + int(feitos) + ' de ' + int(notas.length), feitos / notas.length); return trab(); });
      };
      var t = []; for (var w = 0; w < 8; w++) t.push(trab());
      return Promise.all(t).then(function () {
        notas = notas.filter(function (x) { return !x.erro && (x.nota || x.doc.sit === 'Cancelada' || x.doc.sit === 'Denegada'); });
        // ordem: data, modelo, série, número
        notas.sort(function (a, b) { var da = a.doc.data + a.doc.mod + String(a.doc.serie).padStart(3, '0') + String(a.doc.n).padStart(9, '0'), db = b.doc.data + b.doc.mod + String(b.doc.serie).padStart(3, '0') + String(b.doc.n).padStart(9, '0'); return da < db ? -1 : da > db ? 1 : 0; });
        return { notas: notas, inuts: inuts, ignoradas: ignoradas };
      });
    });
  }


  /* ---------- dados do contador (registro 0100), guardados no banco do portal por contabilidade ---------- */
  var MUNICIPIOS = [['1200401', 'Rio Branco - AC'], ['1200252', 'Epitaciolândia - AC'], ['1200104', 'Brasiléia - AC'], ['1200203', 'Cruzeiro do Sul - AC'], ['1200708', 'Xapuri - AC'],
    ['1200500', 'Sena Madureira - AC'], ['1200609', 'Tarauacá - AC'], ['1200302', 'Feijó - AC'], ['1200450', 'Senador Guiomard - AC'], ['1200385', 'Plácido de Castro - AC'], ['1302603', 'Manaus - AM']];
  function formContador(pendentes, obrigatorio, depois) {
    var d = $('dlgContador'); if (!d) { d = document.createElement('dialog'); d.id = 'dlgContador'; d.setAttribute('aria-labelledby', 'dlgCtTit'); document.body.appendChild(d);
      d.addEventListener('cancel', function (e) { if (d.dataset.obrig === '1') e.preventDefault(); }); }
    d.dataset.obrig = obrigatorio ? '1' : '';
    d.style.width = 'min(720px,calc(100vw - 32px))';
    var i = 0;
    var desenhar = function () {
      var p = pendentes[i], v = p.dados || {}, ehLista = !v.mun || MUNICIPIOS.some(function (m) { return m[0] === v.mun; });
      var cp = function (id, rot, val, extra) { return '<label for="' + id + '">' + rot + '<input id="' + id + '" value="' + esc(val || '') + '"' + (extra || '') + '></label>'; };
      d.innerHTML = '<form class="form" id="fCt"><h2 id="dlgCtTit">Dados do contador para o SPED Fiscal</h2>' +
        '<p class="nota"><b>' + esc(p.contabilidade) + '</b>' + (pendentes.length > 1 ? ' (' + (i + 1) + ' de ' + pendentes.length + ')' : '') + '</p>' +
        '<p class="nota">O portal passa a gerar a <b>EFD ICMS/IPI (SPED Fiscal)</b> dos clientes do <b>Lucro Presumido</b> e do <b>Simples Nacional com excesso de sublimite</b>. ' +
        'O arquivo leva os dados do contador responsável (registro 0100). Preencha uma vez: eles valem para todos os clientes desta contabilidade, atuais e futuros, e podem ser alterados depois.' +
        (obrigatorio ? ' <b>O portal fica liberado assim que você salvar.</b>' : '') + '</p>' +
        '<div class="g2">' + cp('ctNome', 'Nome completo *', v.nome, ' required maxlength="100"') + cp('ctCpf', 'CPF *', v.cpf, ' required inputmode="numeric" maxlength="14"') +
        cp('ctCrc', 'CRC *', v.crc, ' required maxlength="15" placeholder="ex.: AC-001234/O-5"') + cp('ctCnpj', 'CNPJ do escritório', v.cnpj, ' inputmode="numeric" maxlength="18"') +
        cp('ctEmail', 'E-mail *', v.email, ' required type="email" maxlength="60"') + cp('ctFone', 'Telefone com DDD *', v.fone, ' required inputmode="tel" maxlength="15"') +
        '<label for="ctMunSel">Município do escritório *<select id="ctMunSel">' + MUNICIPIOS.map(function (m) { return '<option value="' + m[0] + '"' + (m[0] === v.mun ? ' selected' : '') + '>' + esc(m[1]) + '</option>'; }).join('') +
          '<option value=""' + (!ehLista ? ' selected' : '') + '>Outro (informar o código IBGE)</option></select></label>' +
        cp('ctMun', 'Código IBGE do município', ehLista ? '' : v.mun, ' inputmode="numeric" maxlength="7" placeholder="7 dígitos"') +
        cp('ctCep', 'CEP', v.cep, ' inputmode="numeric" maxlength="9"') + cp('ctEnd', 'Endereço', v.end, ' maxlength="60"') + cp('ctNum', 'Número', v.num, ' maxlength="10"') +
        cp('ctCompl', 'Complemento', v.compl, ' maxlength="60"') + cp('ctBairro', 'Bairro', v.bairro, ' maxlength="60"') + '</div>' +
        '<p class="erro" id="ctErro" role="alert"></p><div class="ferr"><button class="btn" type="submit" id="ctOk">Salvar</button>' +
        (obrigatorio ? '<button class="btn sec" type="button" id="ctSair">Sair do portal</button>' : '<button class="btn sec" type="button" id="ctFechar">Cancelar</button>') + '</div></form>';
      var munOutro = function () { $('ctMun').closest('label').style.display = $('ctMunSel').value ? 'none' : ''; };
      $('ctMunSel').onchange = munOutro; munOutro();
      if ($('ctFechar')) $('ctFechar').onclick = function () { d.close(); };
      if ($('ctSair')) $('ctSair').onclick = function () { d.dataset.obrig = ''; d.close(); sair(false); };
      $('fCt').onsubmit = function (ev) {
        ev.preventDefault();
        var dados = { nome: $('ctNome').value, cpf: $('ctCpf').value, crc: $('ctCrc').value, cnpj: $('ctCnpj').value, email: $('ctEmail').value, fone: $('ctFone').value,
          mun: $('ctMunSel').value || $('ctMun').value, cep: $('ctCep').value, end: $('ctEnd').value, num: $('ctNum').value, compl: $('ctCompl').value, bairro: $('ctBairro').value };
        $('ctOk').disabled = true; $('ctErro').textContent = '';
        chamar('portalSpedContadorSalvar', TOKEN, p.contabilidade, dados).then(function () {
          i++;
          if (i < pendentes.length) { desenhar(); return; }
          d.dataset.obrig = ''; d.close(); if (depois) depois();
        }).catch(function (e) { $('ctOk').disabled = false; $('ctErro').textContent = e.message; });
      };
    };
    desenhar();
    if (!d.open) d.showModal();
  }
  // no login do contador: se ele tem cliente obrigado ao SPED e os dados não estão completos, o portal só libera depois de preencher
  window.spedContadorVerificar = function () {
    if (!TOKEN || !DADOS || DADOS.empresa || DADOS.perfil !== 'contador') return;
    chamar('portalSpedContador', TOKEN).then(function (r) {
      if (!r || !r.bloquear) return;
      var pend = (r.lista || []).filter(function (x) { return x.precisaSped && !x.completo; });
      if (pend.length) formContador(pend, true, function () { alert('Dados salvos. Obrigado!'); });
    }).catch(function () { });
  };

  /* ---------- tela ---------- */
  function latin1(s) { var b = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) { var c = s.charCodeAt(i); b[i] = c < 256 ? c : 63; } return b; }

  window.telaSped = function (c) {
    var r = RESUMO || {}, u = ATUAL.u, ct = null, perfilEscolhido = false;
    var rg = String((DADOS.regimes && DADOS.regimes[chaveUnid(u.contabilidade, rotuloPainel(u))]) || '').toUpperCase();
    var sn = /SN|SIMPLES|MEI/.test(rg) || (!rg && String(r.crt) !== '3');
    var campo = function (id, rot, ph) { return '<label for="' + id + '">' + rot + '<input id="' + id + '"' + (ph ? ' placeholder="' + esc(ph) + '"' : '') + '></label>'; };
    c.innerHTML = '<div class="card"><p class="aviso warn" style="margin:0 0 8px"><b>Versão de teste</b> — visível só para a Cem Por Um Sistemas. Gera a EFD ICMS/IPI (SPED Fiscal) de ' + esc(nomeMes(ATUAL.mes)) +
      ' com os XML do portal, para validar no PVA da Receita. Ainda não substitui a escrituração do contador.</p>' +
      (sn ? '<p class="aviso">Cliente do <b>Simples Nacional</b>: só entrega a EFD quem passou do sublimite (ICMS fora do DAS). Gere apenas se for o caso.</p>' : '') +
      '<p class="nota">Leiaute 020 (2026). Gera: Bloco 0 (empresa, contador, participantes, produtos das entradas), Bloco C (NF-e e NFC-e emitidas com C100/C190, canceladas, denegadas e inutilizadas; notas de compra com C100/C170/C190), Bloco E (apuração do ICMS próprio). Blocos B, D, G, H e K vão vazios. Nada desta tela fica guardado no navegador.</p></div>' +
      '<div class="card"><h2>Dados para o arquivo</h2><div class="filtros">' +
      '<label for="spPerfil">Perfil<select id="spPerfil"><option value="">Pelo estado da empresa</option><option value="A">A (Amazonas)</option><option value="B">B (Acre)</option><option value="C">C</option></select></label>' +
      campo('spSld', 'Saldo credor do mês anterior (R$)', '0,00') + campo('spCodRec', 'Código de receita do ICMS (E116)', 'código do estado') + campo('spVenc', 'Dia de vencimento do ICMS', '10') +
      '</div><h2 style="margin-top:10px">Contador (registro 0100)</h2><p class="nota" id="spCt">Carregando os dados do contador…</p>' +
      '<div class="ferr"><button class="btn sec" type="button" id="spCtEditar">Editar dados do contador</button></div>' +
      '<div class="ferr"><button class="btn" type="button" id="spGerar">Gerar SPED Fiscal de ' + esc(nomeMes(ATUAL.mes)) + '</button><div class="barra hidden" id="spBarra"><i></i></div><span class="sub" id="spInfo"></span></div></div>' +
      '<div id="spRes"></div>';
    var mostrarCt = function () {
      return chamar('portalSpedContador', TOKEN).then(function (rr) {
        var it = (rr.lista || []).filter(function (x) { return norm(x.contabilidade) === norm(u.contabilidade); })[0];
        ct = it && it.dados; if (!$('spCt')) return;
        $('spCt').innerHTML = ct ? esc(ct.nome) + ' · CPF ' + esc(ct.cpf) + ' · CRC ' + esc(ct.crc) + ' · ' + esc(ct.email) + (it.completo ? '' : ' <span class="pill bad">incompleto</span>')
          : '<span class="pill bad">não preenchido</span> O contador de ' + esc(u.contabilidade) + ' ainda não informou os dados. Preencha aqui ou peça para ele entrar no portal.';
      }).catch(function (e) { if ($('spCt')) $('spCt').textContent = e.message; });
    };
    mostrarCt();
    $('spCtEditar').onclick = function () { formContador([{ contabilidade: u.contabilidade, dados: ct }], false, mostrarCt); };
    var info = function (t, p) { $('spInfo').textContent = t; var b = $('spBarra'); if (p == null) b.classList.add('hidden'); else { b.classList.remove('hidden'); b.firstChild.style.width = Math.round(100 * p) + '%'; } };
    $('spGerar').onclick = function () {
      var bt = this;
      if (!ct) { info('Preencha antes os dados do contador (botão "Editar dados do contador").', null); return; }
      bt.disabled = true;
      var ctN = ct, perfilTela = $('spPerfil').value;
      var clN = { sldAnt: $('spSld').value, codRec: $('spCodRec').value, diaVenc: $('spVenc').value };
      var mes = ATUAL.mes, cnpj = soDig(r.cnpj);
      carregar(u, mes, info).then(function (dados) {
        // dados do próprio cliente: tirados da primeira nota emitida por ele
        var emp = null;
        dados.notas.some(function (x) { if (x.propria && x.nota) { emp = x.nota.emit; return true; } });
        if (!emp) dados.notas.some(function (x) { if (!x.propria && x.nota) { emp = x.nota.dest; return true; } });
        if (!emp) throw new Error('Nenhuma nota autorizada neste mês para identificar a empresa.');
        var cfg = { cnpj: cnpj, mes: mes, emp: emp, perfil: perfilTela || PERFIL_UF[emp.uf] || 'A', contador: ctN, sldAnt: Number(String(clN.sldAnt || '0').replace(/\./g, '').replace(',', '.')) || 0,
          codRec: clN.codRec, diaVenc: Number(clN.diaVenc) || 0 };
        info('Montando o arquivo…', 0.95);
        var res = gerar(cfg, dados.notas, dados.inuts);
        info('', null); bt.disabled = false;
        var qt = function (f) { return dados.notas.filter(f).length; };
        var nome = 'SPED_EFD_' + cnpj + '_' + mes.replace('-', '') + '.txt';
        $('spRes').innerHTML = '<div class="card"><h2>Arquivo gerado</h2><div class="apu-g">' +
          '<div class="kpi"><span class="r">NF-e emitidas</span><span class="v">' + int(qt(function (x) { return x.propria && x.doc.mod !== '65'; })) + '</span></div>' +
          '<div class="kpi"><span class="r">NFC-e</span><span class="v">' + int(qt(function (x) { return x.doc.mod === '65'; })) + '</span></div>' +
          '<div class="kpi"><span class="r">Notas de entrada</span><span class="v">' + int(qt(function (x) { return !x.propria; })) + '</span></div>' +
          '<div class="kpi"><span class="r">Canceladas/denegadas</span><span class="v">' + int(qt(function (x) { return x.doc.sit !== 'Autorizada'; })) + '</span></div></div>' +
          '<table class="apu-t"><tbody>' +
          '<tr><td>Débitos de ICMS (saídas)</td><td class="n">R$ ' + brl(res.deb) + '</td></tr><tr><td>Créditos de ICMS (entradas)</td><td class="n">R$ ' + brl(res.cred) + '</td></tr>' +
          '<tr><td><b>ICMS a recolher</b></td><td class="n"><b>R$ ' + brl(res.apurado) + '</b></td></tr><tr><td>Saldo credor para o mês seguinte</td><td class="n">R$ ' + brl(res.transp) + '</td></tr></tbody></table>' +
          '<div class="ferr"><button class="btn" type="button" id="spBaixar">Baixar ' + esc(nome) + '</button><span class="sub">' + int(res.linhas) + ' linhas · validar no PVA EFD ICMS/IPI</span></div>' +
          '<h2>Avisos para conferir</h2><ul>' + res.avisos.map(function (a) { return '<li>' + esc(a.t) + (a.n > 1 ? ' (' + int(a.n) + ' ocorrências)' : '') + '</li>'; }).join('') +
          (dados.ignoradas.semDest ? '<li>' + int(dados.ignoradas.semDest) + ' nota(s) de compra com outro destinatário ficaram de fora</li>' : '') +
          (dados.ignoradas.entradaFornecedor ? '<li>' + int(dados.ignoradas.entradaFornecedor) + ' nota(s) de entrada emitidas pelo fornecedor (devoluções) ficaram de fora: conferir</li>' : '') +
          (dados.ignoradas.semProt ? '<li>' + int(dados.ignoradas.semProt) + ' XML sem protocolo de autorização ficaram de fora</li>' : '') +
          '<li>Notas de entrada que não estão no portal não entram no arquivo. Confira se todas as compras do mês foram importadas.</li></ul></div>';
        $('spBaixar').onclick = function () { baixarBlob(new Blob([latin1(res.txt)], { type: 'text/plain' }), nome); };
      }).catch(function (e) { info('Não deu certo: ' + e.message, null); bt.disabled = false; });
    };
  };
  window.farolSpedGerar = gerar;   // usado nos testes
  window.farolSpedLerNota = lerNota;
})();
