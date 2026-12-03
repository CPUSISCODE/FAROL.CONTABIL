#!/usr/bin/env python3
"""Monta o pacote do portal que vai DENTRO da função "farol" (o repositório é privado).

Roda no GitHub Actions (publicar.yml) antes de publicar as funções:
  - supabase/functions/farol/app_gerado.ts  <- index.html e calculadoras, em gzip + base64
  - supabase/functions/rtc/novidades_gerado.ts <- dados/rtc_novidades.json

Os dois arquivos ficam vazios no repositório; não faça commit da versão gerada.
"""
import base64, gzip, json, pathlib, re

RAIZ = pathlib.Path(__file__).resolve().parent.parent
ARQS = ['index.html', 'calc/sn.html', 'calc/lp.html', 'calc/motor.js']


def main():
    html = (RAIZ / 'index.html').read_text(encoding='utf-8')
    m = re.search(r"window\.VERSAO_PORTAL = '([\d.]+)'", html)
    versao = m.group(1) if m else ''
    partes = []
    for a in ARQS:
        dado = (RAIZ / a).read_bytes()
        b64 = base64.b64encode(gzip.compress(dado, 9, mtime=0)).decode('ascii')
        partes.append('  %s: %s,' % (json.dumps(a), json.dumps(b64)))
        print('%-16s %8d bytes -> %7d no pacote' % (a, len(dado), len(b64)))
    (RAIZ / 'supabase/functions/farol/app_gerado.ts').write_text(
        '// GERADO por ferramentas/montar_app.py — não editar, não fazer commit.\n'
        'export const APP_VERSAO = %s;\nexport const APP: Record<string, string> = {\n%s\n};\n' % (json.dumps(versao), '\n'.join(partes)),
        encoding='utf-8')
    nov = json.loads((RAIZ / 'dados/rtc_novidades.json').read_text(encoding='utf-8'))
    (RAIZ / 'supabase/functions/rtc/novidades_gerado.ts').write_text(
        '// GERADO por ferramentas/montar_app.py — não editar, não fazer commit.\n'
        'export const NOVIDADES_LOCAL: any = %s;\n' % json.dumps(nov, ensure_ascii=False), encoding='utf-8')
    print('pacote do portal', versao, 'pronto')


if __name__ == '__main__':
    main()
