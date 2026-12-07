// Inventario de insumos (entradas, salidas por lote, existencias y mínimo), maquinaria (horómetro, combustible,
// mantenimiento por horas) y formularios personalizables (el usuario arma sus campos y los llena en campo con GPS y foto).
// Todo offline: cada movimiento es un registro que se sincroniza solo; las existencias se calculan sumando movimientos.
import { esc, fmt, fmt0, dateStr, toast, list, get, save, remove, defaults, getGPS, uid } from './core.js';
import { kpi, empty, on, confirmBox, barChart } from './ui.js';
import { lotsOf, lotName, fld, lotFld, readInto, photoBlock, photoMount, approvalTag, approvalBar, approvalMount, canEdit, canManage, money, today, me } from './views-kit.js';
import { lotAt } from './views-agro.js';

export const INPUT_CATS = ['Fertilizante', 'Enmienda', 'Fitosanitario', 'Semilla / material vegetal', 'Combustible', 'Repuesto', 'Herramienta', 'Empaque', 'Otro'];
export const UNITS = ['kg', 'g', 'L', 'mL', 'bulto 50 kg', 'unidad', 'galón', 'caja'];
export const MACH_TYPES = ['Tractor', 'Aspersora de espalda', 'Aspersora de tractor', 'Dron agrícola', 'Dron de mapeo', 'Guadaña', 'Motobomba', 'Cosechadora', 'Vehículo', 'Planta eléctrica', 'Otro'];

/** Existencia de un insumo = Σ entradas − Σ salidas (+ ajustes con signo). */
export function stockOf(inputID) {
  return list('stockmove').filter((m) => m.inputID === inputID).reduce((a, m) => a + (m.type === 'salida' ? -1 : 1) * (m.qty || 0), 0);
}
/** Costo promedio ponderado de las entradas. */
export function avgCost(inputID, fallback = 0) {
  const ins = list('stockmove').filter((m) => m.inputID === inputID && m.type === 'entrada' && m.qty > 0 && m.unitCostCOP > 0);
  const q = ins.reduce((a, m) => a + m.qty, 0); return q ? ins.reduce((a, m) => a + m.qty * m.unitCostCOP, 0) / q : fallback;
}
/** Horas que faltan para el próximo mantenimiento (negativo = vencido). */
export const serviceDue = (m) => (m.serviceEveryH > 0 ? m.lastServiceH + m.serviceEveryH - m.hourMeter : Infinity);

// ======================================================================
export async function inventoryView({ pid }) {
  const items = list('input', pid).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const rows = items.map((i) => ({ i, s: stockOf(i.id), c: avgCost(i.id, i.unitCostCOP) }));
  const low = rows.filter((r) => r.i.minStock > 0 && r.s <= r.i.minStock), value = rows.reduce((a, r) => a + Math.max(0, r.s) * r.c, 0);
  const exp = rows.filter((r) => r.i.expiry && Date.parse(r.i.expiry) < Date.now() + 30 * 864e5);
  return {
    title: '📦 Inventario de insumos', back: `#/p/${pid}`,
    html: `<div class="kpis">${kpi('Insumos', fmt0(items.length))}${kpi('Valor en bodega', money(value))}${kpi('Bajo el mínimo', fmt0(low.length))}${kpi('Vencen en 30 días', fmt0(exp.length))}</div>
${low.length ? `<div class="alertbar">⚠️ Comprar: ${low.map((r) => `${esc(r.i.name)} (${fmt(r.s, 1)} ${esc(r.i.unit)})`).join(', ')}</div>` : ''}
<div class="toolbar"><button class="btn primary" data-new>＋ Insumo</button><a class="btn" href="#/p/${pid}/maquinaria">🚜 Maquinaria</a><a class="btn" href="#/p/${pid}/excel">📊 Excel</a></div>
<div class="list">${rows.map(({ i, s, c }) => `<a class="item" href="#/p/${pid}/insumo/${i.id}"><b>${esc(i.name || 'Insumo')} <span class="${i.minStock > 0 && s <= i.minStock ? 'red' : 'green'}">${fmt(s, 1)} ${esc(i.unit)}</span></b><small>${esc(i.category)}${i.ingredient ? ' · ' + esc(i.ingredient) : ''} · ${money(c)}/${esc(i.unit)}${i.minStock ? ` · mín ${fmt(i.minStock, 1)}` : ''}${i.expiry ? ' · vence ' + dateStr(i.expiry) : ''}</small></a>`).join('') || empty('Registra fertilizantes, agroquímicos, semillas y combustible. Las salidas se cargan al lote y al costo de la labor.')}</div>`,
    mount(root) { on(root, '[data-new]', 'click', async () => { if (!canEdit(pid)) return toast('Tu rol es de solo lectura.'); const i = defaults('input', pid); i.name = 'Insumo nuevo'; await save(i); location.hash = `#/p/${pid}/insumo/${i.id}`; }); },
  };
}

export async function inputDetail({ pid, rid }) {
  const i = get(rid); if (!i) return { title: 'Insumo', back: `#/p/${pid}/inventario`, html: empty('No encontrado.') };
  const moves = list('stockmove').filter((m) => m.inputID === rid).sort((a, b) => (b.date || '').localeCompare(a.date || '')), s = stockOf(rid);
  const byLot = {}; moves.filter((m) => m.type === 'salida').forEach((m) => { byLot[lotName(m.lotID)] = (byLot[lotName(m.lotID)] || 0) + m.qty; });
  return {
    title: '📦 ' + (i.name || 'Insumo'), back: `#/p/${pid}/inventario`,
    html: `<div class="kpis">${kpi('Existencia', `${fmt(s, 2)} ${esc(i.unit)}`)}${kpi('Costo promedio', money(avgCost(rid, i.unitCostCOP)) + '/' + esc(i.unit))}${kpi('Valor', money(Math.max(0, s) * avgCost(rid, i.unitCostCOP)))}${kpi('Movimientos', fmt0(moves.length))}</div>
<div class="panel"><h3>Movimiento rápido</h3><div class="frm">${fld('mv_type', 'Tipo', 'salida', 'sel', { opts: [['entrada', '⬆️ Entrada (compra)'], ['salida', '⬇️ Salida (aplicación / uso)'], ['ajuste', '± Ajuste por conteo']] })}${fld('mv_qty', 'Cantidad', 0, 'num', { u: i.unit, h: 'En ajuste, usa negativo para restar' })}${fld('mv_cost', 'Costo unitario (entradas)', i.unitCostCOP, 'num', { u: '$' })}${lotFld(pid, '', 'mv_lot')}${fld('mv_date', 'Fecha', today(), 'date')}${fld('mv_notes', 'Nota (factura, labor, operario)', '')}</div>
<div class="toolbar"><button class="btn primary" data-mv>Registrar</button><label class="row check"><input type="checkbox" data-act checked> <span>En salidas, crear la labor del lote con el costo</span></label></div></div>
<div class="frm">${fld('name', 'Nombre comercial', i.name)}${fld('category', 'Categoría', i.category, 'sel', { opts: INPUT_CATS })}${fld('unit', 'Unidad', i.unit, 'text', { list: UNITS })}${fld('minStock', 'Existencia mínima', i.minStock, 'num', { u: i.unit, zero: true })}
${fld('unitCostCOP', 'Costo unitario de referencia', i.unitCostCOP, 'num', { u: '$' })}${fld('supplier', 'Proveedor', i.supplier)}${fld('ingredient', 'Ingrediente activo / grado (ej. 15-15-15)', i.ingredient)}${fld('registryICA', 'Registro ICA', i.registryICA)}
${fld('toxCategory', 'Categoría toxicológica', i.toxCategory, 'sel', { opts: ['', 'I – Extremadamente tóxico', 'II – Altamente tóxico', 'III – Medianamente tóxico', 'IV – Ligeramente tóxico'] })}${fld('reEntryH', 'Período de reingreso', i.reEntryH, 'num', { u: 'h', zero: true })}${fld('withdrawalDays', 'Período de carencia', i.withdrawalDays, 'num', { u: 'días', zero: true })}
${fld('batch', 'Lote de fabricación', i.batch)}${fld('expiry', 'Vencimiento', i.expiry, 'date')}${fld('notes', 'Notas (EPP, dosis recomendada)', i.notes, 'area', { wide: true })}</div>
<div class="toolbar"><button class="btn primary" data-save>Guardar insumo</button><button class="btn danger ghost" data-del>Eliminar</button></div>
${Object.keys(byLot).length ? `<div class="panel"><h3>Consumo por lote</h3>${barChart(Object.entries(byLot).map(([k, v]) => [k, v]), { fmtV: (v) => v.toFixed(1) })}</div>` : ''}
<div class="panel"><h3>Kárdex</h3>${moves.length ? `<div class="tblwrap"><table class="tbl"><tr><th>Fecha</th><th>Tipo</th><th>Cantidad</th><th>Lote</th><th>$/u</th><th>Nota</th><th></th></tr>${moves.map((m) => `<tr><td>${dateStr(m.date)}</td><td>${m.type}</td><td class="${m.type === 'salida' ? 'red' : 'green'}">${m.type === 'salida' ? '−' : '+'}${fmt(m.qty, 2)}</td><td>${esc(lotName(m.lotID))}</td><td>${m.unitCostCOP ? money(m.unitCostCOP) : ''}</td><td>${esc(m.notes)}</td><td><button class="btn ghost" data-rm="${m.id}">✕</button></td></tr>`).join('')}</table></div>` : empty('Sin movimientos.')}</div>`,
    mount(root) {
      const val = (k) => root.querySelector(`[data-k="${k}"]`).value;
      on(root, '[data-mv]', 'click', async () => {
        if (!canEdit(pid)) return toast('Tu rol es de solo lectura.');
        const q = +String(val('mv_qty')).replace(',', '.'); if (!q) return toast('Escribe la cantidad.');
        const m = defaults('stockmove', pid); Object.assign(m, { inputID: rid, type: val('mv_type'), qty: val('mv_type') === 'ajuste' ? q : Math.abs(q), unitCostCOP: +String(val('mv_cost')).replace(',', '.') || 0, lotID: val('mv_lot'), notes: val('mv_notes'), date: new Date(val('mv_date') + 'T12:00:00').toISOString() });
        if (m.type === 'salida' && m.qty > stockOf(rid) && !(await confirmBox(`La salida (${m.qty} ${i.unit}) supera la existencia (${fmt(stockOf(rid), 2)}). ¿Registrar igual?`, 'Registrar'))) return;
        await save(m);
        if (m.type === 'salida' && root.querySelector('[data-act]').checked) {
          const a = defaults('activity', pid); const type = /Fertiliz|Enmienda/.test(i.category) ? 'Fertilización' : i.category === 'Fitosanitario' ? 'Aplicación fitosanitaria' : i.category.startsWith('Semilla') ? 'Siembra' : 'Otra';
          const lot = get(m.lotID); Object.assign(a, { lotID: m.lotID, type, date: m.date, product: i.name, dose: lot?.areaHa ? m.qty / lot.areaHa : m.qty, unit: lot?.areaHa ? `${i.unit}/ha` : i.unit, areaHa: lot?.areaHa || 0, costCOP: m.qty * avgCost(rid, i.unitCostCOP), notes: `Salida de inventario${m.notes ? ': ' + m.notes : ''}` });
          await save(a);
        }
        toast('Movimiento registrado'); location.reload();
      });
      on(root, '[data-rm]', 'click', async (e, b) => { if (await confirmBox('¿Anular este movimiento?')) { await remove(get(b.dataset.rm)); location.reload(); } });
      on(root, '[data-save]', 'click', async () => { const o = readInto(root, {}); ['name', 'category', 'unit', 'minStock', 'unitCostCOP', 'supplier', 'ingredient', 'registryICA', 'toxCategory', 'reEntryH', 'withdrawalDays', 'batch', 'expiry', 'notes'].forEach((k) => (i[k] = o[k])); await save(i); toast('Guardado'); location.hash = `#/p/${pid}/inventario`; });
      on(root, '[data-del]', 'click', async () => { if (await confirmBox('¿Eliminar este insumo?')) { await remove(i); location.hash = `#/p/${pid}/inventario`; } });
    },
  };
}

// ======================================================================
export async function machineryView({ pid }) {
  const ms = list('machine', pid).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const due = ms.filter((m) => serviceDue(m) <= 25), logs = list('machlog', pid);
  const yr = new Date().getFullYear(), costY = logs.filter((l) => new Date(l.date).getFullYear() === yr).reduce((a, l) => a + (l.costCOP || 0), 0);
  return {
    title: '🚜 Maquinaria y equipos', back: `#/p/${pid}`,
    html: `<div class="kpis">${kpi('Equipos', fmt0(ms.length))}${kpi('Mantenimiento próximo', fmt0(due.length))}${kpi('Horas este año', fmt(logs.filter((l) => new Date(l.date).getFullYear() === yr).reduce((a, l) => a + (l.hours || 0), 0), 1))}${kpi('Costo este año', money(costY))}</div>
${due.length ? `<div class="alertbar">🔧 ${due.map((m) => `${esc(m.name)}: ${serviceDue(m) < 0 ? 'vencido hace ' + fmt0(-serviceDue(m)) + ' h' : 'faltan ' + fmt0(serviceDue(m)) + ' h'}`).join(' · ')}</div>` : ''}
<div class="toolbar"><button class="btn primary" data-new>＋ Equipo</button><a class="btn" href="#/p/${pid}/inventario">📦 Insumos</a><a class="btn" href="#/p/${pid}/recorridos">🛰️ Recorridos GPS</a></div>
<div class="list">${ms.map((m) => `<a class="item" href="#/p/${pid}/maquina/${m.id}"><b>${esc(m.name || m.type)} · ${fmt(m.hourMeter, 1)} h</b><small>${esc(m.type)} ${esc(m.brand)} ${esc(m.model)}${m.serviceEveryH ? ` · servicio ${serviceDue(m) < 0 ? '<span class="red">vencido</span>' : 'en ' + fmt0(serviceDue(m)) + ' h'}` : ''}</small></a>`).join('') || empty('Registra tractores, aspersoras, drones y bombas: horómetro, combustible, mantenimientos y costo por hora.')}</div>`,
    mount(root) { on(root, '[data-new]', 'click', async () => { if (!canEdit(pid)) return toast('Tu rol es de solo lectura.'); const m = defaults('machine', pid); m.name = 'Equipo nuevo'; await save(m); location.hash = `#/p/${pid}/maquina/${m.id}`; }); },
  };
}

export async function machineDetail({ pid, rid }) {
  const m = get(rid); if (!m) return { title: 'Equipo', back: `#/p/${pid}/maquinaria`, html: empty('No encontrado.') };
  const logs = list('machlog').filter((l) => l.machineID === rid).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const hrs = logs.reduce((a, l) => a + (l.hours || 0), 0), cost = logs.reduce((a, l) => a + (l.costCOP || 0), 0), fuel = logs.reduce((a, l) => a + (l.fuelL || 0), 0);
  return {
    title: '🚜 ' + (m.name || 'Equipo'), back: `#/p/${pid}/maquinaria`,
    html: `<div class="kpis">${kpi('Horómetro', fmt(m.hourMeter, 1) + ' h')}${kpi('Próximo servicio', m.serviceEveryH ? (serviceDue(m) < 0 ? `vencido ${fmt0(-serviceDue(m))} h` : `en ${fmt0(serviceDue(m))} h`) : '—')}${kpi('Consumo', hrs ? fmt(fuel / hrs, 2) + ' L/h' : '—')}${kpi('Costo por hora', hrs ? money(cost / hrs) : '—', `${fmt(hrs, 1)} h registradas`)}</div>
<div class="panel"><h3>Registrar</h3><div class="frm">${fld('lg_type', 'Tipo', 'uso', 'sel', { opts: [['uso', '⏱️ Uso / jornada'], ['combustible', '⛽ Combustible'], ['mantenimiento', '🔧 Mantenimiento'], ['falla', '⚠️ Falla / reparación']] })}${fld('lg_meter', 'Horómetro al terminar', m.hourMeter, 'num', { u: 'h' })}${fld('lg_hours', 'Horas trabajadas', 0, 'num', { u: 'h', h: 'Si lo dejas vacío se calcula con el horómetro' })}
${fld('lg_fuel', 'Combustible', 0, 'num', { u: 'L' })}${fld('lg_cost', 'Costo', 0, 'num', { u: '$' })}${lotFld(pid, '', 'lg_lot')}${fld('lg_op', 'Operario', '')}${fld('lg_date', 'Fecha', today(), 'date')}${fld('lg_notes', 'Detalle (repuestos, aceite, filtro…)', '', 'text', { wide: true })}</div>
<div class="toolbar"><button class="btn primary" data-log>Guardar en la bitácora</button></div></div>
<div class="frm">${fld('name', 'Nombre', m.name)}${fld('type', 'Tipo', m.type, 'sel', { opts: MACH_TYPES })}${fld('brand', 'Marca', m.brand)}${fld('model', 'Modelo', m.model)}${fld('serial', 'Serie / placa', m.serial)}${fld('year', 'Año', m.year, 'num')}
${fld('fuel', 'Combustible', m.fuel, 'sel', { opts: ['ACPM', 'Gasolina', 'Eléctrico', 'Mezcla 2T', 'N/A'] })}${fld('serviceEveryH', 'Servicio cada', m.serviceEveryH, 'num', { u: 'h' })}${fld('lastServiceH', 'Horómetro del último servicio', m.lastServiceH, 'num', { u: 'h', zero: true })}${fld('lastServiceDate', 'Fecha del último servicio', m.lastServiceDate, 'date')}${fld('notes', 'Notas', m.notes, 'area', { wide: true })}</div>
<div class="toolbar"><button class="btn primary" data-save>Guardar equipo</button><button class="btn danger ghost" data-del>Eliminar</button></div>
<div class="panel"><h3>Bitácora</h3>${logs.length ? `<div class="tblwrap"><table class="tbl"><tr><th>Fecha</th><th>Tipo</th><th>Horas</th><th>Horómetro</th><th>L</th><th>Costo</th><th>Lote</th><th>Detalle</th></tr>${logs.map((l) => `<tr><td>${dateStr(l.date)}</td><td>${l.type}</td><td>${fmt(l.hours, 1)}</td><td>${fmt(l.hourMeter, 1)}</td><td>${fmt(l.fuelL, 1)}</td><td>${money(l.costCOP)}</td><td>${esc(lotName(l.lotID))}</td><td>${esc([l.operator, l.notes].filter(Boolean).join(' · '))}</td></tr>`).join('')}</table></div>` : empty('Sin registros.')}</div>`,
    mount(root) {
      const v = (k) => root.querySelector(`[data-k="${k}"]`).value, n = (k) => +String(v(k)).replace(',', '.') || 0;
      on(root, '[data-log]', 'click', async () => {
        if (!canEdit(pid)) return toast('Tu rol es de solo lectura.');
        const meter = n('lg_meter'), l = defaults('machlog', pid);
        Object.assign(l, { machineID: rid, type: v('lg_type'), hourMeter: meter, hours: n('lg_hours') || Math.max(0, meter - m.hourMeter), fuelL: n('lg_fuel'), costCOP: n('lg_cost'), lotID: v('lg_lot'), operator: v('lg_op'), notes: v('lg_notes'), date: new Date(v('lg_date') + 'T12:00:00').toISOString() });
        await save(l);
        if (meter > m.hourMeter) m.hourMeter = meter;
        if (l.type === 'mantenimiento') { m.lastServiceH = meter || m.hourMeter; m.lastServiceDate = l.date; }
        await save(m);
        if (l.lotID && (l.costCOP || l.hours)) { const a = defaults('activity', pid); Object.assign(a, { lotID: l.lotID, type: 'Labranza', date: l.date, product: m.name, laborHours: l.hours, costCOP: l.costCOP || (m.costHourCOP || 0) * l.hours, notes: `Maquinaria: ${l.type}${l.notes ? ' · ' + l.notes : ''}` }); await save(a); }
        toast('Guardado en la bitácora'); location.reload();
      });
      on(root, '[data-save]', 'click', async () => { const o = readInto(root, {}); ['name', 'type', 'brand', 'model', 'serial', 'year', 'fuel', 'serviceEveryH', 'lastServiceH', 'lastServiceDate', 'notes'].forEach((k) => (m[k] = o[k])); await save(m); toast('Guardado'); location.hash = `#/p/${pid}/maquinaria`; });
      on(root, '[data-del]', 'click', async () => { if (await confirmBox('¿Eliminar este equipo?')) { await remove(m); location.hash = `#/p/${pid}/maquinaria`; } });
    },
  };
}

// ======================================================================
// Formularios personalizables
// ======================================================================
export const FIELD_TYPES = [['text', 'Texto'], ['num', 'Número'], ['sel', 'Opción de una lista'], ['bool', 'Sí / No'], ['date', 'Fecha'], ['area', 'Texto largo'], ['scale', 'Escala 0–5']];
const TEMPLATES = {
  'Conteo de broca (café)': { icon: '🐛', fields: [{ l: 'Árboles revisados', t: 'num' }, { l: 'Frutos revisados', t: 'num' }, { l: 'Frutos brocados', t: 'num' }, { l: 'Posición de la broca', t: 'sel', o: 'A, B, C, D' }, { l: 'Observaciones', t: 'area' }] },
  'Inspección de aplicación': { icon: '🧴', fields: [{ l: 'Producto', t: 'text' }, { l: 'Dosis por tanque', t: 'num', u: 'cc' }, { l: 'Volumen de agua', t: 'num', u: 'L/ha' }, { l: 'Viento adecuado', t: 'bool' }, { l: 'EPP completo', t: 'bool' }, { l: 'Calidad de cobertura', t: 'scale' }] },
  'Estado del vivero': { icon: '🌱', fields: [{ l: 'Especie', t: 'text' }, { l: 'Plántulas vivas', t: 'num' }, { l: 'Plántulas muertas', t: 'num' }, { l: 'Altura media', t: 'num', u: 'cm' }, { l: 'Vigor', t: 'scale' }] },
  'Mortalidad en plantación (carbono)': { icon: '🌳', fields: [{ l: 'Parcela', t: 'text' }, { l: 'Plantados', t: 'num' }, { l: 'Vivos', t: 'num' }, { l: 'Causa principal', t: 'sel', o: 'Sequía, Plagas, Ganado, Fuego, Otra' }, { l: 'Requiere resiembra', t: 'bool' }] },
};
const fdefFields = (f) => { try { return JSON.parse(f.fieldsJSON || '[]'); } catch { return []; } };

export async function formsView({ pid }) {
  const defs = list('formdef', pid).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return {
    title: '🧾 Formularios', back: `#/p/${pid}`,
    html: `<p class="muted">Arma tus propios formularios de campo (conteos, inspecciones, encuestas). Se llenan sin señal con GPS, lote y foto, y se exportan a Excel.</p>
<div class="list">${defs.map((d) => { const n = list('formrec', pid).filter((r) => r.formID === d.id).length; return `<a class="item" href="#/p/${pid}/formulario/${d.id}"><b>${esc(d.icon)} ${esc(d.name || 'Formulario')}</b><small>${fdefFields(d).length} campos · ${n} respuestas</small></a>`; }).join('') || empty('Aún no hay formularios.')}</div>
<div class="toolbar"><button class="btn primary" data-new>＋ Formulario en blanco</button></div>
<div class="panel"><h3>Plantillas</h3><div class="toolbar">${Object.keys(TEMPLATES).map((k) => `<button class="btn" data-tpl="${esc(k)}">${TEMPLATES[k].icon} ${esc(k)}</button>`).join('')}</div></div>`,
    mount(root) {
      const mk = async (name, t) => { if (!canManage(pid) && !canEdit(pid)) return toast('Tu rol es de solo lectura.'); const d = defaults('formdef', pid); d.name = name; if (t) { d.icon = t.icon; d.fieldsJSON = JSON.stringify(t.fields.map((f) => ({ id: uid().slice(0, 8), ...f }))); } await save(d); location.hash = `#/p/${pid}/formulario/${d.id}/editar`; };
      on(root, '[data-new]', 'click', () => mk('Formulario nuevo'));
      on(root, '[data-tpl]', 'click', (e, b) => mk(b.dataset.tpl, TEMPLATES[b.dataset.tpl]));
    },
  };
}

export async function formEdit({ pid, rid }) {
  const d = get(rid); if (!d) return { title: 'Formulario', back: `#/p/${pid}/formularios`, html: empty('No encontrado.') };
  const fs = fdefFields(d);
  const row = (f, i) => `<div class="panel" data-f="${i}"><div class="frm">${fld('f_l', 'Pregunta', f.l)}${fld('f_t', 'Tipo', f.t, 'sel', { opts: FIELD_TYPES })}${fld('f_o', 'Opciones (separadas por coma)', f.o || '')}${fld('f_u', 'Unidad', f.u || '')}${fld('f_req', 'Obligatorio', f.req, 'bool')}</div>
<div class="toolbar"><button class="btn ghost" data-up="${i}">↑</button><button class="btn ghost" data-dn="${i}">↓</button><button class="btn danger ghost" data-rmf="${i}">Quitar</button></div></div>`;
  return {
    title: '✏️ ' + (d.name || 'Formulario'), back: `#/p/${pid}/formulario/${rid}`,
    html: `<div class="frm">${fld('name', 'Nombre', d.name)}${fld('icon', 'Ícono', d.icon)}${fld('gps', 'Guardar GPS', d.gps, 'bool')}${fld('photo', 'Permitir fotos', d.photo, 'bool')}</div>
<h3 class="sec">Campos</h3><div data-fields>${fs.map(row).join('')}</div>
<div class="toolbar"><button class="btn" data-add>＋ Campo</button><button class="btn primary" data-save>Guardar formulario</button><button class="btn danger ghost" data-del>Eliminar</button></div>`,
    mount(root) {
      const collect = () => [...root.querySelectorAll('[data-f]')].map((b, i) => { const q = (k) => b.querySelector(`[data-k="${k}"]`); return { id: fs[+b.dataset.f]?.id || uid().slice(0, 8), l: q('f_l').value.trim() || 'Campo ' + (i + 1), t: q('f_t').value, o: q('f_o').value.trim(), u: q('f_u').value.trim(), req: q('f_req').checked }; });
      const persist = async (list2) => { const top = {}; root.querySelectorAll('[data-k]').forEach((i) => { if (!i.closest('[data-f]')) top[i.dataset.k] = i.type === 'checkbox' ? i.checked : i.value.trim(); }); Object.assign(d, top); d.fieldsJSON = JSON.stringify(list2 || collect()); await save(d); };
      on(root, '[data-add]', 'click', async () => { const c = collect(); c.push({ id: uid().slice(0, 8), l: 'Campo ' + (c.length + 1), t: 'text' }); await persist(c); location.reload(); });
      on(root, '[data-rmf]', 'click', async (e, b) => { const c = collect(); c.splice(+b.dataset.rmf, 1); await persist(c); location.reload(); });
      on(root, '[data-up],[data-dn]', 'click', async (e, b) => { const c = collect(), i = +(b.dataset.up ?? b.dataset.dn), j = b.dataset.up !== undefined ? i - 1 : i + 1; if (j < 0 || j >= c.length) return; [c[i], c[j]] = [c[j], c[i]]; await persist(c); location.reload(); });
      on(root, '[data-save]', 'click', async () => { await persist(); toast('Formulario guardado'); location.hash = `#/p/${pid}/formulario/${rid}`; });
      on(root, '[data-del]', 'click', async () => { if (await confirmBox('¿Eliminar el formulario? Las respuestas quedan ocultas.')) { await remove(d); location.hash = `#/p/${pid}/formularios`; } });
    },
  };
}

export async function formHome({ pid, rid }) {
  const d = get(rid); if (!d) return { title: 'Formulario', back: `#/p/${pid}/formularios`, html: empty('No encontrado.') };
  const fs = fdefFields(d), rs = list('formrec', pid).filter((r) => r.formID === rid).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const nums = fs.filter((f) => f.t === 'num' || f.t === 'scale');
  const avg = (f) => { const v = rs.map((r) => +JSON.parse(r.valuesJSON || '{}')[f.id]).filter(Number.isFinite); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN; };
  return {
    title: `${d.icon} ${d.name}`, back: `#/p/${pid}/formularios`,
    html: `<div class="toolbar"><button class="btn primary" data-fill>＋ Llenar</button><a class="btn" href="#/p/${pid}/formulario/${rid}/editar">✏️ Editar campos</a><button class="btn" data-xl>📊 Excel</button></div>
${nums.length && rs.length ? `<div class="kpis">${kpi('Respuestas', fmt0(rs.length))}${nums.slice(0, 4).map((f) => kpi('Promedio ' + f.l, fmt(avg(f), 2) + (f.u ? ' ' + esc(f.u) : ''))).join('')}</div>` : ''}
<div class="list">${rs.map((r) => { const v = JSON.parse(r.valuesJSON || '{}'); return `<a class="item" href="#/p/${pid}/respuesta/${r.id}"><b>${dateStr(r.date)} · ${esc(lotName(r.lotID))} ${approvalTag(r.approval)}</b><small>${fs.slice(0, 3).map((f) => `${esc(f.l)}: ${esc(f.t === 'bool' ? (v[f.id] ? 'Sí' : 'No') : v[f.id] ?? '—')}`).join(' · ')}</small></a>`; }).join('') || empty('Sin respuestas.')}</div>`,
    mount(root) {
      on(root, '[data-fill]', 'click', async () => {
        if (!canEdit(pid)) return toast('Tu rol es de solo lectura.');
        const r = defaults('formrec', pid); r.formID = rid; r.approval = 'pendiente';
        if (d.gps) { toast('📍 Tomando GPS…'); try { const g = await getGPS(10000); Object.assign(r, { latitude: g.lat, longitude: g.lon, accuracyM: g.acc || 0 }); r.lotID = lotAt(pid, g.lat, g.lon)?.id || ''; } catch (e) { toast(e.message); } }
        await save(r); location.hash = `#/p/${pid}/respuesta/${r.id}`;
      });
      on(root, '[data-xl]', 'click', async () => {
        const { buildXlsx, XLSX_MIME } = await import('./xlsx.js'); const { shareOrDownload } = await import('./core.js');
        const rows = [['Fecha', 'Lote', 'Latitud', 'Longitud', ...fs.map((f) => f.l + (f.u ? ` (${f.u})` : '')), 'Revisión', 'Autor'], ...rs.map((r) => { const v = JSON.parse(r.valuesJSON || '{}'); return [r.date, lotName(r.lotID), r.latitude || '', r.longitude || '', ...fs.map((f) => (f.t === 'num' || f.t === 'scale' ? +v[f.id] : f.t === 'bool' ? (v[f.id] ? 'Sí' : 'No') : v[f.id] ?? '')), r.approval, r.approvedBy]; })];
        await shareOrDownload([[`${d.name.replace(/\W+/g, '_')}.xlsx`, buildXlsx([{ name: d.name, rows }]), XLSX_MIME]]);
      });
    },
  };
}

export async function formFill({ pid, rid }) {
  const r = get(rid); const d = r && get(r.formID); if (!r || !d) return { title: 'Respuesta', back: `#/p/${pid}/formularios`, html: empty('No encontrada.') };
  const fs = fdefFields(d), v = JSON.parse(r.valuesJSON || '{}');
  const input = (f) => f.t === 'sel' ? fld('v_' + f.id, f.l, v[f.id], 'sel', { opts: ['', ...String(f.o || '').split(',').map((x) => x.trim()).filter(Boolean)] })
    : f.t === 'scale' ? fld('v_' + f.id, f.l, v[f.id] ?? '', 'sel', { opts: ['', '0', '1', '2', '3', '4', '5'] })
      : fld('v_' + f.id, f.l + (f.req ? ' *' : ''), v[f.id] ?? (f.t === 'num' ? 0 : ''), f.t === 'num' ? 'num' : f.t, { u: f.u, zero: f.t === 'num' && v[f.id] === 0 });
  return {
    title: `${d.icon} ${d.name}`, back: `#/p/${pid}/formulario/${d.id}`,
    html: `<div class="frm">${fs.map(input).join('')}${lotFld(pid, r.lotID)}${fld('date', 'Fecha', r.date, 'date')}</div>
<p class="muted">📍 ${r.latitude ? `${fmt(r.latitude, 6)}, ${fmt(r.longitude, 6)} (±${fmt0(r.accuracyM)} m)` : 'Sin GPS'}</p>
${d.photo ? photoBlock(r) : ''}
${approvalBar(pid, r)}
<div class="toolbar"><button class="btn primary" data-save>Guardar</button><button class="btn danger ghost" data-del>Eliminar</button></div>`,
    mount(root) {
      const rd = () => { const o = readInto(root, {}); const nv = {}; fs.forEach((f) => { const x = o['v_' + f.id]; nv[f.id] = f.t === 'scale' ? (x === '' ? '' : +x) : x; }); r.valuesJSON = JSON.stringify(nv); r.lotID = o.lotID; r.date = o.date || r.date; return nv; };
      if (d.photo) photoMount(root, r, 'formularios', rd);
      approvalMount(root, r);
      on(root, '[data-save]', 'click', async () => { const nv = rd(); const miss = fs.filter((f) => f.req && (nv[f.id] === '' || nv[f.id] === undefined || (f.t === 'num' && !Number.isFinite(nv[f.id])))); if (miss.length) return toast('Falta: ' + miss.map((f) => f.l).join(', ')); r.approval = r.approval || 'pendiente'; r.approvedBy = r.approvedBy || ''; await save(r); toast('Guardado'); location.hash = `#/p/${pid}/formulario/${d.id}`; });
      on(root, '[data-del]', 'click', async () => { if (await confirmBox('¿Eliminar esta respuesta?')) { await remove(r); location.hash = `#/p/${pid}/formulario/${d.id}`; } });
    },
  };
}

