// Noyau WebAssembly (noyau.c) : mêmes résultats que le solveur de référence (solver.js) (node --test).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { Solver } = require('../solver.js');
const { WasmSolver, fastestSolver } = require('../wasm.js');
const { BOX } = require('./outils.js');
const PRESETS = require('./lire-cas.js');
const KERNEL = fs.readFileSync(path.join(__dirname, '..', 'noyau.wasm'));

const ids = (comps) => comps.map((c, i) => ({ id: i + 1, name: 'c' + i, ...c }));
const pair = (cfg, comps) => [new Solver(cfg, ids(comps)), new WasmSolver(cfg, ids(comps), KERNEL)];

// Plus grand écart entre deux tableaux, rapporté à une échelle ; les valeurs non finies comptent comme un écart infini.
function gap(a, b, scale) {
  let d = 0;
  for (let i = 0; i < a.length; i++) { const e = Math.abs(a[i] - b[i]); if (!(e <= d)) d = Number.isNaN(e) ? Infinity : e; }
  return d / scale;
}
function same(a, b, tol, what) {
  const dT = Math.max(1, ...a.T.map(t => Math.abs(t - a.cfg.Tamb)));
  for (const [k, scale] of [['ux', a.ulat], ['uy', a.ulat], ['rho', 1], ['T', dT]]) {
    const d = gap(a[k], b[k], scale);
    assert.ok(d <= tol, `${what}, ${k} : écart ${d}`);
  }
  const bal = (s) => [...s.fans.flatMap(f => [f.F, f.meas]), ...s.exch.flatMap(e => [e.P, e.Tm]), ...s.walls.map(w => w.P)];
  const ba = bal(a), bb = bal(b);
  assert.equal(ba.length, bb.length);
  ba.forEach((v, i) => assert.ok(Math.abs(v - bb[i]) <= 10 * tol * Math.max(1, Math.abs(v)), `${what}, bilan ${i} : ${v} et ${bb[i]}`));
}

test('chaque cas exemple donne les mêmes champs et les mêmes bilans', () => {
  for (const [name, p] of Object.entries(PRESETS)) {
    const [a, b] = pair({ ...p.cfg, nx: Math.round(p.cfg.nx / 2) }, p.comps);
    a.run(400); b.run(400);
    assert.ok(b.nRuns > 0 && b.nSpecial > 0, name);
    same(a, b, 1e-4, name);
  }
});

// Tous les types de cellules à la fois, dont un échangeur et un ventilateur superposés.
const MIX = [
  { type: 'solid', x: 0.1, y: 0.3, w: 0.1, h: 0.2, fixedT: true, T: 60 },
  { type: 'solid', x: 0.5, y: 0, w: 0.1, h: 0.2, fixedT: false, T: 0 },
  { type: 'fan', x: 0.3, y: 0.2, w: 0.1, h: 0.3, dir: 'droite', Q: 900 },
  { type: 'fan', x: 0.8, y: 0.1, w: 0.1, h: 0.1, dir: 'bas', Q: 200 },
  { type: 'exchanger', x: 0.35, y: 0.3, w: 0.1, h: 0.3, mode: 'T', Tc: -5, ha: 30000, P: 0, dp: 40, vnom: 2 },
  { type: 'exchanger', x: 0.7, y: 0.4, w: 0.2, h: 0.05, mode: 'P', Tc: 0, ha: 0, P: 800, dp: 10, vnom: 1 }];
const OPEN = { gauche: 'ouvert', droite: 'ouvert', bas: 'paroi', haut: 'ouvert' };

test('états tirés au hasard, même extrêmes : un pas identique dans toutes les branches du calcul', () => {
  let seed = 1;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
  for (const fluid of ['air', 'eau', 'eau4']) for (const amp of [0.01, 0.1, 0.6, 3]) for (const condW of [-1, 0.05]) {
    const [a, b] = pair({ fluid, L: 1, H: 0.7, nx: 60, Tamb: 10, gravity: true, depth: 1, sides: OPEN }, MIX);
    a.condW = b.condW = condW;
    for (const s of [a, b]) s.fans.forEach((f, i) => { f.F = 0.01 - 0.015 * i; });
    for (const [k, m] of [['f0', amp], ['g0', 20 * amp], ['ux', amp], ['uy', amp], ['th', 20 * amp]])
      for (let i = 0; i < a[k].length; i++) if (a.type[i % a.N] === 0) a[k][i] = b[k][i] = m * rnd();
    a.run(1); b.run(1);
    if (amp === 3) {
      let fast = 0, odd = 0;      // l'essai doit bien passer par les garde-fous du solveur
      for (let i = 0; i < a.N; i++) if (a.type[i] === 0) { if (Math.hypot(a.ux[i], a.uy[i]) > 0.2999) fast++; if (a.rho[i] === 1) odd++; }
      assert.ok(fast > 100 && odd > 10, `vitesses écrêtées : ${fast}, densités rejetées : ${odd}`);
    }
    const what = `${fluid}, amplitude ${amp}, paroi ${condW}`;
    for (const k of ['f0', 'g0']) { const d = gap(a[k], b[k], Math.max(...a[k].map(Math.abs))); assert.ok(d < 2e-5, `${what}, ${k} : écart ${d}`); }
    same(a, b, 5e-5, what);
  }
});

test('composants modifiés en cours de calcul', () => {
  const [a, b] = pair({ fluid: 'air', L: 1, H: 0.7, nx: 60, Tamb: 10, gravity: true, depth: 1, sides: OPEN }, MIX);
  for (const s of [a, b]) {
    s.run(150);
    s.setComponents(ids(MIX).filter(c => c.id !== 1 && c.id !== 5).map(c => (c.id === 2 ? { ...c, x: 0.55 } : c)));
    s.run(150);
  }
  same(a, b, 1e-4, 'après modification');
});

test('sans WebAssembly SIMD, le solveur JavaScript prend le relais', () => {
  const cfg = { fluid: 'air', L: 1, H: 0.7, nx: 40, Tamb: 10, gravity: true, depth: 1, sides: BOX };
  assert.ok(fastestSolver(cfg, ids(MIX), KERNEL) instanceof WasmSolver);
  const s = fastestSolver(cfg, ids(MIX), KERNEL.subarray(0, 100));
  assert.ok(!(s instanceof WasmSolver));
  s.run(2);
});
