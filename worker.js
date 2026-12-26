// ===== Solveur processeur dans un Web Worker (même interface que GpuSolver) =====
// Le calcul tourne en tâche de fond : l'affichage reste fluide et le processeur calcule sans attendre l'écran.

// Exécuté dans le worker, à la suite de solver.js, de wasm.js et du noyau (KERNEL).
function workerMain() {
  let s = null, gen = 0;
  self.onmessage = ({ data: m }) => {
    if (m.cmd === 'init') { s = fastestSolver(m.cfg, m.comps, KERNEL); self.postMessage({ ready: true, wasm: !!s.wasm }); }
    else if (m.cmd === 'set') { gen = m.gen; s.setComponents(m.comps); }
    else if (m.cmd === 'run') {
      s.run(m.n);
      const fields = [s.rho, s.ux, s.uy, s.T].map((a, i) => {
        const out = m.recycled ? new Float32Array(m.recycled[i]) : new Float32Array(a.length);
        out.set(a);
        return out;
      });
      self.postMessage({ gen, step: s.step, fields,
        fans: s.fans.map(f => [f.F, f.meas]), exch: s.exch.map(e => [e.P, e.Tm]), walls: s.walls.map(w => w.P),
      }, fields.map(a => a.buffer));
    }
  };
}

class WorkerSolver extends Solver {
  // source : texte du script « solver-src » de la page
  static create(cfg, comps, source) {
    const s = new WorkerSolver(cfg, comps);
    s.gen = 0; s.lost = false; s.resolve = null; s.recycled = null;
    const url = URL.createObjectURL(new Blob([source, '\n(', workerMain.toString(), ')();'], { type: 'text/javascript' }));
    return new Promise((resolve, reject) => {
      const w = new Worker(url);
      s.w = w;
      w.onmessage = ({ data }) => {
        if (data.ready) { URL.revokeObjectURL(url); s.wasm = data.wasm; resolve(s); } else s.receive(data);
      };
      w.onerror = (e) => { s.lost = true; w.terminate(); reject(new Error(e.message || 'Web Worker indisponible')); s.settle(false); };
      w.postMessage({ cmd: 'init', cfg, comps });
    });
  }

  // appelé une première fois par le constructeur, avant la création du worker
  setComponents(comps) {
    super.setComponents(comps);
    if (this.w) this.w.postMessage({ cmd: 'set', gen: ++this.gen, comps });
  }

  runAsync(n) {
    if (this.resolve || this.lost || this.destroyed) return Promise.resolve(false);
    return new Promise((resolve) => {
      this.resolve = resolve;
      const r = this.recycled; this.recycled = null;
      this.w.postMessage({ cmd: 'run', n, recycled: r }, r || []);
    });
  }

  receive(m) {
    this.step = m.step;
    if (m.gen === this.gen) {      // sinon les composants ont changé entre-temps : résultat ignoré
      const old = [this.rho, this.ux, this.uy, this.T];
      [this.rho, this.ux, this.uy, this.T] = m.fields;
      this.recycled = old.map(a => a.buffer);
      this.fans.forEach((f, i) => { [f.F, f.meas] = m.fans[i]; });
      this.exch.forEach((e, i) => { [e.P, e.Tm] = m.exch[i]; });
      this.walls.forEach((w, i) => { w.P = m.walls[i]; });
    } else this.recycled = m.fields.map(a => a.buffer);
    this.settle(true);
  }

  settle(ok) { const r = this.resolve; this.resolve = null; if (r) r(ok); }
  destroy() { this.destroyed = true; this.w.terminate(); this.settle(false); }
}

// Repli si les Web Workers sont interdits : calcul par petits lots sur le fil principal.
function mainThreadSolver(cfg, comps) {
  const s = fastestSolver(cfg, comps, KERNEL);
  s.runAsync = async (n) => { s.run(n); await new Promise(r => setTimeout(r)); return true; };
  s.destroy = () => { s.destroyed = true; };
  return s;
}
