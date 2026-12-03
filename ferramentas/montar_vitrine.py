#!/usr/bin/env python3
"""Monta o site PÚBLICO (repositório cpusiscode.github.io), que só tem a tela de login.

Uso:  python3 ferramentas/montar_vitrine.py PASTA_DO_REPOSITORIO_PUBLICO [--teste]

Copia para PASTA/FAROL.CONTABIL/:
  index.html  <- vitrine/index.html (login; o portal vem do servidor depois do login)
  img/        <- logos
  ponto/      <- Farol Ponto (exceção combinada: o aparelho do ponto guarda a identificação dele)
--teste também cria PASTA/farol-teste/ igual, para testar antes de fechar o repositório.
Nada do portal, das calculadoras, do agente, do receptor ou do servidor vai para o site público.
"""
import pathlib, shutil, sys

RAIZ = pathlib.Path(__file__).resolve().parent.parent
PROIBIDOS = ('receptor', 'agente', 'supabase', 'calc', 'ferramentas', 'robo-avante', 'instalador', 'dados', 'testes')


def copiar(destino: pathlib.Path):
    if destino.exists():
        shutil.rmtree(destino)
    destino.mkdir(parents=True)
    shutil.copy2(RAIZ / 'vitrine' / 'index.html', destino / 'index.html')
    shutil.copytree(RAIZ / 'img', destino / 'img')
    shutil.copytree(RAIZ / 'ponto', destino / 'ponto')
    for p in destino.rglob('*'):
        assert not any(part in PROIBIDOS for part in p.relative_to(destino).parts), p


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    pub = pathlib.Path(sys.argv[1]).resolve()
    copiar(pub / 'FAROL.CONTABIL')
    if '--teste' in sys.argv:
        copiar(pub / 'farol-teste')
    elif (pub / 'farol-teste').exists():
        shutil.rmtree(pub / 'farol-teste')
    (pub / '.nojekyll').write_text('')
    (pub / 'index.html').write_text(
        '<!DOCTYPE html><meta charset="utf-8"><meta name="robots" content="noindex">'
        '<meta http-equiv="refresh" content="0; url=FAROL.CONTABIL/"><title>Farol Contábil</title>'
        '<a href="FAROL.CONTABIL/">Farol Contábil</a>\n', encoding='utf-8')
    (pub / 'robots.txt').write_text('User-agent: *\nDisallow: /\n')
    (pub / 'README.md').write_text(
        '# Farol Contábil — página de entrada\n\nSó a tela de login do Farol Contábil.\n'
        'O sistema fica em repositório privado e no servidor, e só é entregue depois do login.\n\n'
        '© Cem Por Um Sistemas (CPUSIS). Todos os direitos reservados.\n', encoding='utf-8')
    print('vitrine montada em', pub)


if __name__ == '__main__':
    main()
