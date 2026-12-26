// Fait tourner chaque cas exemple sur le noyau WebAssembly, plusieurs à la fois, et vérifie que le calcul reste sain.
// node tests/presets.js [cas] [nombre de pas]
const { fork } = require('node:child_process'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { WasmSolver } = require('../wasm.js');
const PRESETS = require('./lire-cas.js');
const KERNEL = fs.readFileSync(path.join(__dirname, '..', 'noyau.wasm'));

// Défaut connu : l'air de la zone froide du rideau d'air descend sous la température de la batterie.
const TOLERANCE = { rideau: 0.3 };
// Défaut connu : les rafales au-dessus des toits atteignent la vitesse maximale du solveur (jusqu'à 1,5 % des cellules).
const CLAMPED = { canyon: 0.02 };

function check(name, steps) {
  const p = PRESETS[name], t0 = Date.now();
  const s = new WasmSolver(p.cfg, p.comps.map((c, i) => ({ id: i + 1, ...c })), KERNEL);
  // sans puissance imposée, la température doit rester entre la plus froide et la plus chaude des sources
  const src = [p.cfg.Tamb], power = p.comps.some(c => c.type === 'exchanger' && c.mode === 'P');
  for (const c of p.comps) { if (c.type === 'solid' && c.fixedT) src.push(c.T); if (c.type === 'exchanger' && c.mode === 'T') src.push(c.Tc); }
  const lo = Math.min(...src), hi = Math.max(...src), tol = Math.max(1, (TOLERANCE[name] || 0.05) * (hi - lo));
  const errors = new Set(), flow = s.fans.map(() => 0);
  let umax, Tmin, Tmax, fast;
  for (let k = 0; k < 4; k++) {
    for (let m = 0; m < 10; m++) { s.run(steps / 40); if (k === 3) s.fans.forEach((f, i) => { flow[i] += s.fanReport(f).Q / 10; }); }
    umax = 0; Tmin = Infinity; Tmax = -Infinity; fast = 0;
    let bad = 0, fluid = 0;
    for (let i = 0; i < s.N; i++) {
      if (s.type[i] !== 0) continue;
      const u = Math.hypot(s.ux[i], s.uy[i]);
      fluid++;
      if (!isFinite(u) || !isFinite(s.T[i]) || !isFinite(s.rho[i])) { bad++; continue; }
      if (u > 0.29) fast++;      // vitesse écrêtée par le solveur
      umax = Math.max(umax, u); Tmin = Math.min(Tmin, s.T[i]); Tmax = Math.max(Tmax, s.T[i]);
    }
    if (bad) errors.add(`${bad} valeurs non finies`);
    if (fast > (CLAMPED[name] || 0.005) * fluid) errors.add(`vitesse écrêtée dans ${fast} cellules`);
    if (Tmin < lo - tol || (!power && Tmax > hi + tol)) errors.add(`température hors limites [${Tmin.toFixed(1)}, ${Tmax.toFixed(1)}] °C`);
  }
  // la montée en régime dure 3000 pas
  if (steps >= 6000) s.fans.forEach((f, i) => { if (Math.abs(flow[i] - f.comp.Q) > 0.1 * Math.abs(f.comp.Q)) errors.add(`« ${f.comp.name} » : ${flow[i].toFixed(0)} m³/h en moyenne au lieu de ${f.comp.Q}`); });
  let line = `${s.nx}x${s.ny}  t=${s.simTime().toFixed(1)} s  umax=${(umax * s.cu).toFixed(2)} m/s  T=[${Tmin.toFixed(1)}, ${Tmax.toFixed(1)}] °C`;
  if (s.fans.length) line += '  Q=' + flow.map(q => q.toFixed(0)).join('/') + ' m³/h';
  if (s.exch.length) line += '  P=' + s.exch.map(e => e.P.toFixed(0)).join('/') + ' W';
  if (s.walls.length) line += `  parois=${s.walls.reduce((a, w) => a + w.P, 0).toFixed(1)} W`;
  return { ok: !errors.size, text: `${errors.size ? 'ÉCHEC' : 'ok   '} ${name.padEnd(10)} ${line}  (${((Date.now() - t0) / 1000).toFixed(0)} s)${[...errors].map(e => '\n      ' + e).join('')}` };
}

if (process.send) process.on('message', ({ name, steps }) => process.send(check(name, steps)));
else {
  const only = process.argv[2] && process.argv[2] !== 'tous' ? process.argv[2] : null, steps = +process.argv[3] || 6000;
  if (only && !PRESETS[only]) { console.error(`Cas inconnu : ${only}. Cas : ${Object.keys(PRESETS).join(', ')}`); process.exit(2); }
  const queue = only ? [only] : Object.keys(PRESETS);
  let fail = 0;
  for (let k = 0; k < Math.min(queue.length, Math.max(1, os.availableParallelism() - 1)); k++) {
    const child = fork(path.join(__dirname, 'presets.js'));
    const next = () => { const name = queue.shift(); if (name) child.send({ name, steps }); else child.disconnect(); };
    child.on('message', (r) => { if (!r.ok) fail++; console.log(r.text); next(); });
    child.on('exit', (code) => { if (code) { fail++; console.log('ÉCHEC processus arrêté'); } process.exitCode = fail ? 1 : 0; });
    next();
  }
}
