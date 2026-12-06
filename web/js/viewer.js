// Visor de nubes de puntos (LAS 1.0–1.4 sin comprimir y PLY) con three.js.
export const CLASS_NAMES = { 0: 'Sin clasificar', 1: 'No asignado', 2: 'Suelo', 3: 'Vegetación baja', 4: 'Vegetación media', 5: 'Vegetación alta', 6: 'Edificación', 7: 'Ruido', 9: 'Agua', 17: 'Puente', 18: 'Ruido alto' };
const CLASS_COLORS = { 2: [0.55, 0.42, 0.26], 3: [0.6, 0.85, 0.4], 4: [0.3, 0.7, 0.25], 5: [0.1, 0.45, 0.12], 6: [0.85, 0.3, 0.25], 7: [1, 0, 1], 9: [0.2, 0.45, 0.9] };
const MAX_POINTS = 2_500_000;

export function parseLAS(buf) {
  const dv = new DataView(buf);
  if (String.fromCharCode(...new Uint8Array(buf, 0, 4)) !== 'LASF') throw new Error('No es un archivo LAS.');
  const minor = dv.getUint8(25), offset = dv.getUint32(96, true), rawFmt = dv.getUint8(104), fmt = rawFmt & 0x3f, recLen = dv.getUint16(105, true);
  if (rawFmt & 0x80) throw new Error('El archivo está comprimido (LAZ). Conviértelo a LAS (DJI Terra, CloudCompare o lidR) para verlo aquí.');
  let n = dv.getUint32(107, true);
  if (minor >= 4 && dv.byteLength >= 255) { const n14 = Number(dv.getBigUint64(247, true)); if (n14) n = n14; }
  n = Math.min(n, Math.floor((buf.byteLength - offset) / recLen));
  const sx = dv.getFloat64(131, true), sy = dv.getFloat64(139, true), sz = dv.getFloat64(147, true);
  const ox = dv.getFloat64(155, true), oy = dv.getFloat64(163, true), oz = dv.getFloat64(171, true);
  const rgbOff = { 2: 20, 3: 28, 5: 28, 7: 30, 8: 30, 10: 30 }[fmt];
  const clsOff = fmt >= 6 ? 16 : 15;
  const step = Math.max(1, Math.ceil(n / MAX_POINTS)), m = Math.ceil(n / step);
  const pos = new Float64Array(m * 3), cls = new Uint8Array(m), inten = new Uint16Array(m), rgb = rgbOff ? new Float32Array(m * 3) : null;
  let k = 0, rgbMax = 0;
  for (let i = 0; i < n; i += step, k++) {
    const o = offset + i * recLen;
    pos[k * 3] = dv.getInt32(o, true) * sx + ox; pos[k * 3 + 1] = dv.getInt32(o + 4, true) * sy + oy; pos[k * 3 + 2] = dv.getInt32(o + 8, true) * sz + oz;
    inten[k] = dv.getUint16(o + 12, true);
    cls[k] = fmt >= 6 ? dv.getUint8(o + clsOff) : dv.getUint8(o + clsOff) & 0x1f;
    if (rgb) { for (let c = 0; c < 3; c++) { const v = dv.getUint16(o + rgbOff + c * 2, true); rgb[k * 3 + c] = v; if (v > rgbMax) rgbMax = v; } }
  }
  if (rgb) { const div = rgbMax > 255 ? 65535 : 255; for (let i = 0; i < rgb.length; i++) rgb[i] /= div; }
  return { count: k, total: n, pos, cls, inten, rgb, version: `1.${minor}`, format: fmt };
}

export function parsePLY(buf) {
  const head = new TextDecoder().decode(new Uint8Array(buf, 0, Math.min(buf.byteLength, 4096)));
  const end = head.indexOf('end_header'); if (!head.startsWith('ply') || end < 0) throw new Error('No es un archivo PLY.');
  const lines = head.slice(0, end).split(/\r?\n/);
  const format = lines.find((l) => l.startsWith('format')).split(' ')[1];
  let n = 0, props = [], inVertex = false;
  for (const l of lines) {
    const p = l.trim().split(/\s+/);
    if (p[0] === 'element') { inVertex = p[1] === 'vertex'; if (inVertex) n = +p[2]; }
    else if (p[0] === 'property' && inVertex && p[1] !== 'list') props.push({ type: p[1], name: p[2] });
  }
  const sizes = { char: 1, uchar: 1, int8: 1, uint8: 1, short: 2, ushort: 2, int16: 2, uint16: 2, int: 4, uint: 4, int32: 4, uint32: 4, float: 4, float32: 4, double: 8, float64: 8 };
  const idx = (nm) => props.findIndex((p) => p.name === nm);
  const ix = idx('x'), iy = idx('y'), iz = idx('z'), ir = idx('red'), ig = idx('green'), ib = idx('blue');
  const pos = new Float64Array(n * 3), rgb = ir >= 0 ? new Float32Array(n * 3) : null;
  const dataStart = new TextEncoder().encode(head.slice(0, end + 'end_header'.length)).length + 1 + (head[end + 10] === '\r' ? 1 : 0);
  if (format === 'ascii') {
    const rows = new TextDecoder().decode(new Uint8Array(buf, dataStart)).split(/\r?\n/);
    for (let i = 0; i < n; i++) { const v = rows[i].trim().split(/\s+/).map(Number); pos[i * 3] = v[ix]; pos[i * 3 + 1] = v[iy]; pos[i * 3 + 2] = v[iz]; if (rgb) { rgb[i * 3] = v[ir] / 255; rgb[i * 3 + 1] = v[ig] / 255; rgb[i * 3 + 2] = v[ib] / 255; } }
  } else {
    const le = format === 'binary_little_endian', dv = new DataView(buf, dataStart);
    const offs = []; let stride = 0; props.forEach((p) => { offs.push(stride); stride += sizes[p.type]; });
    // solo lee el tipo pedido (antes evaluaba las cuatro lecturas y la de 8 bytes se salía del archivo en el último punto)
    const rd = (o, t) => {
      switch (sizes[t]) {
        case 1: return t.startsWith('u') ? dv.getUint8(o) : dv.getInt8(o);
        case 2: return t.startsWith('u') ? dv.getUint16(o, le) : dv.getInt16(o, le);
        case 4: return t.startsWith('float') ? dv.getFloat32(o, le) : t.startsWith('u') ? dv.getUint32(o, le) : dv.getInt32(o, le);
        default: return dv.getFloat64(o, le);
      }
    };
    for (let i = 0; i < n; i++) {
      const o = i * stride;
      pos[i * 3] = rd(o + offs[ix], props[ix].type); pos[i * 3 + 1] = rd(o + offs[iy], props[iy].type); pos[i * 3 + 2] = rd(o + offs[iz], props[iz].type);
      if (rgb) { rgb[i * 3] = rd(o + offs[ir], props[ir].type) / 255; rgb[i * 3 + 1] = rd(o + offs[ig], props[ig].type) / 255; rgb[i * 3 + 2] = rd(o + offs[ib], props[ib].type) / 255; }
    }
  }
  return { count: n, total: n, pos, cls: null, inten: null, rgb, version: 'PLY ' + format, format: null };
}

export function cloudStats(c) {
  let zmin = Infinity, zmax = -Infinity, xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
  for (let i = 0; i < c.count; i++) { const x = c.pos[i * 3], y = c.pos[i * 3 + 1], z = c.pos[i * 3 + 2]; if (z < zmin) zmin = z; if (z > zmax) zmax = z; if (x < xmin) xmin = x; if (x > xmax) xmax = x; if (y < ymin) ymin = y; if (y > ymax) ymax = y; }
  const classes = {}; if (c.cls) for (let i = 0; i < c.count; i++) classes[c.cls[i]] = (classes[c.cls[i]] || 0) + 1;
  const area = (xmax - xmin) * (ymax - ymin);
  return { zmin, zmax, xmin, xmax, ymin, ymax, classes, area, density: area > 0 ? c.total / area : 0 };
}

const ramp = (t) => { // verde-amarillo-rojo (viridis aproximado)
  const s = [[0.27, 0.0, 0.33], [0.23, 0.32, 0.55], [0.13, 0.57, 0.55], [0.37, 0.79, 0.38], [0.99, 0.91, 0.14]];
  t = Math.max(0, Math.min(1, t)) * (s.length - 1); const i = Math.floor(t), f = t - i, a = s[i], b = s[Math.min(i + 1, s.length - 1)];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
};

export async function mountViewer(el, cloud, onPick) {
  const THREE = await import('three');
  const { OrbitControls } = await import('../lib/three/OrbitControls.js');
  const st = cloudStats(cloud);
  const cx = (st.xmin + st.xmax) / 2, cy = (st.ymin + st.ymax) / 2;
  const geo = new THREE.BufferGeometry(), p = new Float32Array(cloud.count * 3);
  for (let i = 0; i < cloud.count; i++) { p[i * 3] = cloud.pos[i * 3] - cx; p[i * 3 + 1] = cloud.pos[i * 3 + 2] - st.zmin; p[i * 3 + 2] = -(cloud.pos[i * 3 + 1] - cy); }
  geo.setAttribute('position', new THREE.BufferAttribute(p, 3));
  const col = new Float32Array(cloud.count * 3); geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mat = new THREE.PointsMaterial({ size: 2, vertexColors: true, sizeAttenuation: false });
  const pts = new THREE.Points(geo, mat);
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x0d1a12); scene.add(pts);
  const span = Math.max(st.xmax - st.xmin, st.ymax - st.ymin, st.zmax - st.zmin, 1);
  const cam = new THREE.PerspectiveCamera(55, el.clientWidth / el.clientHeight, span / 1000, span * 20);
  cam.position.set(span * 0.7, span * 0.6, span * 0.9);
  const ren = new THREE.WebGLRenderer({ antialias: true }); ren.setPixelRatio(Math.min(devicePixelRatio, 2)); ren.setSize(el.clientWidth, el.clientHeight);
  el.innerHTML = ''; el.appendChild(ren.domElement);
  const ctl = new OrbitControls(cam, ren.domElement); ctl.target.set(0, (st.zmax - st.zmin) / 3, 0); ctl.update();
  const marks = new THREE.Group(); scene.add(marks);

  function color(mode) {
    const zr = st.zmax - st.zmin || 1; let imax = 1; if (cloud.inten) for (let i = 0; i < cloud.count; i++) if (cloud.inten[i] > imax) imax = cloud.inten[i];
    for (let i = 0; i < cloud.count; i++) {
      let c;
      if (mode === 'rgb' && cloud.rgb) c = [cloud.rgb[i * 3], cloud.rgb[i * 3 + 1], cloud.rgb[i * 3 + 2]];
      else if (mode === 'clase' && cloud.cls) c = CLASS_COLORS[cloud.cls[i]] || [0.7, 0.7, 0.7];
      else if (mode === 'intensidad' && cloud.inten) { const v = Math.sqrt(cloud.inten[i] / imax); c = [v, v, v]; }
      else c = ramp((cloud.pos[i * 3 + 2] - st.zmin) / zr);
      col[i * 3] = c[0]; col[i * 3 + 1] = c[1]; col[i * 3 + 2] = c[2];
    }
    geo.attributes.color.needsUpdate = true;
  }
  const mode0 = cloud.rgb ? 'rgb' : cloud.cls && Object.keys(st.classes).length > 1 ? 'clase' : 'altura';
  color(mode0);

  const ray = new THREE.Raycaster(); ray.params.Points.threshold = span / 400;
  let down = null;
  ren.domElement.addEventListener('pointerdown', (e) => (down = [e.clientX, e.clientY]));
  ren.domElement.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5 || !onPick) return;
    const r = ren.domElement.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), cam);
    const hit = ray.intersectObject(pts)[0]; if (!hit) return;
    const i = hit.index, real = { x: cloud.pos[i * 3], y: cloud.pos[i * 3 + 1], z: cloud.pos[i * 3 + 2] };
    const m = new THREE.Mesh(new THREE.SphereGeometry(span / 250), new THREE.MeshBasicMaterial({ color: 0xff3b30 }));
    m.position.copy(hit.point); marks.add(m); if (marks.children.length > 2) marks.remove(marks.children[0]);
    onPick(real);
  });
  let alive = true;
  const loop = () => { if (!alive) return; ren.render(scene, cam); requestAnimationFrame(loop); }; loop();
  const ro = new ResizeObserver(() => { cam.aspect = el.clientWidth / el.clientHeight; cam.updateProjectionMatrix(); ren.setSize(el.clientWidth, el.clientHeight); }); ro.observe(el);
  return {
    stats: st, mode: mode0, color, setSize(s) { mat.size = s; },
    top() { cam.position.set(0, span * 1.4, 0.001); ctl.update(); },
    clearMarks() { marks.clear(); },
    destroy() { alive = false; ro.disconnect(); ren.dispose(); geo.dispose(); },
  };
}
