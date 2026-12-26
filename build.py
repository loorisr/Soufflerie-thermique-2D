"""Assemble index.html à partir de index.src.html, des scripts, du noyau et des polices.

python3 build.py          régénère index.html
python3 build.py --noyau  recompile d'abord noyau.c en noyau.wasm (demande clang et lld)
python3 build.py --check  vérifie seulement que index.html est à jour (code de sortie 1 sinon)
"""
import base64
import hashlib
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SCRIPTS = {'/*SOLVER*/': 'solver.js', '/*WASM*/': 'wasm.js', '/*GPU*/': 'gpu.js', '/*WORKER*/': 'worker.js', '/*CAS*/': 'cas.js'}
# calcul rapide, mais en gardant le traitement exact des valeurs non finies
CFLAGS = ('--target=wasm32 -O3 -msimd128 -ffast-math -fno-finite-math-only -Wall -Werror -nostdlib -Wl,--no-entry -Wl,--export=__heap_base '
          '-Wl,--import-memory -Wl,--stack-first -Wl,--strip-all').split()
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


def stamp():
    """Section « source » ajoutée à la fin de noyau.wasm : elle dit de quel noyau.c il vient."""
    body = b'\x06source' + hashlib.sha256(read('noyau.c').encode()).digest()
    return bytes([0, len(body)]) + body


def compile_kernel():
    out = ROOT / 'noyau.wasm'
    subprocess.run(['clang', *CFLAGS, '-o', str(out), str(ROOT / 'noyau.c')], check=True)
    out.write_bytes(out.read_bytes() + stamp())
    print(f'noyau.wasm compilé ({out.stat().st_size} octets)')


def kernel():
    data = (ROOT / 'noyau.wasm').read_bytes()
    if not data.endswith(stamp()):
        sys.exit('noyau.wasm ne correspond pas à noyau.c : lancer python3 build.py --noyau')
    return base64.b64encode(data).decode()


def build():
    html = put(read('index.src.html'), '/*FONTS*/', fonts())
    for marker, name in SCRIPTS.items():
        js = read(name)
        assert '</script' not in js, f'{name} contient une balise de fin de script'
        html = put(html, marker, js)
    return put(html, '/*NOYAU*/', kernel())


if __name__ == '__main__':
    target = ROOT / 'index.html'
    if '--noyau' in sys.argv:
        compile_kernel()
    html = build()
    if '--check' in sys.argv:
        ok = target.exists() and target.read_text(encoding='utf-8') == html
        print('index.html est à jour' if ok else 'index.html est périmé : lancer python3 build.py')
        sys.exit(0 if ok else 1)
    target.write_text(html, encoding='utf-8', newline='\n')
    print('index.html généré')
