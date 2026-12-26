// Sauvegarde, lien de partage et vérification des montages ouverts ; index.html à jour (node --test).
const test = require('node:test'), assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process'), path = require('node:path');
Object.assign(globalThis, require('../solver.js'));
const { packCase, sanitizeCase, encodeCase, decodeCase } = require('../cas.js');
const PRESETS = require('./lire-cas.js');

const valid = () => JSON.parse(JSON.stringify(packCase(PRESETS.pac.cfg, PRESETS.pac.comps)));

test('chaque cas exemple survit à un aller-retour par le lien de partage', async () => {
  for (const [name, p] of Object.entries(PRESETS)) {
    const comps = p.comps.map((c, i) => ({ id: i + 1, ...c }));
    const link = await encodeCase(packCase(p.cfg, comps));
    assert.match(link, /^m=[\w-]+$/);
    assert.ok(link.length < 2000, `${name} : lien de ${link.length} caractères`);
    const back = await decodeCase('#' + link);
    assert.deepEqual(back.cfg, p.cfg, name);
    back.comps.forEach((c, i) => { for (const k in c) assert.equal(c[k], p.comps[i][k], `${name}, ${c.name}, ${k}`); });
  }
});

test('les données inattendues sont refusées ou bornées', () => {
  const bad = [null, {}, [], 'x', { ...valid(), format: 'autre' }, { ...valid(), version: 2 }, { ...valid(), comps: 3 }];
  for (const o of bad) assert.throws(() => sanitizeCase(o));
  const edit = (f) => { const o = valid(); f(o); return () => sanitizeCase(o); };
  assert.throws(edit(o => { o.cfg.fluid = '__proto__'; }), /fluid/);
  assert.throws(edit(o => { o.cfg.L = '2'; }), /« L »/);
  assert.throws(edit(o => { o.cfg.sides.haut = 'fenêtre'; }), /haut/);
  assert.throws(edit(o => { o.comps[0].type = 'bombe'; }), /type/);
  assert.throws(edit(o => { o.comps[0].x = null; }), /« x »/);
  assert.throws(edit(o => { o.comps[0].T = '"><img src=x>'; }), /« T »/);
  assert.throws(edit(o => { o.comps = Array(301).fill(o.comps[0]); }), /300/);
  const o = valid(); o.cfg.nx = 1e9; o.cfg.H = 1000; o.comps[0].intrus = 1; o.comps[0].name = 'n'.repeat(500);
  const c = sanitizeCase(o);
  assert.ok(c.cfg.nx * c.cfg.nx * c.cfg.H / c.cfg.L <= 2.1e6, 'taille de grille bornée');
  assert.equal(c.comps[0].intrus, undefined);
  assert.equal(c.comps[0].name.length, 80);
});

test('un lien abîmé donne une erreur claire', async () => {
  const link = await encodeCase(valid());
  for (const h of ['', '#m=', '#m=abc', '#' + link.slice(0, 40), '#m=%%%']) await assert.rejects(decodeCase(h), /lien/);
});

test('index.html correspond aux sources', () => {
  const r = spawnSync('python3', [path.join(__dirname, '..', 'build.py'), '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
