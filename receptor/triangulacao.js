/* Farol Contábil — Triangulação: relatórios da Sefaz (PDF) × XML do portal × SPED do contador.
   Tudo roda no navegador; o PDF e o SPED não ficam guardados. Só o resumo do resultado vai para o banco. */
(function (G) {
  'use strict';
  /* ---------- leitura do PDF ---------- */
  // Relatórios impressos pelo "Microsoft Print to PDF" desenham cada letra como um contorno (não há texto).
  // Cada caractere tem sempre a mesma sequência de traços: é por ela que o caractere é reconhecido — exato, sem "adivinhar".
  var GLIFO = {
    'mllcclccllh': '1', 'mllccccccccclccccccccclh': '2', 'mlccccccclccccccclccccccccccccch': '3', 'mlllllllllllhmlllh': '4', 'mlccccccccllllllccccccch': '5',
    'mlcccccccccccccccccchmccccccccch': '6', 'mlllccclccclh': '7', 'mcccccccccccccccchmcccccccchmccccccccch': '8', 'mlccccccccccccccccccccchmcccccccch': '9',
    'mcccccccccccchmcccccccch': '0', 'mlllcclcclh': ',', 'mllllllllhmllcclh': 'A', 'mlccccclllccccccllllh': 'u', 'mlcccclllllllllllcccch': 't',
    'mccccccccchmcccccccch': 'o', 'mlllccclccccllh': 'r', 'mllllhmllllh': 'i', 'mllcllllllclllh': 'z', 'mcccccccccccccclccccccclcclchmccccccccclh': 'a',
    'mlcccccccccllllhmcccccccch': 'd'
  };
  function latin1(u8) { var s = '', P = 0x8000; for (var i = 0; i < u8.length; i += P) s += String.fromCharCode.apply(null, u8.subarray(i, i + P)); return s; }
  function bytesDe(s) { var b = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255; return b; }
  function inflar(bin) {
    var ds = new DecompressionStream('deflate'), w = ds.writable.getWriter();
    w.write(bin).catch(function () {}); w.close().catch(function () {});
    var r = ds.readable.getReader(), partes = [], tot = 0;
    var ler = function () { return r.read().then(function (x) { if (x.done) return; partes.push(x.value); tot += x.value.length; return ler(); }); };
    return ler().catch(function () { /* fim truncado: fica com o que saiu */ }).then(function () {
      var o = new Uint8Array(tot), p = 0; partes.forEach(function (a) { o.set(a, p); p += a.length; }); return latin1(o);
    });
  }
  // objetos do PDF → conteúdo de cada página, na ordem
  function paginasConteudo(u8) {
    var s = latin1(u8), O = {}, re = /(\d+)\s+0\s+obj\b/g, m;
    while ((m = re.exec(s))) {
      var ini = m.index + m[0].length, fim = s.indexOf('endobj', ini); if (fim < 0) break;
      var corpo = s.slice(ini, fim), i = corpo.indexOf('stream');
      if (i >= 0 && /\/Length/.test(corpo.slice(0, i))) {
        var j = i + 6; if (corpo.substr(j, 2) === '\r\n') j += 2; else if (/[\r\n]/.test(corpo[j])) j++;
        var dic = corpo.slice(0, i), len = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dic), raw = corpo.slice(j, corpo.lastIndexOf('endstream'));
        if (len && +len[1] <= raw.length) raw = raw.slice(0, +len[1]); else raw = raw.replace(/[\r\n]+$/, '');   // o Chrome recusa bytes sobrando depois do fim
        O[+m[1]] = { d: dic, raw: raw };
      } else O[+m[1]] = { d: corpo };
      re.lastIndex = fim;
    }
    var refs = function (t) { var r = [], x, q = /(\d+)\s+0\s+R/g; while ((x = q.exec(t))) r.push(+x[1]); return r; };
    var paginas = [];
    var andar = function (n, prof) {
      var o = O[n]; if (!o || prof > 30) return;
      if (/\/Type\s*\/Pages\b/.test(o.d)) { var k = /\/Kids\s*\[([^\]]*)\]/.exec(o.d); if (k) refs(k[1]).forEach(function (x) { andar(x, prof + 1); }); }
      else if (/\/Type\s*\/Page\b/.test(o.d)) { var c = /\/Contents\s*(\[[^\]]*\]|\d+\s+0\s+R)/.exec(o.d); paginas.push(c ? refs(c[1]) : []); }
    };
    Object.keys(O).forEach(function (n) { var d = O[n].d; if (/\/Type\s*\/Pages\b/.test(d) && !/\/Parent/.test(d)) andar(+n, 0); });
    return Promise.all(paginas.map(function (lista) {
      return Promise.all(lista.map(function (n) {
        var o = O[n]; if (!o || o.raw == null) return '';
        return /FlateDecode/.test(o.d) ? inflar(bytesDe(o.raw)) : Promise.resolve(o.raw);
      })).then(function (p) { return p.join('\n'); });
    }));
  }
  var BLOCO = /q\s+1\.0+ 0\.0+ 0\.0+ 1\.0+ (-?[\d.]+) (-?[\d.]+) cm\s+[\d. ]+rg\s+([\s\S]*?)\s+f\s+Q/g;
  // glifos de uma página → linhas de texto (colunas separadas por espaço)
  function linhasDosGlifos(c) {
    var gs = [], m; BLOCO.lastIndex = 0;
    while ((m = BLOCO.exec(c))) {
      var tx = +m[1], ty = +m[2], t = m[3].match(/-?\d+\.\d+|[mlch]\b/g) || [], ops = '', xs = [], ys = [], n = [];
      t.forEach(function (v) { if (/^[mlch]$/.test(v)) ops += v; else n.push(+v); });
      for (var i = 0; i + 1 < n.length; i += 2) { xs.push(n[i]); ys.push(n[i + 1]); }
      if (!xs.length) continue;
      gs.push({ ch: GLIFO[ops] || '?', x0: tx + Math.min.apply(null, xs), x1: tx + Math.max.apply(null, xs), yc: ty + (Math.min.apply(null, ys) + Math.max.apply(null, ys)) / 2 });
    }
    return agrupar(gs, 4, 4);
  }
  function agrupar(gs, tolY, vao) {
    gs.sort(function (a, b) { return a.yc - b.yc; });
    var linhas = [], cur = null, base = 0;
    gs.forEach(function (g) { if (!cur || Math.abs(g.yc - base) > tolY) { cur = []; linhas.push(cur); base = g.yc; } cur.push(g); });
    return linhas.map(function (l) {
      l.sort(function (a, b) { return a.x0 - b.x0; });
      var s = '';
      l.forEach(function (g, i) { if (i && g.x0 - l[i - 1].x1 > vao) s += ' '; s += g.ch; });
      return s;
    });
  }
  // PDF com texto de verdade (ex.: "Salvar como PDF" do Chrome): lido com o PDF.js
  var PDFJS = ['https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js', 'sha384-/1qUCSGwTur9vjf/z9lmu/eCUYbpOTgSjmpbMQZ1/CtX2v/WcAIKqRv+U1DUCG6e'];
  var PDFJS_W = ['https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js', 'sha384-SnzOobpRMLXZ52iJvZm/C0fYw0OQemTXzTjIsdsfMcrCtCEe9qgzxTd3RSklO5x2'];
  var pdfjsP = null;
  function carregarPdfJs() {
    if (G.pdfjsLib) return Promise.resolve(G.pdfjsLib);
    if (pdfjsP) return pdfjsP;
    pdfjsP = new Promise(function (ok, falha) {
      var el = document.createElement('script'); el.src = PDFJS[0]; el.integrity = PDFJS[1]; el.crossOrigin = 'anonymous';
      el.onload = ok; el.onerror = function () { falha(new Error('Não foi possível carregar o leitor de PDF. Verifique a internet.')); }; document.head.appendChild(el);
    }).then(function () {
      return fetch(PDFJS_W[0], { integrity: PDFJS_W[1], mode: 'cors' }).then(function (r) { return r.blob(); }).then(function (b) {
        G.pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(b); return G.pdfjsLib;
      });
    });
    pdfjsP.catch(function () { pdfjsP = null; });
    return pdfjsP;
  }
  function linhasPdfJs(u8) {
    return carregarPdfJs().then(function (L) {
      return L.getDocument({ data: u8, isEvalSupported: false, disableFontFace: true }).promise.then(function (doc) {
        var ps = []; for (var i = 1; i <= doc.numPages; i++) ps.push(i);
        return ps.reduce(function (p, n) { return p.then(function (acc) {
          return doc.getPage(n).then(function (pg) { return pg.getTextContent(); }).then(function (tc) {
            var gs = [];
            tc.items.forEach(function (it) {
              var tx = it.str; if (!tx || !tx.trim()) return;
              var x = it.transform[4], y = -it.transform[5], w = it.width || tx.length * 4, cw = w / tx.length;
              // cada caractere vira um "glifo" para reaproveitar o agrupamento
              for (var k = 0; k < tx.length; k++) if (tx[k] !== ' ') gs.push({ ch: tx[k], x0: x + k * cw, x1: x + (k + 1) * cw - cw * 0.2, yc: y });
            });
            acc.push(agrupar(gs, 2.5, 6)); return acc;
          });
        }); }, Promise.resolve([]));
      });
    });
  }

  /* ---------- interpretação do relatório ---------- */
  function dv(k) { var s = 0, w = 2; for (var i = 42; i >= 0; i--) { s += (+k[i]) * w; w = w === 9 ? 2 : w + 1; } var r = s % 11; return r < 2 ? 0 : 11 - r; }
  function chaveOk(k) { return /^\d{44}$/.test(k) && dv(k) === +k[43]; }
  function situacao(t) {
    t = String(t || '').replace(/[^A-Za-z?áéíóúãõç]/g, '');
    if (/^autorizad/i.test(t)) return 'Autorizada';
    if (/^cancelad/i.test(t) || /^\?a\?\?\?\?ada$/.test(t)) return 'Cancelada';
    if (/^denegad/i.test(t) || /^\?\?\?\?\?ada$/.test(t)) return 'Denegada';
    return t ? 'Outra (' + t.replace(/\?/g, '·') + ')' : '';
  }
  function centavos(t) { var d = String(t || '').replace(/\D/g, ''); return d ? Math.round(+d) / 100 : 0; }
  // linhas das páginas → relatório
  function interpretar(paginas, nome) {
    var R = { arquivo: nome, docs: [], cnpj: '', ini: '', fim: '', rodape: null, invalidas: 0, paginas: paginas.length };
    var candRodape = null;
    paginas.forEach(function (linhas, ip) {
      linhas.forEach(function (l) {
        var m = /^(\d{44})\s*(.*)$/.exec(l.trim());
        if (!m) {
          var sl = l.replace(/\s/g, '');
          if (!R.ini) { var p = /(\d{2})\/?(\d{2})\/?(\d{4})a(\d{2})\/?(\d{2})\/?(\d{4})/.exec(sl); if (p) { R.ini = p[3] + '-' + p[2] + '-' + p[1]; R.fim = p[6] + '-' + p[5] + '-' + p[4]; } }
          if (!R.cnpj) { var c = /(?:^|\D)(\d{14})(?:\D|$)/.exec(l.replace(/[.\/-]/g, '')); if (c) R.cnpj = c[1]; }
          return;
        }
        var k = m[1];
        if (!chaveOk(k)) { R.invalidas++; return; }
        var resto = m[2].replace(/\s/g, ''), num = String(+k.slice(25, 34)), serie = String(+k.slice(22, 25));
        if (resto.indexOf(num) === 0) resto = resto.slice(num.length);
        if (resto.indexOf(serie) === 0) resto = resto.slice(serie.length);
        var d = /^(\d{2})\/?(\d{2})\/?(\d{4})([\s\S]*?)((?:\d[\d.]*)?\d,\d{2})?$/.exec(resto);
        R.docs.push({ chave: k, mod: k.slice(20, 22), emit: k.slice(6, 20), num: +num, serie: serie, data: d ? d[3] + '-' + d[2] + '-' + d[1] : '', sit: situacao(d ? d[4] : ''), valor: d && d[5] ? centavos(d[5]) : 0, arq: nome });
      });
    });
    // rodapé (só na última página): é a última linha do relatório — "Nº de Documentos: 118  Valor total: R$ 678.679,37"
    var ult = (paginas.length ? paginas[paginas.length - 1] : []).filter(function (x) { return /\d/.test(x); }), lr = ult.length ? ult[ult.length - 1] : '';
    var gr = /^\d{44}/.test(lr.trim()) ? [] : (lr.replace(/R\$/g, ' ').match(/\d+/g) || []);
    if (gr.length >= 3 && gr[gr.length - 1].length === 2 && !/\d{11,}/.test(lr.replace(/\s/g, ''))) candRodape = { grupos: gr };
    if (candRodape) {
      var g = candRodape.grupos; R.rodape = { qtd: +g[0], total: centavos(g.slice(1).join('')) };
    }
    // a mesma nota repetida (relatórios sobrepostos) conta uma vez
    var vis = {}; R.docs = R.docs.filter(function (x) { if (vis[x.chave]) return false; vis[x.chave] = 1; return true; });
    return R;
  }
  function lerRelatorio(arquivo) {
    return arquivo.arrayBuffer().then(function (ab) {
      var u8 = new Uint8Array(ab);
      if (latin1(u8.subarray(0, 5)) !== '%PDF-') throw new Error(arquivo.name + ': não é um PDF.');
      return paginasConteudo(u8).then(function (cont) {
        var pags = cont.map(linhasDosGlifos), R = interpretar(pags, arquivo.name);
        if (R.docs.length || R.rodape) { R.leitura = 'desenho'; return R; }
        return linhasPdfJs(u8).then(function (p2) { var R2 = interpretar(p2, arquivo.name); R2.leitura = 'texto'; return R2; });
      });
    });
  }

  /* ---------- SPED (EFD ICMS/IPI) do contador ---------- */
  function lerSped(arquivo) {
    return arquivo.arrayBuffer().then(function (ab) {
      var s = new TextDecoder('latin1').decode(ab), S = { arquivo: arquivo.name, docs: [], cnpj: '', ini: '', fim: '', semNfce: true };
      var dt = function (x) { return /^\d{8}$/.test(x) ? x.slice(4, 8) + '-' + x.slice(2, 4) + '-' + x.slice(0, 2) : ''; };
      s.split(/\r?\n/).forEach(function (l) {
        if (l.slice(0, 6) === '|0000|') { var z = l.split('|'); S.ini = dt(z[4]); S.fim = dt(z[5]); S.cnpj = z[7] || ''; return; }
        if (l.slice(0, 6) !== '|C100|') return;
        var f = l.split('|');   // 2 IND_OPER 3 IND_EMIT 5 COD_MOD 6 COD_SIT 7 SER 8 NUM_DOC 9 CHV 10 DT_DOC 12 VL_DOC
        if (!/^(55|65)$/.test(f[5])) return;
        if (f[5] === '65') S.semNfce = false;
        var sit = { '00': 'Autorizada', '01': 'Autorizada', '06': 'Autorizada', '07': 'Autorizada', '08': 'Autorizada', '02': 'Cancelada', '03': 'Cancelada', '04': 'Denegada', '05': 'Inutilizada' }[f[6]] || ('COD_SIT ' + f[6]);
        S.docs.push({ chave: chaveOk(f[9] || '') ? f[9] : '', mod: f[5], oper: f[2], emitProprio: f[3] === '0', num: +f[8] || 0, serie: String(+f[7] || 0), data: dt(f[10]), valor: Number(String(f[12] || '0').replace(',', '.')) || 0, sit: sit });
      });
      if (!S.ini) throw new Error(arquivo.name + ': não parece um arquivo do SPED Fiscal (falta o registro 0000).');
      return S;
    });
  }

  /* ---------- confronto ---------- */
  var CAT = { nfe: 'NF-e emitidas', compra: 'NF-e recebidas', nfce: 'NFC-e' };
  function categoria(chave, cnpj) { var mod = chave.slice(20, 22); return mod === '65' ? 'nfce' : chave.slice(6, 20) === cnpj ? 'nfe' : 'compra'; }
  function mesmoValor(a, b) { return Math.abs((a || 0) - (b || 0)) < 0.005; }
  function sitBase(s) { return /^Cancelada|^Denegada|^Autorizada/.test(s || '') ? s : (s || ''); }
  /* rel: relatórios lidos; portal: [{chave, data, valor, sit, tipo, destDoc}]; sped: SPED lido ou null
     devolve { cats: {cat:{sefaz, portal, sped, cobertura}}, divergencias: [...] } */
  function confrontar(cnpj, rels, portal, sped, mes) {
    var cob = {}, sefaz = {};
    rels.forEach(function (R) {
      R.docs.forEach(function (d) {
        var c = categoria(d.chave, cnpj); d.cat = c; sefaz[d.chave] = d;
        var p = cob[c] = cob[c] || [];
        if (R.ini && R.fim) p.push([R.ini, R.fim]); else if (/^\d{4}-\d{2}-\d{2}$/.test(d.data)) p.push([d.data, d.data]);
      });
      if (!R.docs.length && R.ini) { /* página só com rodapé: ainda marca o período (categoria desconhecida) */ }
    });
    var dentro = function (cat, data) { return (cob[cat] || []).some(function (p) { return data >= p[0] && data <= p[1]; }); };
    var porChaveP = {}; portal.forEach(function (d) { if (d.chave) porChaveP[d.chave] = d; });
    var porChaveS = {}; if (sped) sped.docs.forEach(function (d) { if (d.chave) porChaveS[d.chave] = d; });
    var div = [], add = function (tipo, cat, d, extra) {
      var x = { tipo: tipo, cat: CAT[cat] || cat, num: d.num || '', serie: d.serie || '', data: d.data || '', chave: d.chave || '', arquivo: d.arq || '' };
      for (var k in extra) x[k] = extra[k]; div.push(x);
    };
    var tot = {}, conta = function (cat, lado, d) {
      var t = tot[cat] = tot[cat] || { sefaz: { q: 0, v: 0, canc: 0 }, portal: { q: 0, v: 0, canc: 0 }, sped: { q: 0, v: 0, canc: 0 } };
      t[lado].q++; if (d.sit === 'Autorizada') t[lado].v += d.valor || 0; else t[lado].canc++;
    };
    var spedSemNfce = sped && sped.semNfce;
    // 1) cada nota da Sefaz
    Object.keys(sefaz).forEach(function (k) {
      var s = sefaz[k], p = porChaveP[k], c = s.cat; conta(c, 'sefaz', s);
      if (!p) add(s.sit === 'Autorizada' ? 'Falta o XML no portal' : 'Falta o XML no portal (' + s.sit.toLowerCase() + ' na Sefaz)', c, s, { vSefaz: s.valor, sitSefaz: s.sit, grave: s.sit === 'Autorizada' });
      else {
        if (sitBase(p.sit) !== s.sit) add('Situação diferente', c, s, { sitSefaz: s.sit, sitPortal: p.sit, vSefaz: s.valor, vPortal: p.valor, grave: true });
        else if (s.sit === 'Autorizada' && !mesmoValor(s.valor, p.valor)) add('Valor diferente', c, s, { vSefaz: s.valor, vPortal: p.valor, dif: Math.round((p.valor - s.valor) * 100) / 100, grave: true });
        if (p.data && s.data && p.data !== s.data) add('Data diferente', c, s, { dataPortal: p.data, vSefaz: s.valor });
      }
      if (sped && !(c === 'nfce' && spedSemNfce)) {
        var q = porChaveS[k];
        if (!q) { if (s.sit === 'Autorizada' || s.sit === 'Cancelada') add(c === 'compra' ? 'Não escriturada no SPED (pode ter entrado em outro mês)' : 'Falta no SPED', c, s, { vSefaz: s.valor, sitSefaz: s.sit, grave: c !== 'compra' }); }
        else if (q.sit !== s.sit) add('Situação diferente no SPED', c, s, { sitSefaz: s.sit, sitSped: q.sit, grave: true });
        else if (s.sit === 'Autorizada' && !mesmoValor(s.valor, q.valor)) add('Valor diferente no SPED', c, s, { vSefaz: s.valor, vSped: q.valor, dif: Math.round((q.valor - s.valor) * 100) / 100, grave: true });
      }
    });
    // 2) notas do portal que a Sefaz não listou (só dentro do período dos relatórios)
    portal.forEach(function (p) {
      var c = p.tipo; if (!CAT[c] || !p.chave) return;
      if (!dentro(c, p.data)) return;
      if (c === 'compra' && p.destDoc && p.destDoc !== cnpj) return;   // nota em que o cliente não é o destinatário
      conta(c, 'portal', p);
      if (!sefaz[p.chave]) add('Está no portal e não no relatório da Sefaz', c, { num: p.n, serie: p.serie, data: p.data, chave: p.chave }, { vPortal: p.valor, sitPortal: p.sit, grave: p.sit === 'Autorizada' });
    });
    // 3) SPED: notas que a Sefaz não listou
    if (sped) sped.docs.forEach(function (d) {
      var c = d.chave ? categoria(d.chave, cnpj) : (d.mod === '65' ? 'nfce' : d.emitProprio ? 'nfe' : 'compra');
      if (!dentro(c, d.data)) return;
      conta(c, 'sped', d);
      if (d.chave && !sefaz[d.chave]) add('Está no SPED e não no relatório da Sefaz', c, d, { vSped: d.valor, sitSped: d.sit, grave: d.sit === 'Autorizada' });
    });
    if (sped && spedSemNfce && Object.keys(sefaz).some(function (k) { return sefaz[k].cat === 'nfce'; }))
      div.push({ tipo: 'O SPED não traz as NFC-e (C100 modelo 65)', cat: CAT.nfce, num: '', serie: '', data: '', chave: '', arquivo: sped.arquivo, grave: true });
    // cobertura do mês
    var buracos = {};
    Object.keys(cob).forEach(function (c) {
      var p = cob[c].slice().sort(function (a, b) { return a[0] < b[0] ? -1 : 1; }), ini = mes + '-01', fimMes = ultimoDia(mes), falta = [], cur = ini;
      p.forEach(function (x) { if (x[0] > cur) falta.push([cur, antes(x[0])]); if (depois(x[1]) > cur) cur = depois(x[1]); });
      if (cur <= fimMes) falta.push([cur, fimMes]);
      buracos[c] = falta.filter(function (f) { return f[0] <= f[1] && f[0] <= fimMes && f[1] >= ini; });
    });
    return { totais: tot, divergencias: div, buracos: buracos, cobertura: cob };
  }
  function ultimoDia(mes) { var a = +mes.slice(0, 4), m = +mes.slice(5, 7); return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10); }
  function somaDia(d, n) { var x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); }
  function antes(d) { return somaDia(d, -1); }
  function depois(d) { return somaDia(d, 1); }

  G.farolTri = { lerRelatorio: lerRelatorio, lerSped: lerSped, confrontar: confrontar, interpretar: interpretar, paginasConteudo: paginasConteudo, linhasDosGlifos: linhasDosGlifos, chaveOk: chaveOk, CAT: CAT };
})(typeof window !== 'undefined' ? window : globalThis);

/* ---------- tela "Triangulação" do cliente ---------- */
(function () {
  if (typeof document === 'undefined') return;
  var T = window.farolTri;
  function regimeCod(u) {
    var inf = DADOS.regimes && DADOS.regimes[chaveUnid(u.contabilidade, rotuloPainel(u))];
    var r = IND[ATUAL.mes] && IND[ATUAL.mes].itens.filter(function (i) { return i.contabilidade === u.contabilidade && i.cliente === u.cliente && (i.subpasta || '') === (u.subpasta || ''); })[0];
    return String(inf || (r && r.regime) || (String(RESUMO && RESUMO.crt) === '3' ? 'NORMAL' : '')).toUpperCase();
  }
  function alvo(u) { return [u.contabilidade, u.cliente, u.subpasta || '']; }
  function dataBr(d) { return d ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : ''; }
  function periodo(p) { return dataBr(p[0]) + (p[1] !== p[0] ? ' a ' + dataBr(p[1]) : ''); }

  // Fase de teste: todo problema aparece com um código, para o contador mandar a foto da tela
  var ERROS_TRI = {
    'TRI-01': 'PDF não reconhecido', 'TRI-02': 'Relatório de outra empresa', 'TRI-03': 'Relatório de outro mês', 'TRI-04': 'SPED não aceito',
    'TRI-05': 'Falha ao buscar os XML do portal', 'TRI-06': 'Falha na conferência', 'TRI-07': 'Resultado não foi salvo', 'TRI-08': 'Leitura do PDF com falha'
  };
  function comCodigo(cod, msg) { var e = new Error(msg); e.codigo = cod; return e; }
  function caixaErro(cod, msg) {
    var agora = new Date();
    return '<div class="tri-erro" role="alert"><b>Erro ' + esc(cod) + ' — ' + esc(ERROS_TRI[cod] || 'Erro') + '</b><div>' + esc(msg) + '</div>' +
      '<div class="sub">Portal ' + esc(window.VERSAO_PORTAL || '') + ' · ' + esc(agora.toLocaleString('pt-BR')) + ' · ' + esc((ATUAL.u && ATUAL.u.cliente) || '') + ' · ' + esc(ATUAL.mes || '') + '</div>' +
      '<div class="tri-foto">📷 Tire uma foto desta tela, destacando este erro, e envie para a Cem Por Um Sistemas. Assim corrigimos rápido.</div></div>';
  }

  window.telaTri = function (c) {
    var u = ATUAL.u, mes = ATUAL.mes, cnpj = soDig(RESUMO && RESUMO.cnpj), reg = regimeCod(u), lp = /PRESUMIDO|REAL|NORMAL/.test(reg);
    c.innerHTML = '<div class="tri-teste"><b>🧪 Em teste</b> — Esta conferência está em fase de testes. Use e confira o resultado: se aparecer algum erro ou algo que não pareça certo, tire uma foto da tela mostrando o código do erro e envie para a Cem Por Um Sistemas.</div>' +
      '<div class="card"><h2>Triangulação de ' + esc(nomeMes(mes)) + '</h2>' +
      '<p class="nota">Confere, nota por nota, os relatórios de emissões da Sefaz com os XML que estão no portal' + (lp ? ' e com o SPED Fiscal transmitido' : '') +
      ': chave, número, data, valor e situação. Baixe na Sefaz os relatórios do mês (NF-e emitidas, NF-e recebidas e NFC-e, de cada quinzena) em PDF e suba todos aqui de uma vez.' +
      ' Os arquivos são lidos aqui no seu navegador e não ficam guardados: só o resultado da conferência fica salvo no portal.</p>' +
      '<div class="tri-arqs"><div><div class="sub">1. Relatórios da Sefaz (PDF)</div><label class="btn sec tri-arq">📄 Escolher os PDFs<input type="file" id="triPdf" accept="application/pdf,.pdf" multiple></label><div class="tri-nomes" id="triPdfN">nenhum arquivo escolhido</div></div>' +
      '<div><div class="sub">2. SPED Fiscal transmitido (.txt)' + (lp ? ' — Lucro Presumido/Real' : ' — opcional') + '</div><label class="btn sec tri-arq">🗂 Escolher o SPED<input type="file" id="triSped" accept=".txt,text/plain"></label><div class="tri-nomes" id="triSpedN">nenhum arquivo escolhido</div></div></div>' +
      '<div class="ferr"><button class="btn" type="button" id="triIr">Conferir</button><div class="barra hidden" id="triBarra"><i></i></div><span class="sub" id="triInfo"></span></div></div>' +
      '<div id="triErro"></div><div id="triRes"></div><div class="card"><h2>Conferências já feitas neste mês</h2><div id="triHist" class="nota">Carregando…</div></div>';
    var nomes = function (inp, alvoN) { var l = Array.prototype.slice.call(inp.files || []); $(alvoN).innerHTML = l.length ? l.map(function (f) { return '✔ ' + esc(f.name); }).join('<br>') : 'nenhum arquivo escolhido'; };
    $('triPdf').onchange = function () { nomes(this, 'triPdfN'); }; $('triSped').onchange = function () { nomes(this, 'triSpedN'); };
    var info = function (t, p) { if (!$('triInfo')) return; $('triInfo').textContent = t; var b = $('triBarra'); if (p == null) b.classList.add('hidden'); else { b.classList.remove('hidden'); b.firstChild.style.width = Math.round(100 * p) + '%'; } };
    var historico = function () {
      chamar('portalTriLista', TOKEN, alvo(u), mes).then(function (l) {
        if (!$('triHist')) return;
        $('triHist').innerHTML = !l.length ? 'Nenhuma ainda.' : '<div class="tbl"><table><thead><tr><th>Quando</th><th>Quem</th><th>Resultado</th><th>Arquivos</th><th></th></tr></thead><tbody>' + l.map(function (x, i) {
          var r = x.resultado || {};
          return '<tr><td>' + esc(new Date(x.criado_em).toLocaleString('pt-BR')) + '</td><td>' + esc(x.criado_por) + '</td><td>' + (r.ok ? '<span class="pill ok">Tudo confere</span>' : '<span class="pill bad">' + int(r.nGraves || 0) + ' divergência(s)</span>') +
            '</td><td>' + esc((r.arquivos || []).map(function (a) { return a.nome; }).concat(r.sped ? [r.sped.arquivo] : []).join(', ')) + '</td><td><button class="btn sec" type="button" data-h="' + i + '">Ver</button></td></tr>';
        }).join('') + '</tbody></table></div>';
        $('triHist').querySelectorAll('[data-h]').forEach(function (b) { b.onclick = function () { mostrar(l[+b.dataset.h].resultado, true); }; });
      }).catch(function (e) { if ($('triHist')) $('triHist').textContent = e.message; });
    };
    historico();

    $('triIr').onclick = function () {
      var bt = this, pdfs = Array.prototype.slice.call($('triPdf').files || []), sp = ($('triSped').files || [])[0];
      if (!pdfs.length) { info('Escolha os relatórios da Sefaz em PDF.', null); return; }
      if (!cnpj) { info('O CNPJ do cliente não foi identificado neste mês.', null); return; }
      bt.disabled = true; $('triErro').innerHTML = ''; $('triRes').innerHTML = '';
      var rels = [], avisos = [], sped = null, i = 0;
      var lerProx = function () {
        if (i >= pdfs.length) return Promise.resolve();
        var f = pdfs[i++]; info('Lendo ' + f.name + '…', 0.3 * i / pdfs.length);
        return T.lerRelatorio(f).then(function (R) {
          if (!R.docs.length && !R.rodape) avisos.push('[TRI-01] ' + f.name + ': nenhuma nota reconhecida. Confira se é o relatório de notas da Sefaz.');
          else if (R.cnpj && R.cnpj !== cnpj) avisos.push('[TRI-02] ' + f.name + ': é de outra empresa (CNPJ ' + fmtDoc(R.cnpj) + ') e ficou de fora.');
          else if (R.ini && R.ini.slice(0, 7) !== mes) avisos.push('[TRI-03] ' + f.name + ': é de ' + periodo([R.ini, R.fim]) + ', fora de ' + nomeMes(mes) + ', e ficou de fora.');
          else rels.push(R);
        }).catch(function (e) { avisos.push('[' + (/leitor de PDF/.test(e.message) ? 'TRI-08' : 'TRI-01') + '] ' + f.name + ': ' + e.message); }).then(lerProx);
      };
      lerProx().then(function () {
        if (!sp) return;
        info('Lendo o SPED…', 0.32);
        return T.lerSped(sp).then(function (S) {
          if (soDig(S.cnpj) !== cnpj) avisos.push('[TRI-04] ' + sp.name + ': o SPED é de outra empresa (CNPJ ' + fmtDoc(S.cnpj) + ') e ficou de fora.');
          else if (S.ini.slice(0, 7) !== mes) avisos.push('[TRI-04] ' + sp.name + ': o SPED é de ' + periodo([S.ini, S.fim]) + ' e ficou de fora.');
          else sped = S;
        }).catch(function (e) { avisos.push('[TRI-04] ' + e.message); });
      }).then(function () {
        if (!rels.length) throw comCodigo(avisos.length ? avisos[0].slice(1, 7) : 'TRI-01', 'Nenhum relatório pôde ser usado. ' + avisos.map(function (x) { return x.replace(/^\[TRI-\d\d\] /, ''); }).join(' '));
        var ck = chaveUnid(u.contabilidade, rotuloPainel(u));
        if (!BUSCA || BUSCA.ck !== ck) BUSCA = { ck: ck, meses: {}, docs: [], porChave: {}, sel: {}, ord: 'data', asc: false, cnpj: RESUMO && RESUMO.cnpj };
        var meses = [mes], prox = (function () { var a = +mes.slice(0, 4), m = +mes.slice(5, 7) + 1; if (m > 12) { m = 1; a++; } return a + '-' + String(m).padStart(2, '0'); })();
        if (u.meses.indexOf(prox) >= 0) meses.push(prox);   // compra emitida no mês e lançada no seguinte
        return meses.reduce(function (p, m) { return p.then(function () { return carregarMesBusca(u, m, function (t, q) { info(t, q == null ? null : 0.35 + 0.6 * q); }); }); }, Promise.resolve())
          .catch(function (e) { throw comCodigo('TRI-05', e.message); });
      }).then(function () {
        info('Conferindo…', 0.97);
        var portal = BUSCA.docs.filter(function (d) { return /^(nfe|nfce|compra)$/.test(d.tipo) && d.chave; }).map(function (d) {
          return { chave: d.chave, data: d.data, valor: d.valor, sit: d.sit, tipo: d.tipo, n: d.n, serie: d.serie, destDoc: soDig(d.destDoc) };
        });
        var C; try { C = T.confrontar(cnpj, rels, portal, sped, mes); } catch (e) { console.error('TRI', e && e.stack); throw comCodigo('TRI-06', e.message); }
        var arquivos = rels.map(function (R) {
          var soma = R.docs.reduce(function (a, d) { return a + d.valor; }, 0), somaAut = R.docs.reduce(function (a, d) { return a + (d.sit === 'Autorizada' ? d.valor : 0); }, 0);
          var x = { nome: R.arquivo, qtd: R.docs.length, ini: R.ini, fim: R.fim, rodape: R.rodape, invalidas: R.invalidas, leitura: R.leitura };
          if (!R.rodape) x.estado = 'sem a última página (rodapé com o total): não dá para saber se veio completo';
          else if (R.rodape.qtd !== R.docs.length) x.estado = 'faltam páginas: lidas ' + int(R.docs.length) + ' de ' + int(R.rodape.qtd) + ' notas';
          else if (Math.abs(R.rodape.total - soma) > 0.009 && Math.abs(R.rodape.total - somaAut) > 0.009) x.estado = 'soma lida (R$ ' + brl(soma) + ') não bate com o total do rodapé (R$ ' + brl(R.rodape.total) + ')';
          else x.conferido = true;
          if (R.invalidas) x.estado = (x.estado ? x.estado + '; ' : '') + int(R.invalidas) + ' linha(s) com chave ilegível';
          return x;
        });
        var faltaCat = ['nfe', 'compra', 'nfce'].filter(function (k) { return !C.cobertura[k] && portal.some(function (p) { return p.tipo === k && p.data && p.data.slice(0, 7) === mes; }); });
        var graves = C.divergencias.filter(function (d) { return d.grave; }).length;
        var buracos = []; Object.keys(C.buracos).forEach(function (k) { C.buracos[k].forEach(function (b) { buracos.push(T.CAT[k] + ': ' + periodo(b)); }); });
        var res = { versao: 1, mes: mes, regime: reg, arquivos: arquivos, sped: sped ? { arquivo: sped.arquivo, qtd: sped.docs.length } : null, faltaSped: lp && !sped,
          totais: C.totais, buracos: buracos, semRelatorio: faltaCat.map(function (k) { return T.CAT[k]; }), avisos: avisos, nDiv: C.divergencias.length, nGraves: graves,
          divergencias: C.divergencias.slice(0, 400) };
        res.ok = !graves && !buracos.length && !res.semRelatorio.length && !res.faltaSped && arquivos.every(function (a) { return a.conferido; });
        info('', null); bt.disabled = false;
        mostrar(res, false);
        chamar('portalTriSalvar', TOKEN, alvo(u), mes, res).then(historico).catch(function (e) { if ($('triErro')) $('triErro').innerHTML = caixaErro('TRI-07', 'O resultado apareceu, mas não foi salvo no histórico: ' + e.message); });
      }).catch(function (e) { console.error('TRI', e && e.stack); info('', null); bt.disabled = false; if ($('triErro')) $('triErro').innerHTML = caixaErro(e.codigo || 'TRI-06', e.message); });
    };

    function mostrar(res, doHistorico) {
      var el = $('triRes'); if (!el) return;
      var lin = function (cat, k) {
        var t = res.totais[k]; if (!t) return '';
        var cel = function (x, usar) { return usar ? '<td class="n">' + int(x.q) + (x.canc ? ' <span class="sub">(' + int(x.canc) + ' canc.)</span>' : '') + '</td><td class="n">R$ ' + brl(x.v) + '</td>' : '<td class="n">—</td><td class="n">—</td>'; };
        var difs = res.divergencias.filter(function (d) { return d.cat === cat && d.grave; }).length;
        return '<tr><td><b>' + esc(cat) + '</b></td>' + cel(t.sefaz, true) + cel(t.portal, true) + cel(t.sped, !!res.sped) + '<td>' + (difs ? '<span class="pill bad">' + int(difs) + ' divergência(s)</span>' : '<span class="pill ok">confere</span>') + '</td></tr>';
      };
      var h = '<div class="card">' + (doHistorico ? '<p class="sub">Resultado salvo de uma conferência anterior.</p>' : '') +
        (res.ok ? '<p class="aviso ok" style="font-size:16px"><b>✔ Tudo confere.</b> As notas dos relatórios da Sefaz batem com os XML do portal' + (res.sped ? ' e com o SPED' : '') + ', em número, chave, data, valor e situação.</p>'
          : '<p class="aviso bad" style="font-size:16px"><b>' + (res.nGraves ? int(res.nGraves) + ' divergência(s) encontrada(s).' : 'A conferência ficou incompleta.') + '</b> Veja abaixo o que não bateu e onde está.</p>') +
        '<div class="tbl"><table class="apu-t"><thead><tr><th>Documentos</th><th class="n">Sefaz</th><th class="n">valor</th><th class="n">Portal (XML)</th><th class="n">valor</th><th class="n">SPED</th><th class="n">valor</th><th></th></tr></thead><tbody>' +
        lin('NF-e emitidas', 'nfe') + lin('NF-e recebidas', 'compra') + lin('NFC-e', 'nfce') + '</tbody></table></div>' +
        '<p class="nota">Quantidades dentro do período coberto pelos relatórios. Os valores somam só as notas autorizadas.</p>';
      var avisos = [];
      res.arquivos.forEach(function (a) { avisos.push((a.conferido ? '✔ ' : '⚠ ') + '<b>' + esc(a.nome) + '</b> — ' + (a.ini ? periodo([a.ini, a.fim]) + ' · ' : '') + int(a.qtd) + ' nota(s) lida(s)' + (a.conferido ? ', conferido com o rodapé da Sefaz' : ': ' + esc(a.estado))); });
      if (res.sped) avisos.push('✔ <b>' + esc(res.sped.arquivo) + '</b> — SPED com ' + int(res.sped.qtd) + ' nota(s) (C100)');
      if (res.faltaSped) avisos.push('⚠ Cliente do ' + esc(NOME_REG[res.regime] || res.regime) + ': suba o SPED Fiscal transmitido para fechar a triangulação.');
      res.buracos.forEach(function (b) { avisos.push('⚠ Período sem relatório da Sefaz — ' + esc(b)); });
      res.semRelatorio.forEach(function (b) { avisos.push('⚠ Faltou o relatório de ' + esc(b) + ' (o portal tem notas desse tipo no mês).'); });
      (res.avisos || []).forEach(function (a) { var m = /^\[(TRI-\d\d)\] ([\s\S]*)$/.exec(a); avisos.push(m ? '<span class="tri-cod">Erro ' + m[1] + '</span> ' + esc(m[2]) : '⚠ ' + esc(a)); });
      if ((res.avisos || []).some(function (a) { return /^\[TRI-/.test(a); })) avisos.push('<span class="tri-foto">📷 Algum arquivo deu erro: tire uma foto desta tela, destacando o erro, e envie para a Cem Por Um Sistemas.</span>');
      h += '<h2>Arquivos</h2><ul class="tri-l">' + avisos.map(function (a) { return '<li>' + a + '</li>'; }).join('') + '</ul></div>';
      if (res.divergencias.length) {
        h += '<div class="card"><h2>O que não bateu</h2>' + (res.nDiv > res.divergencias.length ? '<p class="nota">Mostrando as primeiras ' + int(res.divergencias.length) + ' de ' + int(res.nDiv) + '.</p>' : '') +
          '<div class="ferr"><input type="search" id="triF" placeholder="Filtrar…" aria-label="Filtrar divergências"><button class="btn sec" type="button" id="triCsv">Exportar para Excel (CSV)</button></div><div id="triT"></div></div>';
      }
      el.innerHTML = h;
      if (res.divergencias.length) {
        var cols = [['tipo', 'Divergência'], ['cat', 'Documento'], ['num', 'Número'], ['serie', 'Série'], ['data', 'Data', 'data'], ['vSefaz', 'Valor Sefaz', 'brl'], ['vPortal', 'Valor no XML', 'brl'], ['vSped', 'Valor no SPED', 'brl'],
          ['dif', 'Diferença', 'brl'], ['sitTxt', 'Situação'], ['chave', 'Chave de acesso', 'm'], ['arquivo', 'Relatório']];
        var dados = res.divergencias.map(function (d) {
          var y = {}; for (var k in d) y[k] = d[k];
          y.sitTxt = [d.sitSefaz ? 'Sefaz: ' + d.sitSefaz : '', d.sitPortal ? 'XML: ' + d.sitPortal : '', d.sitSped ? 'SPED: ' + d.sitSped : '', d.dataPortal ? 'data no XML: ' + dataBr(d.dataPortal) : ''].filter(Boolean).join(' · ');
          ['vSefaz', 'vPortal', 'vSped', 'dif'].forEach(function (k) { if (y[k] == null) y[k] = null; });
          return y;
        });
        var tb = tabela($('triT'), cols, dados, 'tipo', false);
        $('triF').oninput = function () { tb.filtrar(this.value); };
        $('triCsv').onclick = function () { csv(cols, tb.linhas(), 'triangulacao_' + cnpj + '_' + res.mes + '.csv'); };
      }
    }
  };
})();
