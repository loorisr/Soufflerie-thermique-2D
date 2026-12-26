// ===== Noyau de calcul en WebAssembly SIMD =====
// Mêmes équations que Solver.stepOnce (solver.js), qui reste la référence : toute modification se fait dans les deux
// fichiers, et tests/noyau.test.js compare leurs résultats. Compilation : python3 build.py --noyau (clang et wasm-ld).
//
// Les cellules sont réparties en deux groupes par wasm.js :
//  - ordinaires : fluide, huit voisins fluides, ni échangeur ni ventilateur. Elles forment des suites contiguës
//    que le compilateur traite quatre par quatre ;
//  - particulières : toutes les autres cellules fluides, traitées une à une avec la table des voisins.

typedef struct { float tau0, taug0, gb, gb2, cs2x, peCell, condW, stWall, sE, sEps, prt; } Params;

// Tous les tableaux vivent dans la mémoire partagée avec JavaScript (voir l'ordre dans wasm.js).
typedef struct {
  int N, nx, nRuns, nSpecial;
  const float *fA; float *fB; const float *gA; float *gB;
  float *rho, *ux, *uy, *th;
  const float *sponge, *drag, *hk, *hT, *hq, *Tw;
  const int *nb, *zone, *fan, *wall, *runs, *special;
  const float *fans;                         // par ventilateur : F, dx, dy, -
  double *fanAcc, *exAcc, *exT, *wAcc;
} Grid;

static const int OPP[9] = {0, 3, 4, 1, 2, 7, 8, 5, 6};
static const float CX[9] = {0, 1, 0, -1, 0, 1, -1, -1, 1}, CY[9] = {0, 0, 1, 0, -1, 1, 1, -1, -1};
static const float W9[9] = {4.f / 9, 1.f / 9, 1.f / 9, 1.f / 9, 1.f / 9, 1.f / 36, 1.f / 36, 1.f / 36, 1.f / 36};
static const float W5[5] = {1.f / 3, 1.f / 6, 1.f / 6, 1.f / 6, 1.f / 6};

#define INLINE static inline __attribute__((always_inline))
INLINE float root(float x) { return __builtin_sqrtf(x); }

typedef struct { float rho, ux, uy, th, src; } Macro;

// Collision MRT + LES pour l'écoulement (f), BGK pour la température (g). Avec des constantes nulles pour force, C et
// source, le compilateur retire les branches et la boucle des cellules ordinaires devient vectorisable.
INLINE Macro collide(const Params *p, float *f, float *g, float sponge, float ax, float ay, float C, float hk, float hT, float hq) {
  const float f0 = f[0], f1 = f[1], f2 = f[2], f3 = f[3], f4 = f[4], f5 = f[5], f6 = f[6], f7 = f[7], f8 = f[8];
  const float sa = f1 + f2 + f3 + f4, sd = f5 + f6 + f7 + f8;
  float m1 = -4 * f0 - sa + 2 * sd, m2 = 4 * f0 - 2 * sa + sd;
  float m4 = -2 * f1 + 2 * f3 + f5 - f6 - f7 + f8, m6 = -2 * f2 + 2 * f4 + f5 + f6 - f7 - f8;
  float m7 = f1 - f2 + f3 - f4, m8 = f5 - f6 + f7 - f8;
  const float mx = f1 - f3 + f5 - f6 - f7 + f8, my = f2 - f4 + f5 + f6 - f7 - f8;
  float drho = f0 + sa + sd;
  const int sane = (1 + drho > 0.2f) & (1 + drho < 5.f);
  drho = sane ? drho : 0.f;
  const float rho = 1 + drho, th = g[0] + g[1] + g[2] + g[3] + g[4];
  // forces : flottabilité, ventilateur, résistance de l'échangeur
  float Fx = rho * ax, Fy = rho * th * (p->gb + p->gb2 * th) + rho * ay;
  float ux = (mx + 0.5f * Fx) / rho, uy = (my + 0.5f * Fy) / rho;
  if (C > 0) {
    const float s = 0.5f * (root(1 + 2 * C * root(ux * ux + uy * uy)) - 1);
    ux /= 1 + s; uy /= 1 + s;
    Fx -= 2 * rho * s * ux; Fy -= 2 * rho * s * uy;
  }
  const float um = root(ux * ux + uy * uy), lim = um > 0.3f ? 0.3f / um : 1.f;
  ux *= lim; uy *= lim;
  const float usq = ux * ux + uy * uy;
  const float eEq = -2 * drho + 3 * rho * usq, epsEq = drho - 3 * rho * usq;
  const float pxxEq = rho * (ux * ux - uy * uy), pxyEq = rho * ux * uy;
  // LES : norme du tenseur hors équilibre
  const float nE = m1 - eEq, nXX = m7 - pxxEq, nXY = m8 - pxyEq;
  const float Pxx = (nE * (1.f / 3) + nXX) * 0.5f, Pyy = (nE * (1.f / 3) - nXX) * 0.5f;
  const float Q = root(Pxx * Pxx + Pyy * Pyy + 2 * nXY * nXY);
  const float t0 = p->tau0 + sponge, tau = 0.5f * (t0 + root(t0 * t0 + p->cs2x * Q / rho));
  const float sv = 1 / tau, sq = 8 * (2 - sv) / (8 - sv), uF = ux * Fx + uy * Fy;
  m1 += -p->sE * nE + (1 - 0.5f * p->sE) * 6 * uF;
  m2 += -p->sEps * (m2 - epsEq) - (1 - 0.5f * p->sEps) * 6 * uF;
  m4 += -sq * (m4 + rho * ux) - (1 - 0.5f * sq) * Fx;
  m6 += -sq * (m6 + rho * uy) - (1 - 0.5f * sq) * Fy;
  m7 += -sv * nXX + (1 - 0.5f * sv) * 2 * (ux * Fx - uy * Fy);
  m8 += -sv * nXY + (1 - 0.5f * sv) * (uy * Fx + ux * Fy);
  const float a0 = drho * (1.f / 9), a1 = m1 * (1.f / 36), a2 = m2 * (1.f / 36), a3 = (mx + Fx) * (1.f / 6), a4 = m4 * (1.f / 12);
  const float a5 = (my + Fy) * (1.f / 6), a6 = m6 * (1.f / 12), a7 = m7 * 0.25f, a8 = m8 * 0.25f;
  const float b = a0 - a1 - 2 * a2, d = a0 + 2 * a1 + a2;
  f[0] = a0 - 4 * a1 + 4 * a2;
  f[1] = b + a3 - 2 * a4 + a7; f[2] = b + a5 - 2 * a6 - a7;
  f[3] = b - a3 + 2 * a4 + a7; f[4] = b - a5 + 2 * a6 - a7;
  f[5] = d + a3 + a4 + a5 + a6 + a8; f[6] = d - a3 - a4 + a5 + a6 - a8;
  f[7] = d - a3 - a4 - a5 - a6 + a8; f[8] = d + a3 + a4 - a5 - a6 - a8;
  // thermique
  const float src = hk > 0 ? hk * (hT - th) : hq;
  const float tles = p->taug0 + (tau - p->tau0) / p->prt, tpe = 0.5f + 3 * um / p->peCell;
  const float og = 1 / (tles > tpe ? tles : tpe), e = (1.f / 6) * th, x = 3 * ux * e, y = 3 * uy * e;
  g[0] += -og * (g[0] - 2 * e) + src * (1.f / 3);
  g[1] += -og * (g[1] - e - x) + src * (1.f / 6); g[3] += -og * (g[3] - e + x) + src * (1.f / 6);
  g[2] += -og * (g[2] - e - y) + src * (1.f / 6); g[4] += -og * (g[4] - e + y) + src * (1.f / 6);
  return (Macro){rho, ux, uy, th, src};
}

__attribute__((export_name("step"))) void step(const Grid *restrict G, const Params *restrict p) {
  const int N = G->N, nx = G->nx;
  const float *restrict fA = G->fA, *restrict gA = G->gA, *restrict sponge = G->sponge;
  float *restrict fB = G->fB, *restrict gB = G->gB, *restrict rho = G->rho, *restrict ux = G->ux, *restrict uy = G->uy, *restrict th = G->th;
  const Params P = *p;
#define STORE(c) do { \
    for (int k = 0; k < 9; k++) fB[k * N + c] = f[k]; \
    for (int k = 0; k < 5; k++) gB[k * N + c] = g[k]; \
    rho[c] = m.rho; ux[c] = m.ux; uy[c] = m.uy; th[c] = m.th + m.src; } while (0)

  for (int r = 0; r < G->nRuns; r++) {
    const int from = G->runs[2 * r], to = G->runs[2 * r + 1];
#pragma clang loop vectorize(assume_safety) vectorize_width(4) interleave(disable)
    for (int c = from; c < to; c++) {
      float f[9] = {fA[c], fA[N + c - 1], fA[2 * N + c - nx], fA[3 * N + c + 1], fA[4 * N + c + nx],
        fA[5 * N + c - 1 - nx], fA[6 * N + c + 1 - nx], fA[7 * N + c + 1 + nx], fA[8 * N + c - 1 + nx]};
      float g[5] = {gA[c], gA[N + c - 1], gA[2 * N + c - nx], gA[3 * N + c + 1], gA[4 * N + c + nx]};
      const Macro m = collide(&P, f, g, sponge[c], 0, 0, 0, 0, 0, 0);
      STORE(c);
    }
  }

  // voisins : >= 0 source fluide ; -1 rebond adiabatique ; -2 bord ouvert ; <= -3 paroi à T imposée (-3 - indice)
  for (int q = 0; q < G->nSpecial; q++) {
    const int c = G->special[q];
    const float u0x = ux[c], u0y = uy[c], u0sq = u0x * u0x + u0y * u0y, thc = th[c];
    float f[9], g[5];
    for (int k = 0; k < 9; k++) {
      const int v = G->nb[k * N + c];
      if (v >= 0) f[k] = fA[k * N + v];
      else if (v == -2) {
        const float cu = CX[k] * u0x + CY[k] * u0y;
        f[k] = -fA[OPP[k] * N + c] + 2 * W9[k] * (4.5f * cu * cu - 1.5f * u0sq);
      } else f[k] = fA[OPP[k] * N + c];
    }
    for (int k = 0; k < 5; k++) {
      const int v = G->nb[k * N + c];
      const float out = gA[OPP[k] * N + c];
      if (v >= 0) g[k] = gA[k * N + v];
      else if (v == -2) {
        const float cu = CX[k] * u0x + CY[k] * u0y;
        g[k] = W5[k] * (cu > 0 ? 0 : thc) * (1 + 3 * cu);
      } else if (v == -1) g[k] = out;
      else {
        const int s = -3 - v, w = G->wall[s];
        g[k] = P.condW >= 0 ? out + (P.condW + P.stWall * root(u0sq)) * (G->Tw[s] - thc) : -out + 2 * W5[k] * G->Tw[s];
        if (w >= 0) G->wAcc[w] += g[k] - out;
      }
    }
    const int n = G->fan[c], z = G->zone[c];
    const float *F = n >= 0 ? G->fans + 4 * n : 0;
    const Macro m = collide(&P, f, g, sponge[c], F ? F[0] * F[1] : 0, F ? F[0] * F[2] : 0, G->drag[c],
      z >= 0 ? G->hk[c] : 0, z >= 0 ? G->hT[c] : 0, z >= 0 ? G->hq[c] : 0);
    if (F) G->fanAcc[n] += m.ux * F[1] + m.uy * F[2];
    if (z >= 0) { G->exAcc[z] += m.src; G->exT[z] += m.th; }
    STORE(c);
  }
}
