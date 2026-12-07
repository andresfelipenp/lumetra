// Piezas comunes de las pantallas nuevas (carbono, equipo, tareas, inventario, formularios, informes).
import { esc, fmt, dateStr, isoDay, num, list, get, save, kv, getFile } from './core.js';
import { on } from './ui.js';
import { loadFile, team, session } from './cloud.js';
import { fileToJpeg, storePhoto, cameraButtons } from './views-agro.js';

export const lotsOf = (pid) => list('lot', pid).sort((a, b) => String(a.name).localeCompare(String(b.name)));
export const lotName = (id) => (id ? get(id)?.name || '—' : '—');
export const lotPolys = (l) => JSON.parse(l?.boundaryJSON || '[]').map((p) => (Array.isArray(p) ? p : [p.lat, p.lon]));
export const today = () => new Date().toISOString().slice(0, 10);
export const money = (v) => '$' + fmt(v, 0);
export const me = () => (session.local ? 'yo' : kv.get('user')?.email || kv.get('user')?.name || 'yo');
export const role = (pid) => (session.local ? 'dueno' : team.role(pid));
export const canManage = (pid) => session.local || team.canManage(pid);
export const canEdit = (pid) => session.local || team.canEdit(pid);
export const ROLE_NAMES = { dueno: 'Dueño', admin: 'Administrador', editor: 'Editor', campo: 'Campo', lector: 'Solo lectura' };

/** Campos de un formulario sencillo con data-k (texto, número, fecha, selección, área, casilla). */
export function fld(k, l, v, t = 'text', o = {}) {
  const u = o.u ? `<span class="unit">${esc(o.u)}</span>` : '', h = o.h ? `<small>${o.h}</small>` : '';
  let i;
  if (t === 'sel') i = `<select data-k="${k}">${o.opts.map((x) => { const [val, lab] = Array.isArray(x) ? x : [x, x]; return `<option value="${esc(val)}" ${String(val) === String(v ?? '') ? 'selected' : ''}>${esc(lab)}</option>`; }).join('')}</select>`;
  else if (t === 'area') i = `<textarea data-k="${k}" rows="${o.rows || 3}">${esc(v)}</textarea>`;
  else if (t === 'bool') return `<label class="row check"><input type="checkbox" data-k="${k}" ${v ? 'checked' : ''}> <span>${esc(l)}</span>${h}</label>`;
  else if (t === 'date') i = `<input type="date" data-k="${k}" value="${isoDay(v)}">`;
  else if (t === 'num') i = `<input type="number" inputmode="decimal" step="any" data-k="${k}" data-num value="${v === 0 && !o.zero ? '' : esc(v)}" placeholder="0">`;
  else i = `<input type="${t}" data-k="${k}" value="${esc(v)}" ${o.ph ? `placeholder="${esc(o.ph)}"` : ''} ${o.list ? `list="dl_${k}"` : ''}>${o.list ? `<datalist id="dl_${k}">${o.list.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>` : ''}`;
  return `<label class="fld${o.wide ? ' wide' : ''}"><span>${esc(l)}</span><div class="inp">${i}${u}</div>${h}</label>`;
}
export const lotFld = (pid, v, k = 'lotID') => fld(k, 'Lote', v, 'sel', { opts: [['', '— Sin lote —'], ...lotsOf(pid).map((l) => [l.id, l.name || 'Lote'])] });
/** Lee los data-k al registro (fechas a ISO a mediodía, números con coma). */
export function readInto(root, rec) {
  root.querySelectorAll('[data-k]').forEach((i) => {
    const k = i.dataset.k;
    if (i.type === 'checkbox') rec[k] = i.checked;
    else if (i.type === 'date') rec[k] = i.value ? new Date(i.value + 'T12:00:00').toISOString() : '';
    else if (i.hasAttribute('data-num')) rec[k] = num(i.value);
    else rec[k] = i.value.trim();
  });
  return rec;
}

// ---------- fotos de un registro (cola sin señal) ----------
export const photoBlock = (rec, label = 'Foto') => `${cameraButtons(label)}<div class="photos" data-ph>${JSON.parse(rec.photosJSON || '[]').map(() => '<div class="ph">⏳</div>').join('')}</div>`;
export async function photoMount(root, rec, folder, beforeSave = () => {}) {
  const photos = JSON.parse(rec.photosJSON || '[]'), box = root.querySelector('[data-ph]');
  const url = async (n) => { try { const b = (await getFile(n).catch(() => null)) || (await loadFile(n)); return b ? URL.createObjectURL(b) : ''; } catch { return ''; } };
  const paint = async () => { const us = await Promise.all(photos.map(url)); box.innerHTML = us.map((u) => (u ? `<a href="${u}" target="_blank"><img src="${u}" alt="foto"></a>` : '<div class="ph">Sin copia local</div>')).join(''); };
  if (box) paint();
  root.addEventListener('lumetra-photo', async (e) => {
    beforeSave(); const b = await fileToJpeg(e.detail), name = `${folder}/${rec.id}_${photos.length + 1}.jpg`;
    await storePhoto(name, b); photos.push(name); rec.photosJSON = JSON.stringify(photos); await save(rec); paint();
  });
}

/** Insignia de aprobación (flujo campo → revisión del dueño/administrador). */
export const approvalTag = (a) => (a === 'aprobado' || a === 'aprobada' ? '<span class="tag">✓ Aprobado</span>' : a === 'rechazado' || a === 'rechazada' ? '<span class="tag red">✗ Rechazado</span>' : a === 'pendiente' || a === 'por revisar' ? '<span class="tag amber">⏳ Por revisar</span>' : '');
/** Botones de aprobación para dueño/administrador. onDone(estado, nota). */
export function approvalBar(pid, rec, field = 'approval') {
  if (!canManage(pid)) return rec[field] ? `<p class="muted">Estado de revisión: ${approvalTag(rec[field])}</p>` : '';
  return `<div class="panel"><h3>Revisión</h3><p class="muted">${approvalTag(rec[field]) || 'Sin revisar'} ${rec.approvedBy ? '· por ' + esc(rec.approvedBy) : ''}</p>
<div class="toolbar"><button class="btn primary" data-appr="aprobado">✓ Aprobar</button><button class="btn danger" data-appr="rechazado">✗ Rechazar</button></div></div>`;
}
export function approvalMount(root, rec, field = 'approval', after = () => location.reload()) {
  on(root, '[data-appr]', 'click', async (e, b) => { rec[field] = b.dataset.appr; rec.approvedBy = me(); rec.approvedAt = new Date().toISOString(); await save(rec); after(); });
}
export const fmtD = (iso) => (iso ? dateStr(iso) : '—');
