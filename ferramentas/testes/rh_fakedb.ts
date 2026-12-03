// banco falso mínimo (só o que rh.ts usa) para testar as funções do RH sem o Supabase
export function fakeDb(tabelas: Record<string, any[]>) {
  return {
    from(t: string) {
      let linhas = [...(tabelas[t] ||= [])], unico = false, talvez = false; let upd: any = null, del = false, ins: any = null;
      const q: any = {
        select() { return q; }, order(c: string) { linhas.sort((a, b) => String(a[c]).localeCompare(String(b[c]))); return q; },
        eq(c: string, v: any) { linhas = linhas.filter((r) => r[c] === v); return q; },
        in(c: string, v: any[]) { linhas = linhas.filter((r) => v.includes(r[c])); return q; },
        gte(c: string, v: any) { linhas = linhas.filter((r) => String(r[c]) >= String(v)); return q; },
        lte(c: string, v: any) { linhas = linhas.filter((r) => String(r[c]) <= String(v)); return q; },
        lt(c: string, v: any) { linhas = linhas.filter((r) => String(r[c]) < String(v)); return q; },
        or(expr: string) { const id = Number(expr.split('empresa_id.eq.')[1]); linhas = linhas.filter((r) => r.empresa_id === null || r.empresa_id === id); return q; },
        like(c: string, v: string) { const re = new RegExp('^' + v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*') + '$'); linhas = linhas.filter((r) => re.test(String(r[c]))); return q; },
        limit(n: number) { linhas = linhas.slice(0, n); return q; },
        range() { return q; }, single() { unico = true; return q; }, maybeSingle() { talvez = true; return q; },
        update(v: any) { upd = v; return q; }, delete() { del = true; return q; },
        insert(v: any) { ins = v; return q; }, upsert(v: any) { ins = v; return q; },
        then(ok: any) {
          if (ins) { const r = { id: (tabelas[t].length ? Math.max(...tabelas[t].map((x) => x.id || 0)) : 0) + 1, ...ins }; tabelas[t].push(r); linhas = [r]; }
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
