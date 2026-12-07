// Modelo de árbol de mango y del escaneo LiDAR del iPhone (para las simulaciones).
import { fitCircle } from '../../web/js/lidar.js';
import { rng } from '../../web/js/alometria.js';
export let R = rng(20261207);
export const reseed = (s) => { R = rng(s); };
export const U = (a, b) => a + (b - a) * R.u(), G = (m, s) => m + s * R.n();
// ---------- modelo del árbol ----------
export function makeTree(opts = {}) {
  const forked = opts.forked ?? R.u() < 0.2;
  const nStems = forked ? (R.u() < 0.6 ? 2 : 3) : 1;
  const Dmain = U(10, 60); // cm, DAP equivalente objetivo
  const stems = [];
  if (nStems === 1) stems.push({ d: Dmain, ox: 0, oz: 0 });
  else {
    const w = Array.from({ length: nStems }, () => U(0.6, 1.0)); const s = Math.sqrt(w.reduce((a, b) => a + b * b, 0));
    let ang = U(0, 2 * Math.PI);
    w.forEach((wi, i) => { const d = Dmain * wi / s, sep = d / 200 + U(0.03, 0.12) + (i ? stems[0].d / 200 : 0); stems.push({ d, ox: i ? Math.cos(ang) * sep : 0, oz: i ? Math.sin(ang) * sep : 0 }); ang += U(1.5, 3); });
  }
  for (const st of stems) {
    st.ell = U(1.0, 1.12); st.rot = U(0, Math.PI); st.lean = Math.min(20, Math.abs(G(0, 6))) * Math.PI / 180; st.leanAz = U(0, 2 * Math.PI);
    st.rough = Array.from({ length: 6 }, (_, k) => [U(0.0008, 0.0025) / (k + 1) ** 0.5, U(0, 2 * Math.PI), k + 3]);
  }
  const Deq = Math.sqrt(stems.reduce((a, s) => a + s.d * s.d, 0));
  const H = Math.min(12, Math.max(3, (2 + 0.12 * Deq) * U(0.85, 1.15)));
  const rc = Math.min(7, 0.08 * Deq + U(0.6, 1.6)); // radio de copa (m)
  const base = U(0.8, 1.6);
  return { stems, Deq, H, rc, base, crownOff: [G(0, 0.15 * rc), G(0, 0.15 * rc)], hTop: H };
}
// radio del corte perpendicular al eje (con elipse y rugosidad), ángulo local ψ
export function radiusAt(st, psi) {
  const a = st.d / 200 * Math.sqrt(st.ell), b = st.d / 200 / Math.sqrt(st.ell); // misma área aprox.
  const t = psi - st.rot, r = a * b / Math.sqrt((b * Math.cos(t)) ** 2 + (a * Math.sin(t)) ** 2);
  return r + st.rough.reduce((s, [amp, ph, k]) => s + amp * Math.sin(k * psi + ph), 0);
}
// "DAP de cinta" = perímetro/π del corte perpendicular (lo que mide la cinta diamétrica)
export function tapeD(st) { let P = 0, prev = null; for (let i = 0; i <= 720; i++) { const p = 2 * Math.PI * i / 720, r = radiusAt(st, p), q = [r * Math.cos(p), r * Math.sin(p)]; if (prev) P += Math.hypot(q[0] - prev[0], q[1] - prev[1]); prev = q; } return 100 * P / Math.PI; }

// ---------- escaneo LiDAR simulado ----------
export function scan(tree, cfg) {
  const pts = []; const rs = cfg.dist, cov = cfg.cov, phi0 = U(0, 2 * Math.PI);
  const frames = Math.round(120 * cov);
  const pathLen = rs * cov * 2 * Math.PI; let drift = [0, 0, 0]; const dstep = cfg.drift * pathLen / Math.sqrt(frames);
  const groundErr = G(0, 0.015);
  for (let f = 0; f < frames; f++) {
    drift = drift.map((v) => v + G(0, dstep) * (1 / Math.sqrt(1)));
    drift[1] *= 0.5; // la deriva vertical de ARKit es menor (gravedad observada)
    const phi = phi0 + 2 * Math.PI * cov * f / Math.max(1, frames - 1);
    const cam = [rs * Math.cos(phi), 1.4, rs * Math.sin(phi)];
    for (const st of tree.stems) {
      for (let k = 0; k < cfg.ptsPerFrame; k++) {
        const h = U(0.95, 1.65);
        // eje inclinado: el centro del fuste se desplaza con la altura
        const ex = st.ox + Math.tan(st.lean) * h * Math.cos(st.leanAz), ez = st.oz + Math.tan(st.lean) * h * Math.sin(st.leanAz);
        const view = Math.atan2(cam[2] - ez, cam[0] - ex);
        const psi = view + U(-Math.PI / 2, Math.PI / 2); // cara visible
        const dloc = (st.d + (1.3 - h) * 1.0) / st.d; // ahusamiento ≈ 1 cm de diámetro por m
        const rr = radiusAt(st, psi) * dloc;
        // corte horizontal de un cilindro inclinado = se alarga en la dirección de inclinación
        const along = Math.cos(psi - st.leanAz);
        const rx = rr * Math.cos(psi) + (1 / Math.cos(st.lean) - 1) * rr * along * Math.cos(st.leanAz);
        const rz = rr * Math.sin(psi) + (1 / Math.cos(st.lean) - 1) * rr * along * Math.sin(st.leanAz);
        let p = [ex + rx, h, ez + rz];
        // oclusión por los otros fustes (simple: se descarta si otro fuste está entre cámara y punto)
        const ray = p.map((v, i) => v - cam[i]), L = Math.hypot(...ray);
        let blocked = false;
        for (const o of tree.stems) if (o !== st) { const t = ((o.ox - cam[0]) * ray[0] + (o.oz - cam[2]) * ray[2]) / (ray[0] ** 2 + ray[2] ** 2); if (t > 0 && t < 1) { const cx = cam[0] + t * ray[0], cz = cam[2] + t * ray[2]; if (Math.hypot(cx - o.ox, cz - o.oz) < o.d / 200) blocked = true; } }
        if (blocked || L > 4) continue;
        const nrm = [Math.cos(psi), 0, Math.sin(psi)], cosi = Math.abs((-ray[0] * nrm[0] - ray[2] * nrm[2]) / Math.hypot(ray[0], ray[2]));
        let sig = (cfg.s0 + cfg.s1 * L) / Math.max(0.35, cosi);
        let dr = G(0, sig);
        if (cosi < 0.25 && R.u() < cfg.mixed) dr += U(0.02, 0.35); // píxeles mixtos en el borde (se mezcla con el fondo)
        const u = ray.map((v) => v / L); p = p.map((v, i) => v + u[i] * dr + drift[i]);
        p[1] -= groundErr;
        p.push(f / Math.max(1, frames - 1)); pts.push(p);
      }
    }
    // maleza / chupones cerca del tronco
    if (tree.weeds && R.u() < 0.5) for (let k = 0; k < 4; k++) { const a = U(0, 2 * Math.PI), d = tree.stems[0].d / 200 + U(0.05, 0.4); pts.push([d * Math.cos(a) + G(0, 0.01), U(1.0, 1.6), d * Math.sin(a) + G(0, 0.01), 0.5]); }
  }
  return pts;
}

// algoritmo anterior (v1.1.x): una sola franja ±2 cm a 1,3 m, sin separar fustes, radio 0,7 m desde la semilla
export function oldDbh(pts, seed) {
  const band = pts.filter((p) => Math.abs(p[1] - 1.3) < 0.02 && (p[0] - seed[0]) ** 2 + (p[2] - seed[2]) ** 2 < 0.49).map((p) => [p[0], p[2]]);
  const f = fitCircle(band); return f ? f.d : NaN;
}

// ---------- altura ----------
export function crownTopSight(tree, cam, sigmaDeg) {
  // punto de la copa (semi-elipsoide) con la mayor elevación vista desde la cámara + error de puntería
  const [cx, cz] = tree.crownOff, a = tree.rc, c = tree.H - tree.base - 0.5, y0 = tree.H - c;
  let best = null;
  for (let i = 0; i < 60; i++) for (let j = 0; j <= 30; j++) {
    const th = 2 * Math.PI * i / 60, ph = (Math.PI / 2) * j / 30;
    const p = [cx + a * Math.cos(ph) * Math.cos(th), y0 + c * Math.sin(ph), cz + a * Math.cos(ph) * Math.sin(th)];
    const hd = Math.hypot(p[0] - cam[0], p[2] - cam[2]), el = Math.atan2(p[1] - cam[1], hd);
    if (!best || el > best.el) best = { p, el, hd };
  }
  const s = sigmaDeg * Math.PI / 180, el = best.el + G(0, s), az = Math.atan2(best.p[2] - cam[2], best.p[0] - cam[0]) + G(0, s);
  return { el, u: [Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)], truth: best.p };
}

