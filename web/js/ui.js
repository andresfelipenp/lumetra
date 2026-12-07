// Componentes de interfaz: formularios generados por esquema, tarjetas y diálogos.
import { esc, num, isoDay, list, inApp, $, $$ } from './core.js';
import { allowed } from './plans.js';

/** Campo de formulario. f = {k, l, t, o, u, step, h, ro} */
export function field(f, rec) {
  const v = rec[f.k];
  const unit = f.u ? `<span class="unit">${esc(f.u)}</span>` : '';
  const help = f.h ? `<small>${esc(f.h)}</small>` : '';
  const ro = f.ro ? 'readonly' : '';
  let input;
  switch (f.t) {
    case 'num': case 'int':
      input = `<input type="number" inputmode="decimal" step="${f.step || (f.t === 'int' ? 1 : 'any')}" name="${f.k}" value="${v === 0 && !f.zero ? '' : esc(v)}" placeholder="0" ${ro}>`; break;
    case 'date': input = `<input type="date" name="${f.k}" value="${isoDay(v)}">`; break;
    case 'bool': return `<label class="row check"><input type="checkbox" name="${f.k}" ${v ? 'checked' : ''}> <span>${esc(f.l)}</span>${help}</label>`;
    case 'area': input = `<textarea name="${f.k}" rows="3">${esc(v)}</textarea>`; break;
    case 'sel': {
      const opts = typeof f.o === 'function' ? f.o(rec) : f.o;
      const has = opts.some((o) => (Array.isArray(o) ? o[0] : o) === v);
      input = `<select name="${f.k}">${!has && v ? `<option selected>${esc(v)}</option>` : ''}${opts.map((o) => { const [val, lab] = Array.isArray(o) ? o : [o, o]; return `<option value="${esc(val)}" ${val === v ? 'selected' : ''}>${esc(lab)}</option>`; }).join('')}</select>`; break;
    }
    case 'lot': {
      const lots = list('lot', rec.projectID).sort((a, b) => a.name.localeCompare(b.name));
      input = `<select name="${f.k}"><option value="">— Sin lote —</option>${lots.map((l) => `<option value="${l.id}" ${l.id === v ? 'selected' : ''}>${esc(l.name || l.code || 'Lote')}</option>`).join('')}</select>`; break;
    }
    default: input = `<input type="text" name="${f.k}" value="${esc(v)}" ${f.list ? `list="dl_${f.k}"` : ''} ${ro}>${f.list ? `<datalist id="dl_${f.k}">${f.list.map((o) => `<option value="${esc(o)}">`).join('')}</datalist>` : ''}`;
  }
  return `<label class="fld"><span>${esc(f.l)}</span><div class="inp">${input}${unit}</div>${help}</label>`;
}

export function form(fields, rec) { return fields.map((f) => (f.sec ? `<h3 class="sec">${esc(f.sec)}</h3>` : field(f, rec))).join(''); }

/** Lee los valores del formulario a rec según el esquema. */
export function read(root, fields, rec) {
  for (const f of fields) {
    if (!f.k || f.ro) continue;
    const el = root.querySelector(`[name="${f.k}"]`); if (!el) continue;
    if (f.t === 'num') rec[f.k] = num(el.value);
    else if (f.t === 'int') rec[f.k] = Math.round(num(el.value));
    else if (f.t === 'bool') rec[f.k] = el.checked;
    else if (f.t === 'date') rec[f.k] = el.value ? new Date(el.value + 'T12:00:00').toISOString() : rec[f.k];
    else if (f.int) rec[f.k] = Math.round(num(el.value));
    else rec[f.k] = el.value.trim();
  }
  return rec;
}

export function modal(html, { onOpen, wide } = {}) {
  const m = document.createElement('div');
  m.className = 'modal';
  m.innerHTML = `<div class="sheet ${wide ? 'wide' : ''}"><button class="x" aria-label="Cerrar">✕</button>${html}</div>`;
  document.body.appendChild(m);
  const close = () => { m.remove(); };
  m.addEventListener('click', (e) => { if (e.target === m || e.target.classList.contains('x')) close(); });
  onOpen?.(m.querySelector('.sheet'), close);
  return close;
}
export function confirmBox(msg, okLabel = 'Eliminar') {
  return new Promise((res) => {
    modal(`<p class="lead">${esc(msg)}</p><div class="btns"><button class="btn" data-a="no">Cancelar</button><button class="btn danger" data-a="ok">${esc(okLabel)}</button></div>`, {
      onOpen(s, close) { s.addEventListener('click', (e) => { const a = e.target.dataset.a; if (a) { close(); res(a === 'ok'); } }); },
    });
  });
}

export const kpi = (label, value, sub = '') => `<div class="kpi"><b>${value}</b><span>${esc(label)}</span>${sub ? `<small>${sub}</small>` : ''}</div>`;
export const card = (href, icon, title, sub = '', badge = '') => `<a class="card${allowed(href) ? '' : ' locked'}" href="${href}"><span class="ic">${icon}</span><span class="tx"><b>${esc(title)}</b>${sub ? `<small>${sub}</small>` : ''}</span>${badge && !(badge === 'App' && inApp()) ? `<span class="badge${badge === 'App' ? ' app' : ''}">${badge === 'App' ? '📱 App' : badge}</span>` : ''}${allowed(href) ? '' : '<span class="badge lock">🔒</span>'}<span class="chev">›</span></a>`;
export const empty = (msg) => `<div class="empty">${msg}</div>`;

/** Gráfico de líneas SVG simple (series: [{name, color, pts:[[x,y]]}]). */
export function lineChart(series, { h = 180, yLabel = '', xFmt = (x) => x, yMin, yMax } = {}) {
  const all = series.flatMap((s) => s.pts); if (!all.length) return '';
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = yMin ?? Math.min(...ys), y1 = yMax ?? Math.max(...ys);
  const W = 600, H = h, L = 44, B = 24, T = 10, R = 10;
  const X = (x) => L + (x1 === x0 ? 0.5 : (x - x0) / (x1 - x0)) * (W - L - R), Y = (y) => T + (1 - (y1 === y0 ? 0.5 : (y - y0) / (y1 - y0))) * (H - T - B);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => y0 + f * (y1 - y0));
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
${ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${Y(t)}" y2="${Y(t)}" class="grid"/><text x="${L - 4}" y="${Y(t) + 4}" text-anchor="end">${t.toFixed(Math.abs(y1 - y0) < 3 ? 2 : 0)}</text>`).join('')}
<text x="${L}" y="${H - 6}">${esc(xFmt(x0))}</text><text x="${W - R}" y="${H - 6}" text-anchor="end">${esc(xFmt(x1))}</text>
${series.map((s) => `<polyline fill="none" stroke="${s.color}" stroke-width="2" points="${s.pts.map((p) => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join(' ')}"/>${s.dots ? s.pts.map((p) => `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="3" fill="${s.color}"/>`).join('') : ''}`).join('')}
${yLabel ? `<text x="4" y="12">${esc(yLabel)}</text>` : ''}</svg>`;
}
/** Barras SVG simples: items [[label, value, color?]] */
export function barChart(items, { h = 170, fmtV = (v) => v.toFixed(1) } = {}) {
  if (!items.length) return '';
  const W = 600, H = h, B = 34, T = 16, max = Math.max(...items.map((i) => Math.abs(i[1])), 1e-9), bw = (W - 20) / items.length;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${items.map(([l, v, c], i) => {
    const bh = Math.abs(v) / max * (H - T - B), x = 10 + i * bw;
    return `<rect x="${x + bw * 0.15}" y="${H - B - bh}" width="${bw * 0.7}" height="${bh}" rx="3" fill="${c || 'var(--acc)'}"/><text x="${x + bw / 2}" y="${H - B - bh - 3}" text-anchor="middle">${fmtV(v)}</text><text x="${x + bw / 2}" y="${H - 18}" text-anchor="middle">${esc(String(l).slice(0, 10))}</text>`;
  }).join('')}</svg>`;
}

export function scatter(pts, line, { h = 220, xl = '', yl = '' } = {}) {
  if (!pts.length) return '';
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = 0, x1 = Math.max(...xs) * 1.05, y0 = 0, y1 = Math.max(...ys) * 1.1;
  const W = 600, H = h, L = 44, B = 30, T = 10, R = 10;
  const X = (x) => L + (x - x0) / (x1 - x0 || 1) * (W - L - R), Y = (y) => T + (1 - (y - y0) / (y1 - y0 || 1)) * (H - T - B);
  const curve = line ? Array.from({ length: 40 }, (_, i) => { const x = x0 + (x1 - x0) * (i + 1) / 40; return `${X(x).toFixed(1)},${Y(Math.min(line(x), y1)).toFixed(1)}`; }).join(' ') : '';
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><line x1="${L}" y1="${H - B}" x2="${W - R}" y2="${H - B}" class="grid"/><line x1="${L}" y1="${T}" x2="${L}" y2="${H - B}" class="grid"/>
${pts.map((p) => `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="3.5" fill="var(--acc)" opacity=".8"/>`).join('')}
${curve ? `<polyline fill="none" stroke="#f5a623" stroke-width="2" points="${curve}"/>` : ''}
<text x="${W - R}" y="${H - 8}" text-anchor="end">${esc(xl)} (máx ${x1.toFixed(1)})</text><text x="${L + 4}" y="${T + 10}">${esc(yl)} (máx ${y1.toFixed(1)})</text></svg>`;
}

export const on = (root, sel, ev, fn) => root.addEventListener(ev, (e) => { const t = e.target.closest(sel); if (t && root.contains(t)) fn(e, t); });
export { $, $$ };
