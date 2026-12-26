"""Le GPU et le processeur doivent donner les mêmes champs et les mêmes bilans : python3 tests/gpu.py"""
import asyncio
import sys

from playwright.async_api import async_playwright

from navigateur import ROOT, launch

BOX = dict(gauche='paroi', droite='paroi', bas='paroi', haut='paroi')
OPEN = dict(gauche='ouvert', droite='ouvert', bas='paroi', haut='ouvert')
AIR = dict(fluid='air', gravity=True, depth=1)


def solid(x, y, w, h, T=None):
    return dict(type='solid', x=x, y=y, w=w, h=h, fixedT=T is not None, T=T or 20)


def exch(x, y, w, h, **k):
    return dict(dict(type='exchanger', x=x, y=y, w=w, h=h, mode='P', P=0, Tc=20, ha=30000, dp=10, vnom=1), **k)


CASES = {
    'pompe à chaleur': (dict(AIR, L=2, H=1, nx=120, Tamb=7, depth=.5, sides=OPEN), [
        solid(.6, .12, .8, .03), exch(.62, .15, .05, .6, mode='T', Tc=-3, dp=40, vnom=2),
        dict(type='fan', x=1.3, y=.15, w=.06, h=.6, dir='droite', Q=1800), solid(.6, .75, .8, .03)]),
    'pièce avec radiateur': (dict(AIR, L=4, H=2.6, nx=100, Tamb=16, sides=BOX), [
        solid(.12, .15, .08, .6, 55), solid(3.94, .9, .06, 1.3, 5), solid(1.6, .72, 1.2, .04)]),
    'eau, puissances faibles': (dict(fluid='eau', L=.6, H=.4, nx=240, Tamb=15, gravity=True, depth=.1, sides=BOX), [
        exch(.05, .05, .1, .1, P=50), exch(.2, .05, .1, .1, P=1), exch(.4, .05, .1, .1, P=-2000), solid(.3, .3, .05, .05, 40)]),
    'eau froide': (dict(fluid='eau4', L=.6, H=.3, nx=120, Tamb=10, gravity=True, depth=.1, sides=BOX), [
        solid(0, .285, .6, .015, 0), solid(0, 0, .12, .1)]),
    '16 échangeurs et 16 ventilateurs': (dict(AIR, L=2, H=1, nx=120, Tamb=15, sides=BOX), [
        *[exch(.1 + .11 * i, .2, .08, .2, P=100 + i) for i in range(16)],
        *[dict(type='fan', x=.1 + .11 * i, y=.6, w=.08, h=.1, dir='haut', Q=50 + 5 * i) for i in range(16)]]),
}


def close(a, b, rel, floor):
    return all(abs(x - y) <= max(rel * abs(x), floor) for x, y in zip(a, b)) and len(a) == len(b)


async def main():
    failed = 0
    async with async_playwright() as p:
        browser = await launch(p, gpu=True)
        page = await browser.new_page()
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: errors.append(m.text) if m.type in ('error', 'warning') else None)
        await page.goto((ROOT / 'tests/gpu.html').as_uri())
        for name, (cfg, comps) in CASES.items():
            errors.clear()
            r = await page.evaluate('([c, k, n]) => compare(c, k, n)', [cfg, comps, 800])
            c, g = r['cpu'], r['gpu']
            # référence des petites valeurs : le plus grand bilan du montage
            top = max([abs(x) for x in c['P'] + c['W']] + [1e-9])
            checks = {
                'shader sans message': not r['messages'] and not errors, 'même nombre de pas': c['step'] == g['step'],
                'vitesses': r['du'] < 1e-3, 'températures': r['dT'] < 1e-3, 'débits': close(c['Q'], g['Q'], 2e-3, 1e-2),
                'puissances des échangeurs': close(c['P'], g['P'], 2e-3, 1e-6 * top), 'températures des échangeurs': close(c['Tm'], g['Tm'], 1e-3, 5e-3),
                'puissances des parois': close(c['W'], g['W'], 2e-3, 1e-4 * top)}
            bad = [k for k, ok in checks.items() if not ok]
            failed += bool(bad)
            print(('ÉCHEC' if bad else 'ok   '), name, f"écart max : vitesse {r['du']:.1e}, température {r['dT']:.1e}", ', '.join(bad))
            if bad:
                print('   processeur', c, '\n   gpu       ', g, '\n  ', r['messages'], errors[:5])
        await browser.close()
    sys.exit(1 if failed else 0)


asyncio.run(main())
