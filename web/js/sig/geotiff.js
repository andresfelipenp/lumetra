// Lector y escritor de GeoTIFF sin librerías (funciona sin señal).
// Lee: TIFF clásico y BigTIFF, tiras o teselas (COG), sin compresión, LZW, Deflate y PackBits,
// predictores 2 (horizontal) y 3 (punto flotante), uint8/16/32, int8/16/32, float32/64, varias bandas.
// Escribe: float32 (una o varias bandas) con Deflate, georreferencia (EPSG) y NoData.
// Ráster interno: { w, h, bands: [Float32Array], ox, oy, px, py, crs, names } — NoData = NaN; (ox, oy) esquina sup. izq.

import { CRS } from './proj.js';

export const T = { W: 256, H: 257, BPS: 258, COMP: 259, PHOTO: 262, SOFF: 273, SPP: 277, RPS: 278, SBC: 279, PLANAR: 284, PRED: 317, TW: 322, TH: 323, TOFF: 324, TBC: 325, SFMT: 339, SCALE: 33550, TIE: 33922, MTX: 34264, GKD: 34735, GDP: 34736, GAP: 34737, NODATA: 42113 };
const SIZES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 16: 8, 17: 8, 18: 8 };

export function readIFDs(dv) {
  const le = dv.getUint16(0) === 0x4949, magic = dv.getUint16(2, le), big = magic === 43;
  if (magic !== 42 && !big) throw new Error('No es un TIFF válido');
  const u16 = (o) => dv.getUint16(o, le), u32 = (o) => dv.getUint32(o, le), u64 = (o) => Number(dv.getBigUint64(o, le));
  const off = big ? u64 : u32;
  let ifd = big ? u64(8) : u32(4); const ifds = [];
  while (ifd && ifds.length < 64) {
    const n = big ? u64(ifd) : u16(ifd), tags = {}, es = big ? 20 : 12, base = ifd + (big ? 8 : 2);
    for (let i = 0; i < n; i++) {
      const e = base + i * es, tag = u16(e), type = u16(e + 2), cnt = big ? u64(e + 4) : u32(e + 4), sz = (SIZES[type] || 1) * cnt;
      const vo = sz <= (big ? 8 : 4) ? e + (big ? 12 : 8) : off(e + (big ? 12 : 8));
      const vals = [];
      if (type === 2) { tags[tag] = new TextDecoder().decode(new Uint8Array(dv.buffer, dv.byteOffset + vo, cnt)).replace(/\0+$/, ''); continue; }
      for (let k = 0; k < cnt; k++) {
        const o = vo + k * (SIZES[type] || 1);
        vals.push(type === 3 ? u16(o) : type === 4 || type === 13 ? u32(o) : type === 16 || type === 18 ? u64(o) : type === 12 ? dv.getFloat64(o, le) : type === 11 ? dv.getFloat32(o, le) : type === 8 ? dv.getInt16(o, le) : type === 9 ? dv.getInt32(o, le) : type === 6 ? dv.getInt8(o) : type === 5 ? u32(o) / u32(o + 4) : type === 10 ? dv.getInt32(o, le) / dv.getInt32(o + 4, le) : dv.getUint8(o));
      }
      tags[tag] = vals;
    }
    ifds.push(tags);
    ifd = off(base + n * es);
  }
  return { ifds, le };
}

export async function inflate(bytes, fmt = 'deflate') {
  const ds = new DecompressionStream(fmt), w = ds.writable.getWriter();
  w.write(bytes); w.close();
  return new Uint8Array(await new Response(ds.readable).arrayBuffer());
}
export function lzw(src, expected) {
  const out = new Uint8Array(expected); let op = 0, bit = 0, width = 9;
  let dict = [], prev = null;
  const reset = () => { dict = []; for (let i = 0; i < 256; i++) dict[i] = [i]; dict[256] = dict[257] = null; width = 9; prev = null; };
  const read = () => { let v = 0; for (let i = 0; i < width; i++) { const b = bit >> 3; if (b >= src.length) return 257; v = (v << 1) | ((src[b] >> (7 - (bit & 7))) & 1); bit++; } return v; };
  reset();
  for (;;) {
    const c = read();
    if (c === 257) break;
    if (c === 256) { reset(); continue; }
    let entry;
    if (c < dict.length && dict[c]) entry = dict[c];
    else if (prev) entry = prev.concat(prev[0]);
    else break;
    for (let i = 0; i < entry.length && op < expected; i++) out[op++] = entry[i];
    if (prev) dict.push(prev.concat(entry[0]));
    prev = entry;
    if (dict.length + 1 >= (1 << width) && width < 12) width++;
    if (op >= expected) break;
  }
  return out;
}
function packbits(src, expected) {
  const out = new Uint8Array(expected); let i = 0, o = 0;
  while (i < src.length && o < expected) {
    const n = (src[i++] << 24) >> 24;
    if (n >= 0) { for (let k = 0; k <= n; k++) out[o++] = src[i++]; } else if (n !== -128) { const b = src[i++]; for (let k = 0; k < 1 - n; k++) out[o++] = b; }
  }
  return out;
}

function makeReader(bytes, bps, fmt, le) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (fmt === 3) return bps === 64 ? (i) => dv.getFloat64(i * 8, le) : (i) => dv.getFloat32(i * 4, le);
  if (fmt === 2) return bps === 8 ? (i) => dv.getInt8(i) : bps === 16 ? (i) => dv.getInt16(i * 2, le) : (i) => dv.getInt32(i * 4, le);
  return bps === 8 ? (i) => bytes[i] : bps === 16 ? (i) => dv.getUint16(i * 2, le) : (i) => dv.getUint32(i * 4, le);
}

export function unpredict(bytes, pred, w, rows, spp, bpsB, le) {
  if (pred === 2) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let r = 0; r < rows; r++) for (let c = spp; c < w * spp; c++) {
      const i = r * w * spp + c, j = i - spp;
      if (bpsB === 1) bytes[i] = (bytes[i] + bytes[j]) & 255;
      else if (bpsB === 2) dv.setUint16(i * 2, (dv.getUint16(i * 2, le) + dv.getUint16(j * 2, le)) & 0xffff, le);
      else dv.setUint32(i * 4, (dv.getUint32(i * 4, le) + dv.getUint32(j * 4, le)) >>> 0, le);
    }
  } else if (pred === 3) {
    // predictor de punto flotante: diferencias de bytes y luego bytes reordenados por significancia (big-endian)
    const rowB = w * spp * bpsB, tmp = new Uint8Array(rowB);
    for (let r = 0; r < rows; r++) {
      const o = r * rowB;
      for (let i = spp; i < rowB; i++) bytes[o + i] = (bytes[o + i] + bytes[o + i - spp]) & 255;
      tmp.set(bytes.subarray(o, o + rowB));
      const n = w * spp;
      for (let k = 0; k < n; k++) for (let b = 0; b < bpsB; b++) bytes[o + k * bpsB + (le ? bpsB - 1 - b : b)] = tmp[b * n + k];
    }
  }
}

export function geoInfo(t, w, h) {
  let ox = 0, oy = 0, px = 1, py = 1;
  if (t[T.MTX]) { const m = t[T.MTX]; px = m[0]; py = -m[5]; ox = m[3]; oy = m[7]; }
  else if (t[T.SCALE] && t[T.TIE]) { const s = t[T.SCALE], tp = t[T.TIE]; px = s[0]; py = s[1]; ox = tp[3] - tp[0] * px; oy = tp[4] + tp[1] * py; }
  const keys = {}; const g = t[T.GKD];
  if (g) for (let i = 4; i + 3 < g.length; i += 4) {
    const [id, loc, cnt, val] = [g[i], g[i + 1], g[i + 2], g[i + 3]];
    keys[id] = loc === 0 ? val : loc === T.GDP ? t[T.GDP]?.[val] : loc === T.GAP ? String(t[T.GAP] || '').substr(val, cnt).replace(/\|$/, '') : val;
  }
  if (keys[1025] === 2) { ox -= px / 2; oy += py / 2; } // PixelIsPoint → esquina, como GDAL
  let crs = keys[3072] && keys[3072] !== 32767 ? keys[3072] : keys[2048] && keys[2048] !== 32767 ? keys[2048] : null;
  if (crs === 4269 || crs === 4019) crs = 4326;
  const citation = keys[3073] || keys[1026] || '';
  return { ox, oy, px, py, crs, citation, georef: !!(t[T.MTX] || t[T.TIE]), w, h };
}

/** Lee solo la cabecera: tamaño, bandas, georreferencia. */
export function tiffInfo(buf) {
  const dv = new DataView(buf instanceof ArrayBuffer ? buf : buf.buffer);
  const { ifds } = readIFDs(dv), t = ifds[0];
  return { ...geoInfo(t, t[T.W][0], t[T.H][0]), spp: t[T.SPP]?.[0] || 1, bps: t[T.BPS]?.[0] || 1, comp: t[T.COMP]?.[0] || 1, tiled: !!t[T.TW], pages: ifds.length };
}

/**
 * Lee un GeoTIFF. opts.window = [c0, r0, c1, r1] en píxeles (fin exclusivo) para leer solo un recorte,
 * opts.step = submuestreo entero (1 = completo). Devuelve el ráster interno.
 */
export async function readGeoTIFF(buf, opts = {}) {
  const ab = buf instanceof ArrayBuffer ? buf : buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const dv = new DataView(ab), { ifds, le } = readIFDs(dv), t = ifds[0];
  const W = t[T.W][0], H = t[T.H][0], spp = t[T.SPP]?.[0] || 1, bps = t[T.BPS]?.[0] || 1, comp = t[T.COMP]?.[0] || 1;
  const fmt = t[T.SFMT]?.[0] || 1, pred = t[T.PRED]?.[0] || 1, planar = t[T.PLANAR]?.[0] || 1, bpsB = bps / 8;
  if (![8, 16, 32, 64].includes(bps)) throw new Error(`Profundidad de ${bps} bits no soportada`);
  if (![1, 5, 8, 32946, 32773].includes(comp)) throw new Error(comp === 7 ? 'GeoTIFF con compresión JPEG: expórtalo con Deflate o LZW' : `Compresión ${comp} no soportada (usa Deflate o LZW)`);
  const gi = geoInfo(t, W, H);
  const step = Math.max(1, opts.step | 0 || 1);
  const [c0, r0, c1, r1] = opts.window ? [Math.max(0, opts.window[0] | 0), Math.max(0, opts.window[1] | 0), Math.min(W, Math.ceil(opts.window[2])), Math.min(H, Math.ceil(opts.window[3]))] : [0, 0, W, H];
  const ow = Math.max(1, Math.ceil((c1 - c0) / step)), oh = Math.max(1, Math.ceil((r1 - r0) / step));
  const nb = Math.min(spp, opts.maxBands || 8);
  const bands = Array.from({ length: nb }, () => new Float32Array(ow * oh).fill(NaN));
  const tiled = !!t[T.TW], bw = tiled ? t[T.TW][0] : W, bh = tiled ? t[T.TH][0] : (t[T.RPS]?.[0] || H);
  const offs = tiled ? t[T.TOFF] : t[T.SOFF], cnts = tiled ? t[T.TBC] : t[T.SBC];
  const across = Math.ceil(W / bw), down = Math.ceil(H / bh), perPlane = across * down;
  const nodata = t[T.NODATA] !== undefined ? parseFloat(t[T.NODATA]) : null;
  const planes = planar === 2 ? spp : 1, sppIn = planar === 2 ? 1 : spp;
  for (let pl = 0; pl < Math.min(planes, nb); pl++) {
    for (let by = Math.floor(r0 / bh); by <= Math.floor((r1 - 1) / bh); by++) for (let bx = Math.floor(c0 / bw); bx <= Math.floor((c1 - 1) / bw); bx++) {
      const idx = pl * perPlane + by * across + bx; if (!cnts[idx]) continue;
      let raw = new Uint8Array(ab, offs[idx], cnts[idx]);
      const rows = tiled ? bh : Math.min(bh, H - by * bh), expected = bw * rows * sppIn * bpsB;
      if (comp === 5) raw = lzw(raw, expected);
      else if (comp === 8 || comp === 32946) raw = await inflate(raw);
      else if (comp === 32773) raw = packbits(raw, expected);
      else raw = raw.slice();
      if (pred > 1) unpredict(raw, pred, bw, rows, sppIn, bpsB, le);
      const rd = makeReader(raw, bps, fmt, le);
      const yA = Math.max(r0, by * bh), yB = Math.min(r1, by * bh + rows), xA = Math.max(c0, bx * bw), xB = Math.min(c1, bx * bw + bw);
      for (let y = yA; y < yB; y++) {
        if ((y - r0) % step) continue;
        const oy = (y - r0) / step;
        for (let x = xA; x < xB; x++) {
          if ((x - c0) % step) continue;
          const ox = (x - c0) / step, base = ((y - by * bh) * bw + (x - bx * bw)) * sppIn;
          for (let s = 0; s < sppIn; s++) {
            const b = planar === 2 ? pl : s; if (b >= nb) continue;
            const v = rd(base + s);
            bands[b][oy * ow + ox] = nodata !== null && v === nodata ? NaN : v;
          }
        }
      }
    }
  }
  return { w: ow, h: oh, bands, ox: gi.ox + c0 * gi.px, oy: gi.oy - r0 * gi.py, px: gi.px * step, py: gi.py * step, crs: gi.crs, georef: gi.georef, citation: gi.citation, names: bands.map((_, i) => `Banda ${i + 1}`) };
}

// ---------- escritura ----------
async function deflate(bytes) {
  if (typeof CompressionStream === 'undefined') return null;
  const cs = new CompressionStream('deflate'), w = cs.writable.getWriter(); w.write(bytes); w.close();
  return new Uint8Array(await new Response(cs.readable).arrayBuffer());
}

/** Ráster interno → GeoTIFF float32 (Blob). NaN se escribe como NoData −9999. */
export async function writeGeoTIFF(r, { nodata = -9999, compress = true } = {}) {
  const nb = r.bands.length, rps = Math.max(1, Math.min(r.h, Math.floor(65536 / (r.w * 4 * nb)) || 1)), nStrips = Math.ceil(r.h / rps);
  const strips = [];
  for (let s = 0; s < nStrips; s++) {
    const y0 = s * rps, y1 = Math.min(r.h, y0 + rps), raw = new Float32Array((y1 - y0) * r.w * nb);
    for (let y = y0; y < y1; y++) for (let x = 0; x < r.w; x++) for (let b = 0; b < nb; b++) { const v = r.bands[b][y * r.w + x]; raw[((y - y0) * r.w + x) * nb + b] = Number.isFinite(v) ? v : nodata; }
    let bytes = new Uint8Array(raw.buffer);
    if (compress) { const z = await deflate(bytes); if (z) bytes = z; else compress = false; }
    strips.push(bytes);
  }
  const crs = r.crs || 4326, geog = !!CRS[crs]?.geographic || crs === 4326;
  const gk = [1, 1, 0, 3, 1024, 0, 1, geog ? 2 : 1, 1025, 0, 1, 1, geog ? 2048 : 3072, 0, 1, crs];
  const ascii = String(nodata);
  // entradas: [tag, tipo, valores]
  const E = [[256, 4, [r.w]], [257, 4, [r.h]], [258, 3, Array(nb).fill(32)], [259, 3, [compress ? 8 : 1]], [262, 3, [1]], [273, 4, strips.map(() => 0)], [277, 3, [nb]], [278, 4, [rps]], [279, 4, strips.map((s) => s.length)], [284, 3, [1]], [339, 3, Array(nb).fill(3)],
    [33550, 12, [r.px, r.py, 0]], [33922, 12, [0, 0, 0, r.ox, r.oy, 0]], [34735, 3, gk], [42113, 2, ascii]];
  if (nb > 1) E.push([338, 3, Array(nb - 1).fill(0)]);
  E.sort((a, b) => a[0] - b[0]);
  const tsz = { 2: 1, 3: 2, 4: 4, 12: 8 };
  const cnt = (e) => (e[1] === 2 ? e[2].length + 1 : e[2].length);
  const ifdSize = 2 + E.length * 12 + 4;
  let extra = 0; const extraOff = [];
  E.forEach((e, i) => { const n = cnt(e) * tsz[e[1]]; if (n > 4) { extraOff[i] = extra; extra += n + (n & 1); } });
  const dataStart = 8 + ifdSize + extra, total = dataStart + strips.reduce((a, s) => a + s.length, 0);
  const out = new Uint8Array(total), dv = new DataView(out.buffer);
  out[0] = out[1] = 0x49; dv.setUint16(2, 42, true); dv.setUint32(4, 8, true);
  let so = dataStart; const stripOffs = strips.map((s) => { const o = so; out.set(s, o); so += s.length; return o; });
  E.find((e) => e[0] === 273)[2] = stripOffs;
  dv.setUint16(8, E.length, true);
  E.forEach((e, i) => {
    const o = 10 + i * 12, n = cnt(e), sz = n * tsz[e[1]];
    dv.setUint16(o, e[0], true); dv.setUint16(o + 2, e[1], true); dv.setUint32(o + 4, n, true);
    const vo = sz > 4 ? 8 + ifdSize + extraOff[i] : o + 8;
    if (sz > 4) dv.setUint32(o + 8, vo, true);
    if (e[1] === 2) out.set(new TextEncoder().encode(e[2] + '\0'), vo);
    else e[2].forEach((v, k) => { const p = vo + k * tsz[e[1]]; if (e[1] === 3) dv.setUint16(p, v, true); else if (e[1] === 4) dv.setUint32(p, v, true); else dv.setFloat64(p, v, true); });
  });
  dv.setUint32(10 + E.length * 12, 0, true);
  return new Blob([out], { type: 'image/tiff' });
}

/** API para otros módulos (p. ej. dron): ArrayBuffer/Blob → ráster interno listo para el SIG. */
export async function importGeoTIFF(src, opts) {
  const buf = src instanceof Blob ? await src.arrayBuffer() : src;
  return readGeoTIFF(buf, opts);
}
