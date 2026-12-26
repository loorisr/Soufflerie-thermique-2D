// ===== Solveur processeur accéléré : solver.js dont le pas de calcul est fait par noyau.c (WebAssembly SIMD) =====
// Les tableaux de Solver sont placés dans la mémoire WebAssembly ; tout le reste du code est hérité.

// Sous Node, solver.js est un module ; dans la page, ce fichier est écrit à sa suite.
const REF = typeof module !== 'undefined' ? require('./solver.js')
  : { Solver, MAXF, MAXE, MAXW, CX, CY, CS, PRT, PE_CELL, ST_WALL, S_E, S_EPS };

class WasmSolver extends REF.Solver {
  // kernel : octets de noyau.wasm
  constructor(cfg, comps, kernel) {
    WasmSolver.kernel = kernel;      // lu par alloc(), que le constructeur de Solver appelle
    super(cfg, comps);
    this.wasm = true;
  }

  alloc(Type, n) {
    if (!this.memory) this.openMemory();
    const a = new Type(this.memory.buffer, this.top, n);
    this.top += Math.ceil(a.byteLength / 16) * 16;
    return a;
  }

  openMemory() {
    // au plus 230 octets par cellule, plus la pile, les constantes et les petits tableaux
    this.memory = new WebAssembly.Memory({ initial: Math.ceil((230 * this.N + 262144) / 65536) });
    this.kernel = new WebAssembly.Instance(new WebAssembly.Module(WasmSolver.kernel), { env: { memory: this.memory } }).exports;
    this.top = Math.ceil(this.kernel.__heap_base.value / 16) * 16;
    this.grid = this.alloc(Int32Array, 32); this.params = this.alloc(Float32Array, 16);
    this.fanIn = this.alloc(Float32Array, 4 * REF.MAXF);
    this.fanAcc = this.alloc(Float64Array, REF.MAXF); this.exAcc = this.alloc(Float64Array, REF.MAXE);
    this.exT = this.alloc(Float64Array, REF.MAXE); this.wAcc = this.alloc(Float64Array, REF.MAXW);
    this.runs = this.alloc(Int32Array, this.N + 2); this.special = this.alloc(Int32Array, this.N);
  }

  // sépare les cellules ordinaires, en suites [début, fin[, des cellules particulières (voir noyau.c)
  buildNeighbors() {
    super.buildNeighbors();
    const { N, nx, type, nb, runs, special } = this;
    const shift = Array.from(REF.CX, (x, k) => x + REF.CY[k] * nx);
    let nr = 0, ns = 0, start = -1;
    for (let i = 0; i <= N; i++) {
      let plain = i < N && type[i] === 0 && this.drag[i] === 0 && this.zone[i] < 0 && this.fan[i] < 0;
      for (let k = 0; plain && k < 9; k++) plain = nb[k * N + i] === i - shift[k];
      if (plain) { if (start < 0) start = i; continue; }
      if (start >= 0) { runs[2 * nr] = start; runs[2 * nr + 1] = i; nr++; start = -1; }
      if (i < N && type[i] === 0) special[ns++] = i;
    }
    this.nRuns = nr; this.nSpecial = ns;
  }

  stepOnce() {
    const ptr = (a) => a.byteOffset;
    // même ordre que les structures Grid et Params de noyau.c
    this.grid.set([this.N, this.nx, this.nRuns, this.nSpecial, ...[this.f0, this.f1, this.g0, this.g1, this.rho, this.ux, this.uy, this.th,
      this.sponge, this.drag, this.hk, this.hT, this.hq, this.Tw, this.nb, this.zone, this.fan, this.wall, this.runs, this.special,
      this.fanIn, this.fanAcc, this.exAcc, this.exT, this.wAcc].map(ptr)]);
    this.params.set([this.tau0, this.taug0, this.gb, this.gb2, 18 * Math.SQRT2 * REF.CS ** 2, REF.PE_CELL, this.condW, REF.ST_WALL,
      REF.S_E, REF.S_EPS, REF.PRT]);
    this.fans.forEach((f, i) => { this.fanIn[4 * i] = f.F; this.fanIn[4 * i + 1] = f.dx; this.fanIn[4 * i + 2] = f.dy; });
    this.fanAcc.fill(0); this.exAcc.fill(0); this.exT.fill(0); this.wAcc.fill(0);
    this.kernel.step(ptr(this.grid), ptr(this.params));
    this.endStep(this.fanAcc, this.exAcc, this.exT, this.wAcc);
  }
}

// Solveur le plus rapide disponible : le noyau WebAssembly si le navigateur a les instructions SIMD, sinon solver.js.
function fastestSolver(cfg, comps, kernel) {
  try { if (WebAssembly.validate(kernel)) return new WasmSolver(cfg, comps, kernel); }
  catch (e) { /* WebAssembly absent, interdit par la page, ou mémoire refusée */ }
  return new REF.Solver(cfg, comps);
}

if (typeof module !== 'undefined') module.exports = { WasmSolver, fastestSolver };
