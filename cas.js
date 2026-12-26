// ===== Montages : sauvegarde JSON, lien de partage, vérification des données ouvertes =====
const CASE_FORMAT = 'soufflerie-thermique-2d';
const CASE_MAX_COMPS = 300, CASE_MAX_CELLS = 2e6, CASE_MAX_BYTES = 1e6;

function packCase(cfg, comps) {
  const { fluid, L, H, nx, nxCpu, Tamb, gravity, depth, sides } = cfg;
  return { format: CASE_FORMAT, version: 1, cfg: { fluid, L, H, nx, nxCpu, Tamb, gravity, depth, sides: { ...sides } },
    comps: comps.map(({ id, ...c }) => c) };
}

// Un fichier ou un lien vient de n'importe où : seuls les champs connus sont repris, avec le bon type et bornés.
function sanitizeCase(o) {
  if (!o || typeof o !== 'object' || o.format !== CASE_FORMAT || !o.cfg || !Array.isArray(o.comps)) throw new Error('ce n\'est pas un montage de la soufflerie');
  if (o.version !== 1) throw new Error('version de montage inconnue');
  if (o.comps.length > CASE_MAX_COMPS) throw new Error(`plus de ${CASE_MAX_COMPS} composants`);
  const num = (src, key, lo, hi, def) => {
    const v = src[key];
    if (v === undefined && def !== undefined) return def;
    if (typeof v !== 'number' || !isFinite(v)) throw new Error(`valeur « ${key} » invalide`);
    return Math.min(hi, Math.max(lo, v));
  };
  const pick = (v, list, key) => { if (!list.includes(v)) throw new Error(`valeur « ${key} » invalide`); return v; };
  const c = o.cfg, L = num(c, 'L', 0.01, 1000), H = num(c, 'H', 0.01, 1000);
  const nxMax = Math.max(32, Math.min(960, Math.floor(Math.sqrt(CASE_MAX_CELLS * L / H))));
  const cfg = { fluid: pick(c.fluid, Object.keys(FLUIDS), 'fluid'), L, H,
    nx: Math.round(num(c, 'nx', 32, nxMax)), Tamb: num(c, 'Tamb', -100, 1000), gravity: !!c.gravity, depth: num(c, 'depth', 0.001, 1000), sides: {} };
  if (c.nxCpu !== undefined) cfg.nxCpu = Math.round(num(c, 'nxCpu', 32, nxMax));
  for (const k of ['gauche', 'droite', 'bas', 'haut']) cfg.sides[k] = pick((c.sides || {})[k], ['ouvert', 'paroi'], k);
  const T = [-273, 3000], BIG = 1e9;
  const comps = o.comps.map((p) => {
    if (!p || typeof p !== 'object') throw new Error('composant invalide');
    const q = { type: pick(p.type, ['solid', 'exchanger', 'fan'], 'type'), name: String(p.name === undefined ? '' : p.name).slice(0, 80),
      x: num(p, 'x', 0, L), y: num(p, 'y', 0, H), w: num(p, 'w', 0, L), h: num(p, 'h', 0, H) };
    if (q.type === 'solid') Object.assign(q, { fixedT: !!p.fixedT, T: num(p, 'T', ...T, 20) });
    else if (q.type === 'fan') Object.assign(q, { dir: pick(p.dir, Object.keys(DIRS), 'dir'), Q: num(p, 'Q', -BIG, BIG) });
    else Object.assign(q, { mode: pick(p.mode, ['T', 'P'], 'mode'), Tc: num(p, 'Tc', ...T, 20), ha: num(p, 'ha', 0, BIG, 30000),
      P: num(p, 'P', -BIG, BIG, 0), dp: num(p, 'dp', 0, BIG, 0), vnom: num(p, 'vnom', 0.01, BIG, 1) });
    return q;
  });
  return { cfg, comps };
}

// Lien : JSON compressé (deflate) puis base64 pour URL, dans la partie après « # » qui n'est jamais envoyée au serveur.
async function pipeBytes(bytes, transform, max) {
  const rd = new Blob([bytes]).stream().pipeThrough(transform).getReader();
  const parts = []; let n = 0;
  for (;;) {
    const { done, value } = await rd.read();
    if (done) break;
    n += value.length;
    if (n > max) { rd.cancel().catch(() => {}); throw new Error('montage trop volumineux'); }
    parts.push(value);
  }
  const out = new Uint8Array(n); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
async function encodeCase(pack) {
  const z = await pipeBytes(new TextEncoder().encode(JSON.stringify(pack)), new CompressionStream('deflate-raw'), CASE_MAX_BYTES);
  let b = ''; for (const x of z) b += String.fromCharCode(x);
  return 'm=' + btoa(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function decodeCase(hash) {
  const m = /^#?m=([\w-]+)$/.exec(hash);
  if (!m) throw new Error('lien incomplet');
  let json;
  try {
    const b = atob(m[1].replace(/-/g, '+').replace(/_/g, '/'));
    json = JSON.parse(new TextDecoder().decode(await pipeBytes(Uint8Array.from(b, c => c.charCodeAt(0)), new DecompressionStream('deflate-raw'), CASE_MAX_BYTES)));
  } catch (e) { throw new Error('lien illisible ou tronqué'); }
  return sanitizeCase(json);
}

if (typeof module !== 'undefined') module.exports = { packCase, sanitizeCase, encodeCase, decodeCase };
