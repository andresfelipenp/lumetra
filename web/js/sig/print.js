// Composición de mapas para imprimir: lienzo con mapa base, capas, cuadrícula en coordenadas planas,
// escala gráfica y numérica, flecha de norte, leyenda, rótulo; exporta PDF (sin librerías) o PNG.

import { transform, crsName, CRS } from './proj.js';

const R = 6378137, D2R = Math.PI / 180;
export const mercX = (lon) => R * lon * D2R;
export const mercY = (lat) => R * Math.log(Math.tan(Math.PI / 4 + lat * D2R / 2));
const lonOf = (x) => x / R / D2R, latOf = (y) => (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) / D2R;

export const PAPERS = { A4: [210, 297], Carta: [216, 279], Oficio: [216, 330], A3: [297, 420] };
export const SCALES = [500, 1000, 2000, 2500, 5000, 10000, 20000, 25000, 50000, 100000];

/** PDF de una página con una imagen JPEG a página completa. wmm/hmm en milímetros. */
export function jpegPDF(jpegBytes, wpx, hpx, wmm, hmm, meta = {}) {
  const W = wmm / 25.4 * 72, H = hmm / 25.4 * 72, enc = new TextEncoder(), parts = [], offs = [];
  let len = 0; const push = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (n, body) => { offs[n] = len; push(`${n} 0 obj\n`); body(); push('\nendobj\n'); };
  const pdfStr = (s) => '(' + String(s).replace(/[\\()]/g, '\\$&').replace(/[^\x20-\x7e]/g, (c) => ({ á: 'a', é: 'e', í: 'i', ó: 'o', ú: 'u', ñ: 'n', Á: 'A', É: 'E', Í: 'I', Ó: 'O', Ú: 'U', Ñ: 'N' }[c] || '')) + ')';
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => push('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'));
  obj(3, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W.toFixed(2)} ${H.toFixed(2)}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`));
  obj(4, () => { push(`<< /Type /XObject /Subtype /Image /Width ${wpx} /Height ${hpx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`); push(jpegBytes); push('\nendstream'); });
  const content = `q ${W.toFixed(2)} 0 0 ${H.toFixed(2)} 0 0 cm /Im0 Do Q`;
  obj(5, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
  obj(6, () => push(`<< /Title ${pdfStr(meta.title || 'Mapa')} /Author ${pdfStr(meta.author || '')} /Creator (Lumetra SIG) /CreationDate (D:${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}) >>`));
  const xref = len;
  push(`xref\n0 7\n0000000000 65535 f \n${[1, 2, 3, 4, 5, 6].map((n) => String(offs[n]).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}

async function tileImg(url) {
  try {
    const r = await fetch(url, { mode: 'cors' }); if (!r.ok) return null;
    return await createImageBitmap(await r.blob());
  } catch { return null; }
}
const BASEMAPS = {
  satelite: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
  calles: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
  topo: (z, x, y) => `https://a.tile.opentopomap.org/${z}/${x}/${y}.png`,
};

/**
 * Dibuja el mapa en ctx dentro del marco (fx, fy, fw, fh px). view = { cx, cy (Mercator), res (m Mercator por px) }.
 * layers = [{ type:'vector', features, styleOf(f)→{color, fill, weight, radius, opacity}, label(f)→texto } | { type:'raster', canvas, bounds:[[s,w],[n,e]], opacity }]
 */
export async function drawMap(ctx, { fx, fy, fw, fh }, view, layers, { basemap = 'satelite', dpr = 1 } = {}) {
  ctx.save(); ctx.beginPath(); ctx.rect(fx, fy, fw, fh); ctx.clip();
  ctx.fillStyle = '#ffffff'; ctx.fillRect(fx, fy, fw, fh);
  const X = (mx) => fx + fw / 2 + (mx - view.cx) / view.res, Y = (my) => fy + fh / 2 - (my - view.cy) / view.res;
  let baseOK = false;
  if (basemap && BASEMAPS[basemap]) {
    const C = 2 * Math.PI * R, z = Math.max(0, Math.min(basemap === 'topo' ? 17 : 19, Math.round(Math.log2(C / 256 / view.res))));
    const tr = C / 256 / 2 ** z, ts = 256 * tr / view.res;
    const x0 = Math.floor((view.cx - fw / 2 * view.res + C / 2) / (256 * tr)), x1 = Math.floor((view.cx + fw / 2 * view.res + C / 2) / (256 * tr));
    const y0 = Math.floor((C / 2 - (view.cy + fh / 2 * view.res)) / (256 * tr)), y1 = Math.floor((C / 2 - (view.cy - fh / 2 * view.res)) / (256 * tr));
    const jobs = [];
    if ((x1 - x0 + 1) * (y1 - y0 + 1) <= 400) for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) jobs.push(tileImg(BASEMAPS[basemap](z, tx, ty)).then((im) => ({ im, tx, ty })));
    for (const { im, tx, ty } of await Promise.all(jobs)) {
      if (!im) continue; baseOK = true;
      ctx.drawImage(im, X(tx * 256 * tr - C / 2), Y(C / 2 - ty * 256 * tr), ts + 0.5, ts + 0.5);
    }
  }
  for (const L of layers) {
    ctx.globalAlpha = L.opacity ?? 1;
    if (L.type === 'raster' && L.canvas) {
      const [[s, w], [n, e]] = L.bounds, x = X(mercX(w)), y = Y(mercY(n));
      ctx.imageSmoothingEnabled = false; ctx.drawImage(L.canvas, x, y, X(mercX(e)) - x, Y(mercY(s)) - y); ctx.imageSmoothingEnabled = true;
    } else if (L.type === 'vector') {
      const P = (c) => [X(mercX(c[0])), Y(mercY(c[1]))];
      for (const f of L.features) {
        const st = L.styleOf(f), g = f.geometry; if (!g) continue;
        ctx.lineWidth = (st.weight ?? 2) * dpr; ctx.strokeStyle = st.color || '#ffcc00'; ctx.fillStyle = st.fillColor || st.color || '#ffcc00';
        const path = (rings, close) => { ctx.beginPath(); rings.forEach((r) => r.forEach((c, i) => { const [a, b] = P(c); i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); })); if (close) ctx.closePath(); };
        const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
        polys.forEach((p) => { path(p, true); ctx.globalAlpha = (L.opacity ?? 1) * (st.fillOpacity ?? 0.35); ctx.fill('evenodd'); ctx.globalAlpha = L.opacity ?? 1; if (st.weight !== 0) ctx.stroke(); });
        const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
        lines.forEach((l) => { path([l], false); ctx.stroke(); });
        const pts = g.type === 'Point' ? [g.coordinates] : g.type === 'MultiPoint' ? g.coordinates : [];
        pts.forEach((c) => { const [a, b] = P(c); ctx.beginPath(); ctx.arc(a, b, (st.radius ?? 5) * dpr, 0, 2 * Math.PI); ctx.globalAlpha = (L.opacity ?? 1) * (st.fillOpacity ?? 0.9); ctx.fill(); ctx.globalAlpha = L.opacity ?? 1; ctx.lineWidth = 1 * dpr; ctx.strokeStyle = st.stroke || '#ffffff'; ctx.stroke(); });
      }
      if (L.label) {
        ctx.globalAlpha = 1; ctx.font = `600 ${11 * dpr}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
        for (const f of L.features) {
          const t = L.label(f); if (t === '' || t === null || t === undefined || !f._lc) continue;
          const [a, b] = P(f._lc); ctx.lineWidth = 3 * dpr; ctx.strokeStyle = '#ffffff'; ctx.strokeText(String(t), a, b); ctx.fillStyle = '#111111'; ctx.fillText(String(t), a, b);
        }
      }
    }
  }
  ctx.globalAlpha = 1; ctx.restore();
  return { baseOK, X, Y };
}

const niceStep = (v) => { const p = 10 ** Math.floor(Math.log10(v)), m = v / p; return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p; };

/**
 * Lámina completa. opts: { paper:'A4', landscape, dpi, title, subtitle, author, scale (1:N o 0 = ajustar), center:[lon,lat], fitBounds:[[s,w],[n,e]],
 * basemap, layers (ver drawMap), legend:[{title, items:[{color, label, kind:'poly'|'line'|'point'}]}], gridCRS, notes }
 */
export async function composeSheet(o) {
  const [pw0, ph0] = PAPERS[o.paper] || PAPERS.A4, [pw, ph] = o.landscape ? [ph0, pw0] : [pw0, ph0];
  const dpi = o.dpi || 150, mm = dpi / 25.4, W = Math.round(pw * mm), H = Math.round(ph * mm), dpr = dpi / 96;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
  const m = 10 * mm, side = o.landscape ? 62 * mm : 0, foot = o.landscape ? 0 : 46 * mm, head = 14 * mm;
  const frame = { fx: m, fy: m + head, fw: W - 2 * m - side - (side ? 4 * mm : 0), fh: H - 2 * m - head - foot - (foot ? 4 * mm : 0) };
  // vista
  let cx, cy, res, scaleN;
  const latC = o.center ? o.center[1] : (o.fitBounds[0][0] + o.fitBounds[1][0]) / 2, kM = 1 / Math.cos(latC * D2R); // m Mercator por m de terreno
  if (o.center) { cx = mercX(o.center[0]); cy = mercY(o.center[1]); }
  else { const [[s, w], [n, e]] = o.fitBounds; cx = (mercX(w) + mercX(e)) / 2; cy = (mercY(s) + mercY(n)) / 2; }
  if (o.scale) { scaleN = o.scale; res = scaleN / 1000 / mm * kM; } // m de terreno por px = N·(1 px en m de papel)
  else {
    const [[s, w], [n, e]] = o.fitBounds; res = Math.max((mercX(e) - mercX(w)) / frame.fw, (mercY(n) - mercY(s)) / frame.fh) * 1.08;
    scaleN = res / kM * mm * 1000; const nice = SCALES.find((x) => x >= scaleN) || Math.ceil(scaleN / 1000) * 1000; scaleN = nice; res = scaleN / 1000 / mm * kM;
  }
  const view = { cx, cy, res };
  const { baseOK } = await drawMap(ctx, frame, view, o.layers, { basemap: o.basemap, dpr });
  // cuadrícula en coordenadas planas
  const gc = o.gridCRS || 9377;
  if (gc && CRS[gc] && !CRS[gc].geographic) {
    const corners = [[frame.fx, frame.fy], [frame.fx + frame.fw, frame.fy + frame.fh]].map(([px, py]) => transform(lonOf(cx + (px - frame.fx - frame.fw / 2) * res), latOf(cy - (py - frame.fy - frame.fh / 2) * res), 4326, gc));
    const [xa, ya] = corners[0], [xb, yb] = corners[1], step = niceStep(Math.abs(xb - xa) / 4);
    const toPx = (X, Y) => { const [lo, la] = transform(X, Y, gc, 4326); return [frame.fx + frame.fw / 2 + (mercX(lo) - cx) / res, frame.fy + frame.fh / 2 - (mercY(la) - cy) / res]; };
    ctx.save(); ctx.beginPath(); ctx.rect(frame.fx, frame.fy, frame.fw, frame.fh); ctx.clip();
    ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 0.8 * dpr; ctx.setLineDash([4 * dpr, 4 * dpr]);
    const xmin = Math.min(xa, xb) - step, xmax = Math.max(xa, xb) + step, ymin = Math.min(ya, yb) - step, ymax = Math.max(ya, yb) + step;
    for (let X = Math.ceil(xmin / step) * step; X <= xmax; X += step) { ctx.beginPath(); for (let k = 0; k <= 10; k++) { const [a, b] = toPx(X, ymin + (ymax - ymin) * k / 10); k ? ctx.lineTo(a, b) : ctx.moveTo(a, b); } ctx.stroke(); }
    for (let Y = Math.ceil(ymin / step) * step; Y <= ymax; Y += step) { ctx.beginPath(); for (let k = 0; k <= 10; k++) { const [a, b] = toPx(xmin + (xmax - xmin) * k / 10, Y); k ? ctx.lineTo(a, b) : ctx.moveTo(a, b); } ctx.stroke(); }
    ctx.restore(); ctx.setLineDash([]);
    ctx.fillStyle = '#222'; ctx.font = `${7 * dpr}px sans-serif`;
    for (let X = Math.ceil(xmin / step) * step; X <= xmax; X += step) { const [a] = toPx(X, (ya + yb) / 2); if (a > frame.fx + 20 * dpr && a < frame.fx + frame.fw - 20 * dpr) { ctx.textAlign = 'center'; ctx.fillText(`E ${Math.round(X).toLocaleString('es-CO')}`, a, frame.fy - 2 * dpr); } }
    ctx.save();
    for (let Y = Math.ceil(ymin / step) * step; Y <= ymax; Y += step) { const [, b] = toPx((xa + xb) / 2, Y); if (b > frame.fy + 20 * dpr && b < frame.fy + frame.fh - 20 * dpr) { ctx.save(); ctx.translate(frame.fx - 2 * dpr, b); ctx.rotate(-Math.PI / 2); ctx.textAlign = 'center'; ctx.fillText(`N ${Math.round(Y).toLocaleString('es-CO')}`, 0, 0); ctx.restore(); } }
    ctx.restore();
  }
  ctx.strokeStyle = '#111'; ctx.lineWidth = 1.5 * dpr; ctx.strokeRect(frame.fx, frame.fy, frame.fw, frame.fh);
  // título
  ctx.fillStyle = '#0f2a1b'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.font = `700 ${16 * dpr}px sans-serif`; ctx.fillText(o.title || 'Mapa', m, m + 7 * mm);
  ctx.font = `${9 * dpr}px sans-serif`; ctx.fillStyle = '#444'; if (o.subtitle) ctx.fillText(o.subtitle, m, m + 11.5 * mm);
  // flecha de norte (dentro del mapa, arriba a la derecha)
  const nx = frame.fx + frame.fw - 12 * mm, ny = frame.fy + 14 * mm, s = 6 * mm;
  ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.beginPath(); ctx.arc(nx, ny, s * 1.25, 0, 2 * Math.PI); ctx.fill();
  ctx.fillStyle = '#111'; ctx.beginPath(); ctx.moveTo(nx, ny - s); ctx.lineTo(nx + s * 0.45, ny + s * 0.7); ctx.lineTo(nx, ny + s * 0.35); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.strokeStyle = '#111'; ctx.lineWidth = 1 * dpr; ctx.beginPath(); ctx.moveTo(nx, ny - s); ctx.lineTo(nx - s * 0.45, ny + s * 0.7); ctx.lineTo(nx, ny + s * 0.35); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#111'; ctx.font = `700 ${10 * dpr}px sans-serif`; ctx.textAlign = 'center'; ctx.fillText('N', nx, ny - s - 1.5 * mm);
  // panel (leyenda, escala, datos)
  const px0 = side ? frame.fx + frame.fw + 4 * mm : m, py0 = side ? frame.fy : frame.fy + frame.fh + 4 * mm, pW = side ? side : W - 2 * m;
  ctx.strokeStyle = '#999'; ctx.lineWidth = 0.8 * dpr; ctx.strokeRect(px0, py0, pW, side ? frame.fh : foot);
  let ty = py0 + 6 * mm; const tx = px0 + 3 * mm;
  // vertical: leyenda en dos columnas a la izquierda (58 %), escala y datos a la derecha
  const legW = side ? pW - 6 * mm : pW * 0.58 - 6 * mm, colW = side ? legW : legW / 2;
  ctx.textAlign = 'left'; ctx.fillStyle = '#111'; ctx.font = `700 ${10 * dpr}px sans-serif`; ctx.fillText('Convenciones', tx, ty); ty += 5 * mm;
  const maxY = side ? py0 + frame.fh - 48 * mm : py0 + foot - 3 * mm;
  let col = 0;
  for (const g of o.legend || []) {
    if (ty > maxY) { if (side || col) break; col = 1; ty = py0 + 11 * mm; }
    const cx0 = tx + col * colW;
    ctx.font = `600 ${8.5 * dpr}px sans-serif`; ctx.fillStyle = '#111'; ctx.fillText(g.title.slice(0, 40), cx0, ty); ty += 4 * mm;
    for (const it of g.items.slice(0, 12)) {
      if (ty > maxY) break;
      ctx.fillStyle = it.color; ctx.strokeStyle = it.kind === 'point' ? '#333' : it.color;
      if (it.kind === 'line') { ctx.lineWidth = 2 * dpr; ctx.beginPath(); ctx.moveTo(cx0, ty - 1.2 * mm); ctx.lineTo(cx0 + 6 * mm, ty - 1.2 * mm); ctx.stroke(); }
      else if (it.kind === 'point') { ctx.beginPath(); ctx.arc(cx0 + 3 * mm, ty - 1.2 * mm, 1.4 * mm, 0, 2 * Math.PI); ctx.fill(); ctx.lineWidth = 0.6 * dpr; ctx.stroke(); }
      else { ctx.globalAlpha = 0.75; ctx.fillRect(cx0, ty - 3 * mm, 6 * mm, 3.4 * mm); ctx.globalAlpha = 1; ctx.lineWidth = 0.6 * dpr; ctx.strokeRect(cx0, ty - 3 * mm, 6 * mm, 3.4 * mm); }
      ctx.fillStyle = '#222'; ctx.font = `${8 * dpr}px sans-serif`; ctx.fillText(String(it.label).slice(0, 34), cx0 + 8 * mm, ty); ty += 4 * mm;
    }
    ty += 1.5 * mm;
  }
  // escala gráfica
  const sbx = side ? tx : px0 + pW * 0.6, sby = side ? py0 + frame.fh - 40 * mm : py0 + 10 * mm, infoW = side ? pW - 6 * mm : pW * 0.4 - 4 * mm;
  const mPerPx = res / kM, maxPx = infoW - 12 * mm; let stepM = niceStep(maxPx * mPerPx / 4); while (stepM / mPerPx * 4 > maxPx) stepM = niceStep(stepM * 0.6); const segPx = stepM / mPerPx;
  ctx.font = `600 ${9 * dpr}px sans-serif`; ctx.fillStyle = '#111'; ctx.textAlign = 'left'; ctx.fillText(`Escala 1:${Math.round(scaleN).toLocaleString('es-CO')} (en ${o.paper || 'A4'})`, sbx, sby - 3 * mm);
  for (let i = 0; i < 4; i++) { ctx.fillStyle = i % 2 ? '#fff' : '#111'; ctx.fillRect(sbx + i * segPx, sby, segPx, 2 * mm); ctx.strokeStyle = '#111'; ctx.lineWidth = 0.6 * dpr; ctx.strokeRect(sbx + i * segPx, sby, segPx, 2 * mm); }
  ctx.fillStyle = '#111'; ctx.font = `${7.5 * dpr}px sans-serif`; ctx.textAlign = 'center';
  for (let i = 0; i <= 4; i++) { const v = stepM * i; ctx.fillText(v >= 1000 ? `${+(v / 1000).toFixed(2)} km` : `${+v.toFixed(1)} m`, sbx + i * segPx, sby + 5.5 * mm); }
  // datos del mapa
  ctx.textAlign = 'left'; ctx.font = `${7.5 * dpr}px sans-serif`; ctx.fillStyle = '#333';
  const info = [`Sistema de coordenadas: ${crsName(gc)}`, `Datum MAGNA-SIRGAS / WGS84 · Proyección de visualización Web Mercator`, `Mapa base: ${baseOK ? { satelite: 'Esri World Imagery', calles: '© OpenStreetMap', topo: '© OpenTopoMap' }[o.basemap] : 'sin mapa base (sin conexión)'}`, `Elaboró: ${o.author || '—'} · Fecha: ${new Date().toLocaleDateString('es-CO')}`, 'Lumetra SIG', ...(o.notes ? [o.notes] : [])];
  let iy = side ? py0 + frame.fh - 27 * mm : sby + 11 * mm;
  const lines = [];
  info.forEach((t) => { let cur = ''; for (const w of String(t).split(' ')) { const nx = cur ? cur + ' ' + w : w; if (ctx.measureText(nx).width > infoW && cur) { lines.push(cur); cur = '  ' + w; } else cur = nx; } lines.push(cur); });
  const lh = Math.min(3.6 * mm, (side ? 26 * mm : foot - 15 * mm) / Math.max(1, lines.length));
  lines.forEach((t) => { ctx.fillText(t, sbx, iy); iy += lh; });
  return { canvas: cv, W, H, pw, ph, scaleN, baseOK };
}

export async function sheetToPDF(sheet, meta) {
  const blob = await new Promise((res) => sheet.canvas.toBlob(res, 'image/jpeg', 0.9));
  return jpegPDF(new Uint8Array(await blob.arrayBuffer()), sheet.W, sheet.H, sheet.pw, sheet.ph, meta);
}
