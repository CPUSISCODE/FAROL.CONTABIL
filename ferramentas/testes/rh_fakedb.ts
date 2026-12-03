// banco falso mínimo (só o que rh.ts usa) para testar as funções do RH sem o Supabase
export function fakeDb(tabelas: Record<string, any[]>) {
  const rpcs: Record<string, (a: any) => any> = {
    login_tentativa: () => [{ falhas_login: 0, falhas_ip: 0 }], login_sucesso: () => null,
    rh_registrar_marcacao: (a: any) => {
      const t = (tabelas.rh_marcacoes ||= []); const nsr = t.filter((m) => m.empresa_id === a.p_empresa).length + 1;
      const r = { id: t.length + 1, empresa_id: a.p_empresa, colaborador_id: a.p_colab, nsr, data_hora: (globalThis as any).AGORA || new Date().toISOString(), origem: a.p_origem, metodo: a.p_metodo, hash: 'h' + nsr, rosto_score: a.p_score, dist_m: a.p_dist };
      t.push(r); return r;
    },
  };
  return {
    rpc(n: string, a: any) { return Promise.resolve({ data: rpcs[n](a), error: null }); },
    storage: { from: () => ({ upload: (cam: string) => { (tabelas.__storage ||= []).push({ cam }); return Promise.resolve({ error: null }); }, createSignedUrl: (cam: string) => Promise.resolve({ data: { signedUrl: 'https://x/' + cam }, error: null }) }) },
    from(t: string) {
      let linhas = [...(tabelas[t] ||= [])], unico = false, talvez = false; let upd: any = null, del = false, ins: any = null, ups = false;
      const q: any = {
        select() { return q; }, order(c: string, o?: any) { linhas.sort((a, b) => String(a[c]).localeCompare(String(b[c]))); if (o && o.ascending === false) linhas.reverse(); return q; },
        eq(c: string, v: any) { linhas = linhas.filter((r) => r[c] === v); return q; },
        in(c: string, v: any[]) { linhas = linhas.filter((r) => v.includes(r[c])); return q; },
        gte(c: string, v: any) { linhas = linhas.filter((r) => String(r[c]) >= String(v)); return q; },
        lte(c: string, v: any) { linhas = linhas.filter((r) => String(r[c]) <= String(v)); return q; },
        gt(c: string, v: any) { linhas = linhas.filter((r) => r[c] != null && String(r[c]) > String(v)); return q; },
        lt(c: string, v: any) { linhas = linhas.filter((r) => String(r[c]) < String(v)); return q; },
        or(expr: string) { const id = Number(expr.split('empresa_id.eq.')[1]); linhas = linhas.filter((r) => r.empresa_id === null || r.empresa_id === id); return q; },
        like(c: string, v: string) { const re = new RegExp('^' + v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*') + '$'); linhas = linhas.filter((r) => re.test(String(r[c]))); return q; },
        limit(n: number) { linhas = linhas.slice(0, n); return q; },
        range() { return q; }, single() { unico = true; return q; }, maybeSingle() { talvez = true; return q; },
        update(v: any) { upd = v; return q; }, delete() { del = true; return q; },
        insert(v: any) { ins = v; return q; }, upsert(v: any) { ins = v; ups = true; return q; },
        then(ok: any) {
          if (ins && Array.isArray(ins)) { const novos = ins.map((v: any, i: number) => ({ id: (tabelas[t].length ? Math.max(...tabelas[t].map((x) => x.id || 0)) : 0) + 1 + i, criado_em: new Date().toISOString(), ...v })); tabelas[t].push(...novos); linhas = novos; ins = null; }
          if (ins && ups && t === 'rh_fechamentos') { tabelas[t] = tabelas[t].filter((x) => !(x.empresa_id === ins.empresa_id && x.mes === ins.mes)); tabelas[t].push({ ...ins }); linhas = [ins]; ins = null; }
          if (ins) { const r = { id: (tabelas[t].length ? Math.max(...tabelas[t].map((x) => x.id || 0)) : 0) + 1, criado_em: new Date().toISOString(), ...(t === 'rh_ajustes' ? { protocolo: 'AJ2026-' + String(tabelas[t].length + 1).padStart(6, '0'), status: 'pendente' } : {}), ...ins }; if (t === 'rh_biometria' || t === 'rh_sessoes') { const k = t === 'rh_biometria' ? 'colaborador_id' : 'token_hash'; tabelas[t] = tabelas[t].filter((x) => x[k] !== r[k]); } tabelas[t].push(r); linhas = [r]; }
          if (upd) linhas.forEach((r) => Object.assign(tabelas[t].find((x) => x === r || x.id === r.id), upd));
          if (del) tabelas[t] = tabelas[t].filter((x) => !linhas.includes(x));
          const data = unico || talvez ? (linhas[0] ?? null) : linhas;
          return Promise.resolve({ data, error: null }).then(ok);
        },
      };
      return q;
    },
  };
}
