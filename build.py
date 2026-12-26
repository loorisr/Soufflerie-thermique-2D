"""Assemble index.html à partir de index.src.html, des scripts et des polices.

python3 build.py          régénère index.html
python3 build.py --check  vérifie seulement que index.html est à jour (code de sortie 1 sinon)
"""
import base64
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SCRIPTS = {'/*SOLVER*/': 'solver.js', '/*GPU*/': 'gpu.js', '/*WORKER*/': 'worker.js', '/*CAS*/': 'cas.js'}
FONTS = [('IBM Plex Sans', 'sans', 400), ('IBM Plex Sans', 'sans', 500), ('IBM Plex Sans', 'sans', 600),
         ('IBM Plex Mono', 'mono', 400), ('IBM Plex Mono', 'mono', 500)]


def read(name):
    return (ROOT / name).read_text(encoding='utf-8')


def put(html, marker, text):
    assert html.count(marker) == 1, f'marqueur {marker} attendu une seule fois'
    return html.replace(marker, text)


def fonts():
    out = ['/* IBM Plex, (c) IBM Corp., licence SIL OFL 1.1 : voir fonts/OFL.txt */']
    for family, key, weight in FONTS:
        data = base64.b64encode((ROOT / f'fonts/ibm-plex-{key}-latin-{weight}-normal.woff2').read_bytes()).decode()
        out.append(f'@font-face {{ font-family: "{family}"; font-weight: {weight}; font-display: swap; '
                   f'src: url(data:font/woff2;base64,{data}) format("woff2"); }}')
    return '\n'.join(out)


def build():
    html = put(read('index.src.html'), '/*FONTS*/', fonts())
    for marker, name in SCRIPTS.items():
        js = read(name)
        assert '</script' not in js, f'{name} contient une balise de fin de script'
        html = put(html, marker, js)
    return html


if __name__ == '__main__':
    target = ROOT / 'index.html'
    html = build()
    if '--check' in sys.argv:
        ok = target.exists() and target.read_text(encoding='utf-8') == html
        print('index.html est à jour' if ok else 'index.html est périmé : lancer python3 build.py')
        sys.exit(0 if ok else 1)
    target.write_text(html, encoding='utf-8', newline='\n')
    print('index.html généré')
