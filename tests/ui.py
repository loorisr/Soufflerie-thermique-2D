"""Essais de l'interface dans Chromium : python3 tests/ui.py [mot du nom d'un essai]"""
import asyncio
import json
import re
import sys
import tempfile
import traceback
from pathlib import Path

from playwright.async_api import async_playwright

from navigateur import ROOT, launch

URL = (ROOT / 'index.html').as_uri()
TESTS = []


def ui_test(name, gpu=False, init=None, hash=''):
    def add(f):
        TESTS.append((name, gpu, init, hash, f))
        return f
    return add


class App:
    """Raccourcis pour piloter la page."""
    def __init__(self, page):
        self.page, self.errors, self.requests = page, [], []

    async def status(self):
        return re.sub(r'\s+', ' ', await self.page.text_content('#status'))

    async def wait_status(self, pattern, timeout=15000):
        await self.page.wait_for_function('p => new RegExp(p).test(document.querySelector("#status").textContent)', arg=pattern, timeout=timeout)

    async def preset(self, name):
        await self.page.select_option('#preset', name)

    async def time(self):
        m = re.search(r't = ([\d\s]+,\d+) s', await self.status())
        return float(re.sub(r'\s', '', m[1]).replace(',', '.'))

    async def wait_time(self, t, timeout=25000):
        await self.page.wait_for_function(
            't => { const m = /t = ([\\d\\s]+,\\d+) s/.exec(document.querySelector("#status").textContent);'
            ' return m && parseFloat(m[1].replace(/\\s/g, "").replace(",", ".")) >= t; }', arg=t, timeout=timeout)

    async def names(self):
        return await self.page.eval_on_selector_all('#complist .compitem span:first-of-type', 'l => l.map(e => e.textContent)')

    async def at(self, x, y, L, H):
        b = await self.page.locator('#cv').bounding_box()
        return b['x'] + x / L * b['width'], b['y'] + (1 - y / H) * b['height']

    async def menu(self, item):
        await self.page.click('#menu summary')
        await self.page.click(item)

    async def download(self, item):
        async with self.page.expect_download() as d:
            await self.menu(item)
        f = await d.value
        return f.suggested_filename, Path(await f.path()).read_bytes()

    async def toast(self):
        await self.page.wait_for_function('document.querySelector("#toast").textContent !== ""')
        return await self.page.text_content('#toast')


@ui_test('tous les cas exemples se chargent, sans accès au réseau')
async def presets(app):
    values = await app.page.eval_on_selector_all('#preset option', 'l => l.map(o => o.value).filter(Boolean)')
    assert len(values) == 18, values
    for v in values:
        await app.preset(v)
        await app.wait_status('grille')
    assert not [u for u in app.requests if not u.startswith(('file:', 'data:', 'blob:'))], app.requests
    assert await app.page.evaluate('document.fonts.load("14px \'IBM Plex Sans\'").then(l => l.length)') == 1


@ui_test('sans GPU, la grille prévue pour le processeur est utilisée')
async def cpu_grid(app):
    await app.preset('cheminee')
    await app.wait_status('grille 160×320')
    assert 'Processeur' in await app.status()
    assert 'Processeur (WebAssembly, tâche de fond)' in await app.page.text_content('#numinfo')


@ui_test('sans Web Worker, le calcul tourne sur le fil principal', init='delete window.Worker;')
async def no_worker(app):
    assert 'Processeur (WebAssembly)' in await app.page.text_content('#numinfo')
    await app.page.click('#run')
    await app.wait_time(0.02)


@ui_test('sans WebAssembly SIMD, le calcul se fait en JavaScript', init='delete window.Worker; WebAssembly.validate = () => false;')
async def no_wasm(app):
    assert 'Processeur (JavaScript)' in await app.page.text_content('#numinfo')
    await app.page.click('#run')
    await app.wait_time(0.02)


@ui_test('la sonde lit la température réelle des parois')
async def probe(app):
    await app.preset('piece')
    await app.wait_status('grille 240×156')
    await app.page.mouse.move(*await app.at(0.16, 0.4, 4, 2.6))
    assert 'paroi à 55,0 °C' in await app.page.text_content('#readout')


SPARK = '''() => { const c = document.querySelector('canvas[data-spark]'); if (!c) return 0;
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; }'''


@ui_test('les courbes repartent après une réinitialisation')
async def curves(app):
    await app.preset('conduit')
    await app.page.click('[data-tab=res]')
    await app.page.click('#run')
    await app.page.wait_for_function(f'({SPARK})() > 0', timeout=30000)
    await app.wait_time(0.5)
    await app.page.click('#reset')
    await app.page.wait_for_function(f'({SPARK})() === 0', timeout=5000)
    await app.page.wait_for_function(f'({SPARK})() > 0', timeout=30000)
    assert 'en évolution' in await app.page.text_content('#results')


@ui_test('le GPU reste utilisé après plusieurs réinitialisations en marche', gpu=True)
async def gpu_reset(app):
    await app.preset('piece')
    await app.wait_status('GPU.*grille 480×312')
    await app.page.click('#run')
    for _ in range(4):
        await app.wait_time(0.01)
        await app.page.click('#reset')
        await app.page.wait_for_timeout(1200)
        assert re.search('GPU.*grille 480×312', await app.status()), await app.status()
    await app.preset('karman')
    await app.wait_status(r'GPU.*grille 640×128')


@ui_test('une vraie perte du GPU fait passer au processeur', gpu=True, init='''
  const old = GPUAdapter.prototype.requestDevice;
  GPUAdapter.prototype.requestDevice = async function (...a) { return window.__dev = await old.apply(this, a); };''')
async def gpu_lost(app):
    await app.wait_status('GPU.*grille 480×240')
    await app.page.click('#run')
    await app.wait_status(r't = 0,0[1-9]')
    await app.page.evaluate('window.__dev.destroy()')
    await app.wait_status('Processeur.*grille 240×120')
    assert 'perdu' in await app.page.get_attribute('#status .pill', 'title')
    assert await app.page.input_value('#pEngine') == 'cpu'
    await app.wait_time(0.02)


@ui_test('trois cas choisis très vite : le dernier gagne', gpu=True)
async def race(app):
    await app.page.evaluate('''() => { const s = document.querySelector('#preset');
      for (const v of ['ballon', 'rb', 'canyon']) { s.value = v; s.dispatchEvent(new Event('change')); } }''')
    await app.wait_status('GPU.*grille 600×300')
    await app.page.wait_for_timeout(500)
    assert 'grille 600×300' in await app.status()
    assert await app.page.input_value('#pL') == '60' and await app.page.input_value('#preset') == 'canyon'


@ui_test('en pause, rien n\'est redessiné', init='''
  window.__draws = 0; const put = CanvasRenderingContext2D.prototype.putImageData;
  CanvasRenderingContext2D.prototype.putImageData = function (...a) { window.__draws++; return put.apply(this, a); };''')
async def idle(app):
    await app.page.click('#run')
    await app.wait_time(0.02)
    await app.page.click('#run')
    await app.page.wait_for_timeout(1500)
    before = await app.page.evaluate('window.__draws')
    await app.page.wait_for_timeout(700)
    assert await app.page.evaluate('window.__draws') == before
    assert re.search(r'(?<!\d)0 pas/s', await app.status()), await app.status()
    await app.page.select_option('#field', 'u')
    await app.page.wait_for_function('n => window.__draws > n', arg=before)


@ui_test('annuler, rétablir et touche Suppr')
async def undo(app):
    page, start = app.page, await app.names()
    assert await page.is_disabled('#undo')
    await page.click('#complist .compitem >> nth=0')
    await page.keyboard.press('Delete')
    assert await app.names() == start[1:]
    await page.keyboard.press('Control+z')
    assert await app.names() == start
    await page.keyboard.press('Control+Shift+z')
    assert await app.names() == start[1:]
    await page.click('#undo')
    # tracer une paroi à la souris, puis annuler ; Suppr dans un champ ne supprime pas le composant
    await page.click('[data-tool=solid]')
    await page.mouse.move(*await app.at(0.1, 0.4, 2, 1)); await page.mouse.down()
    await page.mouse.move(*await app.at(0.3, 0.7, 2, 1), steps=4); await page.mouse.up()
    assert len(await app.names()) == len(start) + 1
    assert abs(float(await page.input_value('#fW')) - 0.2) < 0.01
    await page.focus('#fName'); await page.keyboard.press('End'); await page.keyboard.press('Delete')
    assert len(await app.names()) == len(start) + 1
    await page.click('#undo')
    assert await app.names() == start
    # changer de cas et de domaine s'annule aussi
    await app.preset('rb'); await app.wait_status('grille 320×80')
    await page.click('[data-tab=param]'); await page.fill('#pTamb', '12'); await page.click('#applyParams')
    await page.wait_for_timeout(400)
    await page.click('#undo'); await page.wait_for_function('document.querySelector("#pTamb").value === "20"')
    await page.click('#undo'); await app.wait_status('grille 240×120')
    assert await page.input_value('#preset') == 'pac' and await app.names() == start


@ui_test('lien de partage : même montage dans une autre page')
async def share(app):
    await app.preset('baie'); await app.wait_status('grille 240×156')
    await app.page.click('#complist .compitem >> nth=2')
    await app.page.fill('#fQ', '777'); await app.page.press('#fQ', 'Tab')
    await app.page.evaluate('navigator.clipboard.writeText = async (t) => { window.__link = t; }')
    await app.menu('#mLink')
    await app.toast()
    link = await app.page.evaluate('window.__link')
    assert link.startswith('https://loorisr.github.io/Soufflerie-thermique-2D/#m='), link
    other = App(await app.page.context.new_page())
    await other.page.goto(URL + '#' + link.split('#')[1])
    await other.wait_status('grille 240×156')
    assert await other.names() == await app.names()
    await other.page.click('#complist .compitem >> nth=2')
    assert await other.page.input_value('#fQ') == '777'


@ui_test('lien abîmé : message clair et cas par défaut', hash='#m=abcd')
async def bad_link(app):
    assert 'Lien non ouvert' in await app.toast()
    await app.wait_status('grille 240×120')


@ui_test('enregistrer puis ouvrir un fichier ; fichiers invalides et noms piégés')
async def files(app):
    await app.preset('conduit'); await app.wait_status('grille 320×64')
    names = await app.names()
    filename, data = await app.download('#mSave')
    assert filename == 'soufflerie-conduit.json'
    case = json.loads(data)
    case['comps'][0]['name'] = '<img src=x onerror="window.__xss=1">'
    with tempfile.TemporaryDirectory() as d:
        ok, bad = Path(d, 'ok.json'), Path(d, 'bad.json')
        ok.write_text(json.dumps(case)); bad.write_text('{"format": 1')
        await app.preset('rb'); await app.wait_status('grille 320×80')
        await app.page.set_input_files('#fileOpen', bad)
        assert 'pas du JSON' in await app.toast()
        assert 'grille 320×80' in await app.status()
        await app.page.set_input_files('#fileOpen', ok)
        await app.wait_status('grille 320×64')
    assert (await app.names())[1:] == names[1:]
    await app.page.click('[data-tab=res]'); await app.page.click('#run'); await app.wait_time(0.05)
    assert await app.page.evaluate('window.__xss') is None
    assert await app.page.input_value('#preset') == ''


@ui_test('puissance des parois, export CSV et PNG')
async def exports(app):
    await app.preset('piece'); await app.wait_status('grille 240×156')
    await app.menu('#mCsv')
    assert 'démarrez' in await app.toast()
    await app.page.click('[data-tab=res]'); await app.page.click('#run')
    await app.wait_time(1.2)
    await app.page.click('#run')
    await app.page.wait_for_timeout(400)
    rows = await app.page.eval_on_selector_all('#wallres dd', 'l => l.map(e => e.textContent)')
    assert len(rows) == 2 and rows[0].startswith('+') and rows[1].startswith('−'), rows
    _, csv = await app.download('#mCsv')
    lines = csv.decode('utf-8-sig').strip().split('\r\n')
    assert lines[0] == '"Temps (s)";"Pas";"Radiateur (W)";"Fenêtre froide (W)"', lines[0]
    assert len(lines) >= 3 and all(len(l.split(';')) == 4 for l in lines) and '.' not in ''.join(lines[1:])
    filename, png = await app.download('#mPng')
    assert filename == 'soufflerie-piece.png' and png[:8] == b'\x89PNG\r\n\x1a\n' and len(png) > 5000


@ui_test('les valeurs négatives interdites sont ramenées à zéro')
async def bounds(app):
    await app.preset('conduit'); await app.wait_status('grille 320×64')
    await app.page.click('#complist .compitem >> nth=1')
    await app.page.fill('#fDp', '-5'); await app.page.press('#fDp', 'Tab')
    assert await app.page.input_value('#fDp') == '0'


async def main():
    word = sys.argv[1] if len(sys.argv) > 1 else ''
    failed = 0
    async with async_playwright() as p:
        browsers = {gpu: await launch(p, gpu) for gpu in (False, True)}
        # les essais GPU (émulé, très gourmand) passent un par un
        slots = {False: asyncio.Semaphore(2), True: asyncio.Semaphore(1)}

        async def run(name, gpu, init, hash, f):
            nonlocal failed
            async with slots[gpu]:
                context = await browsers[gpu].new_context(viewport={'width': 1300, 'height': 850})
                page = await context.new_page()
                page.set_default_timeout(20000)
                app = App(page)
                page.on('pageerror', lambda e: app.errors.append(str(e)))
                page.on('request', lambda r: app.requests.append(r.url))
                if init:
                    await page.add_init_script(init)
                try:
                    await page.goto(URL + hash)
                    await app.wait_status('grille')
                    await f(app)
                    assert not app.errors, app.errors
                    print('ok   ', name)
                except Exception as e:
                    failed += 1
                    own = [t for t in traceback.extract_tb(e.__traceback__) if t.filename == __file__][-1]
                    print(f'ÉCHEC {name}\n      ligne {own.lineno} : {own.line}\n      {type(e).__name__} {str(e)[:300]} {app.errors[:3]}\n      état : {await app.status()}')
                await context.close()
        await asyncio.gather(*(run(*t) for t in TESTS if word in t[0]))
        for b in browsers.values():
            await b.close()
    sys.exit(1 if failed else 0)


asyncio.run(main())
