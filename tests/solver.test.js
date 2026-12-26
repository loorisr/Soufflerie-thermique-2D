// Vérifications physiques du solveur processeur (node --test).
const test = require('node:test'), assert = require('node:assert/strict');
const { MAXE } = require('../solver.js');
const { BOX, DUCT, make, near } = require('./outils.js');

const maxU = (s) => { let m = 0; for (let i = 0; i < s.N; i++) m = Math.max(m, Math.hypot(s.ux[i], s.uy[i])); return m; };
// débit réel à travers une section verticale, en m³/h
const flowAt = (s, x) => { const i = Math.floor(x / s.dx); let q = 0; for (let j = 0; j < s.ny; j++) q += s.ux[j * s.nx + i]; return q * s.cu * s.dx * s.cfg.depth * 3600; };
// haut et bas reliés entre eux : écoulement uniforme, sans frottement aux parois
function periodicY(s) {
  const CX = [0, 1, 0, -1, 0, 1, -1, -1, 1], CY = [0, 0, 1, 0, -1, 1, 1, -1, -1];
  for (let k = 0; k < 9; k++) for (let i = 0; i < s.nx; i++) for (const j of [0, s.ny - 1]) {
    const si = i - CX[k], sj = (j - CY[k] + s.ny) % s.ny;
    if (si >= 0 && si < s.nx) s.nb[k * s.N + j * s.nx + i] = sj * s.nx + si;
  }
}

test('conduction pure entre deux plaques, avec la loi de paroi et avec le rebond classique', () => {
  for (const law of [true, false]) {
    const s = make({ L: 0.022, H: 0.022, nx: 22, sides: BOX }, [
      { type: 'solid', x: 0, y: 0, w: 0.001, h: 0.022, fixedT: true, T: 30 },
      { type: 'solid', x: 0.021, y: 0, w: 0.001, h: 0.022, fixedT: true, T: 10 }]);
    s.taug0 = law ? 0.7 : 1;      // forte diffusivité : régime établi en peu de pas
    const a = (s.taug0 - 0.5) / 3; s.condW = law ? 2 * a : -1;
    s.run(20000);
    const flux = a * s.dx * s.dx / s.dt * s.fl.rho * s.fl.cp * 20 / 0.020 * 0.022;
    near(s.walls[0].P, flux, 0.002, 'flux chaud');
    near(s.walls[1].P, -flux, 0.002, 'flux froid');
    near(s.T[10 * s.nx + 5], 30 - 20 * 4.5 / 20, 0.001, 'profil linéaire');
  }
});

test("bilan d'énergie : la chaleur stockée égale celle des parois et des échangeurs", () => {
  const s = make({ L: 1, H: 0.6, nx: 80, gravity: true, sides: BOX }, [
    { type: 'solid', x: 0.1, y: 0.05, w: 0.1, h: 0.3, fixedT: true, T: 60 },
    { type: 'solid', x: 0.9, y: 0.2, w: 0.1, h: 0.4, fixedT: true, T: 5 },
    { type: 'exchanger', x: 0.4, y: 0.1, w: 0.2, h: 0.1, mode: 'P', P: 300, Tc: 20, ha: 0, dp: 5, vnom: 1 },
    { type: 'exchanger', x: 0.6, y: 0.4, w: 0.1, h: 0.1, mode: 'T', P: 0, Tc: 0, ha: 30000, dp: 5, vnom: 1 }]);
  s.run(1500);
  const heat = () => { let q = 0; for (let k = 0; k < 5; k++) for (let i = 0; i < s.N; i++) if (s.type[i] === 0) q += s.g0[k * s.N + i]; return q * s.powerScale() * s.dt; };
  const all = () => [...s.walls, ...s.exch].map(o => o.P);
  const h0 = heat(); let given = 0, p = all();
  for (let n = 0; n < 300; n++) { s.run(1); const q = all(); q.forEach((v, i) => { given += (v - 0.98 * p[i]) / 0.02 * s.dt; }); p = q; }
  near(heat() - h0, given, 0.01, 'énergie stockée (J)');
});

test("perte de charge d'un échangeur, à plusieurs vitesses et résolutions", () => {
  for (const [nx, dp, ratio] of [[64, 3, 1], [128, 3, 1], [64, 3, 0.2]]) {
    const v = 1.5, L = 1.6, H = 0.2;
    const s = make({ L, H, nx, sides: DUCT }, [
      { type: 'fan', x: 0.3, y: 0, w: 0.1, h: H, dir: 'droite', Q: v * H * 3600 },
      { type: 'exchanger', x: 0.8, y: 0, w: 0.1, h: H, mode: 'P', P: 0, Tc: 20, ha: 0, dp, vnom: v }]);
    s.fans[0].comp.Q *= ratio;      // vitesse de référence inchangée : la batterie est dans une zone lente
    periodicY(s); s.tau0 = 1;       // écoulement uniforme et laminaire
    s.run(12000);
    const p = (x) => s.rho[2 * s.nx + Math.floor(x / s.dx)] / 3 * s.ps;
    near(p(0.75) - p(0.95), dp * ratio * ratio, 0.03, `Δp (nx = ${nx}, v = ${v * ratio} m/s)`);
  }
});

test('radiateur dans une pièce : puissance proche de la corrélation usuelle, températures entre celles des sources', () => {
  const s = make({ L: 1.5, H: 1.2, nx: 90, Tamb: 16, gravity: true, sides: BOX }, [
    { type: 'solid', x: 0.2, y: 0.2, w: 0.1, h: 0.6, fixedT: true, T: 55 },
    { type: 'solid', x: 1.4, y: 0.4, w: 0.1, h: 0.6, fixedT: true, T: 5 }]);
  s.run(5000);
  let P = 0, Tm = 0, n = 0, lo = Infinity, hi = -Infinity;
  for (let k = 0; k < 50; k++) { s.run(20); P += s.walls[0].P / 50; }
  for (let i = 0; i < s.N; i++) if (s.type[i] === 0) { Tm += s.T[i]; n++; lo = Math.min(lo, s.T[i]); hi = Math.max(hi, s.T[i]); }
  const dT = 55 - Tm / n, ref = 1.42 * (dT / 0.6) ** 0.25 * 1.4 * dT;      // h = 1,42 (ΔT / H)^0,25 sur 1,4 m²
  near(P, ref, 0.4, 'puissance');
  assert.ok(lo > 4.5 && hi < 55.5, `températures : ${lo} à ${hi}`);
});

test('ventilateur : débit imposé dans les deux sens', () => {
  for (const Q of [1200, -1200]) {
    const s = make({ L: 2, H: 0.6, nx: 100, depth: 0.4, sides: DUCT }, [{ type: 'fan', x: 0.6, y: 0, w: 0.1, h: 0.6, dir: 'droite', Q }]);
    s.run(9000);
    near(s.fanReport(s.fans[0]).Q, Q, 0.03, 'débit affiché');
    near(flowAt(s, 1.4), Q, 0.05, 'débit réel en aval');
    assert.ok(maxU(s) < 0.25, `vitesse de réseau trop élevée : ${maxU(s)}`);
  }
});

test('échangeur posé sur la moitié du ventilateur : débit affiché et débit réel identiques', () => {
  const s = make({ L: 2, H: 0.6, nx: 100, depth: 0.4, sides: DUCT }, [
    { type: 'fan', x: 0.4, y: 0, w: 0.1, h: 0.6, dir: 'droite', Q: 1200 },
    { type: 'exchanger', x: 0.4, y: 0, w: 0.1, h: 0.3, mode: 'P', P: 0, Tc: 20, ha: 0, dp: 1, vnom: 1.5 }]);
  s.run(9000);
  near(s.fanReport(s.fans[0]).Q, 1200, 0.03, 'débit affiché');
  let q = 0; for (let n = 0; n < 50; n++) { s.run(20); q += flowAt(s, 1.4) / 50; }
  near(q, 1200, 0.05, 'débit réel en aval');
});

test('échangeur à moitié caché par une paroi : la puissance imposée est conservée', () => {
  const exch = { type: 'exchanger', x: 1, y: 0, w: 0.1, h: 0.6, mode: 'P', P: 4000, Tc: 20, ha: 0, dp: 10, vnom: 1.5 };
  const wall = { type: 'solid', x: 1, y: 0, w: 0.1, h: 0.3, fixedT: false, T: 20 };
  for (const comps of [[exch, wall], [wall, exch]]) {
    const s = make({ L: 2, H: 0.6, nx: 80, sides: DUCT }, comps);
    s.run(600);
    near(s.exch[0].P, 4000, 0.001, 'puissance');
  }
});

test('eau froide : une source à 2 °C et une source à 6 °C font monter l\'eau à 4 °C de la même façon', () => {
  const [froid, chaud] = [2, 6].map((T) => {
    const s = make({ fluid: 'eau4', L: 0.1, H: 0.1, nx: 48, Tamb: 4, gravity: true, sides: BOX }, [{ type: 'solid', x: 0.04, y: 0.02, w: 0.02, h: 0.01, fixedT: true, T }]);
    s.run(6000);
    return s.uy[18 * s.nx + 24];
  });
  assert.ok(froid > 1e-6, `l'eau doit monter : uy = ${froid}`);
  near(chaud, froid, 0.001, 'vitesse au-dessus de la source');
});

test('modification en cours de calcul : états conservés, cellules libérées remises à l\'ambiante', () => {
  const fan = { id: 1, type: 'fan', x: 0.6, y: 0, w: 0.1, h: 0.6, dir: 'droite', Q: 1200 };
  const wall = { id: 2, type: 'solid', x: 1.2, y: 0.2, w: 0.2, h: 0.2, fixedT: true, T: 50 };
  const s = make({ L: 2, H: 0.6, nx: 80, sides: DUCT }, [fan, wall]);
  s.run(2000);
  const F = s.fans[0].F, P = s.walls[0].P, c = 12 * s.nx + 52;
  assert.ok(F > 0 && P > 0);
  assert.equal(s.type[c], 2);
  s.setComponents([fan, wall]);
  assert.equal(s.fans[0].F, F); assert.equal(s.walls[0].P, P);
  s.setComponents([fan]);
  assert.equal(s.type[c], 0); assert.equal(s.T[c], 20); assert.equal(s.walls.length, 0);
});

test(`au-delà de ${MAXE} échangeurs, les suivants sont ignorés sans erreur`, () => {
  const comps = Array.from({ length: MAXE + 1 }, (_, i) => ({ type: 'exchanger', x: 0.1 + 0.1 * i, y: 0.2, w: 0.08, h: 0.2, mode: 'P', P: 100, Tc: 20, ha: 0, dp: 1, vnom: 1 }));
  const s = make({ L: 2, H: 0.6, nx: 100, sides: BOX }, comps);
  s.run(400);
  assert.equal(s.exch.length, MAXE);
  for (const e of s.exch) near(e.P, 100, 0.001, 'puissance');
});
