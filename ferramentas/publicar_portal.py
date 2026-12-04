#!/usr/bin/env python3
"""Copia receptor/Portal.html para index.html (GitHub Pages) acrescentando as proteções do navegador
(Content-Security-Policy e Referrer-Policy). O Portal.html servido pelo Apps Script fica sem elas,
porque o Google injeta os próprios scripts na página."""
import pathlib
RAIZ = pathlib.Path(__file__).resolve().parent.parent
s = (RAIZ / 'receptor' / 'Portal.html').read_text(encoding='utf-8')
CSP = ("default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com; style-src 'self' 'unsafe-inline'; "
       "img-src 'self' data: blob: https:; connect-src 'self' https://cidvuirvojpsmukfxpll.supabase.co https://cdn.jsdelivr.net https://script.google.com https://script.googleusercontent.com; "
       "frame-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'")
meta = '<meta http-equiv="Content-Security-Policy" content="' + CSP + '">\n<meta name="referrer" content="no-referrer">\n'
# código da Triangulação (receptor/triangulacao.js) entra na página
tri = (RAIZ / 'receptor' / 'triangulacao.js').read_text(encoding='utf-8')
assert '/*__TRIANGULACAO__*/' in s and '</script' not in tri
s = s.replace('/*__TRIANGULACAO__*/', tri, 1)
a = '<meta charset="utf-8">\n'
assert a in s
s = s.replace(a, a + meta, 1)
(RAIZ / 'index.html').write_text(s, encoding='utf-8')
print('index.html publicado com CSP')
