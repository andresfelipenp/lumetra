// Equipo por proyecto (roles e invitaciones), tareas de campo con asignación y aprobación, calendario agrícola,
// centro de alertas (clima, plagas, tareas, inventario, maquinaria, carbono, imagen satelital) y notas de voz con transcripción.
// Todo funciona sin señal; las invitaciones necesitan internet (Supabase, supabase/migracion_equipo.sql).
import { esc, fmt, fmt0, dateStr, isoDay, toast, list, get, save, remove, defaults, getGPS, kv, inApp, callNative, ACTIVITY_TYPES, download, putFile, getFile } from './core.js';
import { kpi, empty, on, confirmBox, modal } from './ui.js';
import { session, team } from './cloud.js';
import { lotsOf, lotName, fld, lotFld, readInto, photoBlock, photoMount, approvalTag, canManage, canEdit, role, ROLE_NAMES, me, today } from './views-kit.js';
import { storePhoto, lotAt } from './views-agro.js';
import { stockOf, serviceDue } from './views-inv.js';
import { cprojectOf } from './views-carbon.js';

const DAY = 864e5;
export const TASK_TYPES = ['Inspección', 'Monitoreo de plagas', 'Medición de árboles / parcelas', 'Muestreo de suelo', ...ACTIVITY_TYPES.filter((x) => !['Muestreo', 'Otra'].includes(x)), 'Mantenimiento de maquinaria', 'Vuelo de dron', 'Otra'];
export const TASK_STATUS = [['pendiente', '⏳ Pendiente'], ['en curso', '▶️ En curso'], ['hecha', '✅ Hecha (por revisar)'], ['aprobada', '✔️ Aprobada'], ['rechazada', '↩️ Rechazada']];
const stLabel = (s) => TASK_STATUS.find((x) => x[0] === s)?.[1] || s;
const PRI = ['', '🔴 Alta', '🟠 Media', '🟢 Baja'];
const mine = (t) => { const u = kv.get('user'); return !t.assignee || [u?.email, u?.name, 'yo'].filter(Boolean).some((x) => String(t.assignee).toLowerCase().includes(String(x).toLowerCase())); };
const overdue = (t) => ['pendiente', 'en curso', 'rechazada'].includes(t.status) && t.dueDate && Date.parse(t.dueDate) < Date.now() - DAY / 2;

// ======================================================================
// Equipo
// ======================================================================
export async function teamView({ pid }) {
  const r = role(pid), p = get(pid);
  let members = null, err = '';
  if (session.local) err = 'Estás usando la app sin cuenta: crea una cuenta (Perfil) para trabajar en equipo.';
  else if (!navigator.onLine) err = 'Sin señal: el equipo se consulta con internet. Lo demás sigue funcionando.';
  else { try { members = await team.members(pid); } catch (e) { err = /team_members|404|function/i.test(e.message) ? 'Falta activar el equipo en Supabase: hay que ejecutar supabase/migracion_equipo.sql una vez (no borra datos).' : e.message; } }
  return {
    title: '👥 Equipo del proyecto', back: `#/p/${pid}`,
    html: `<p class="muted">Invita por correo. Cada persona ve este proyecto en su app (web o iPhone) con su propia cuenta y trabaja sin señal; todo se sincroniza solo. Tu rol aquí: <b>${ROLE_NAMES[r] || r}</b>.</p>
<div class="panel"><h3>Roles</h3><table class="tbl"><tr><th>Rol</th><th>Puede</th></tr><tr><td>Dueño / Administrador</td><td>Todo: invitar, configurar, aprobar, eliminar</td></tr><tr><td>Editor</td><td>Crear y editar registros y tareas</td></tr><tr><td>Campo</td><td>Llenar tareas, mediciones, formularios y notas; su trabajo queda «por revisar»</td></tr><tr><td>Solo lectura</td><td>Ver datos, mapas e informes (clientes, jurados de tesis)</td></tr></table></div>
${err ? `<div class="alertbar">${esc(err)}</div>` : ''}
${members ? `<div class="list">${members.map((m) => `<div class="item"><b>${esc(m.name || m.email)} · ${ROLE_NAMES[m.role] || m.role}</b><small>${esc(m.email)} · ${m.joined ? 'activo' : 'invitado (aún sin cuenta)'}${canManage(pid) && m.role !== 'dueno' ? ` · <button class="btn ghost" data-rm="${esc(m.email)}">Quitar</button>` : ''}</small></div>`).join('')}</div>` : ''}
${canManage(pid) && members ? `<div class="panel"><h3>Invitar</h3><div class="frm">${fld('email', 'Correo', '', 'email')}${fld('name', 'Nombre', '')}${fld('role', 'Rol', 'campo', 'sel', { opts: [['admin', 'Administrador'], ['editor', 'Editor'], ['campo', 'Campo'], ['lector', 'Solo lectura']] })}</div>
<div class="toolbar"><button class="btn primary" data-inv>Invitar</button><button class="btn" data-share>Compartir enlace de la app</button></div>
<p class="muted">Si la persona aún no tiene cuenta, que se registre con ese mismo correo en ${esc(location.origin + location.pathname)}: verá «${esc(p?.name || 'el proyecto')}» al sincronizar.</p></div>` : ''}`,
    mount(root) {
      on(root, '[data-inv]', 'click', async (e, b) => {
        const o = readInto(root, {}); if (!/^\S+@\S+\.\S+$/.test(o.email)) return toast('Correo no válido.');
        b.disabled = true; try { await team.invite(pid, o.email, o.role, o.name); toast('Invitación guardada'); location.reload(); } catch (er) { toast(er.message, 5000); b.disabled = false; }
      });
      on(root, '[data-rm]', 'click', async (e, b) => { if (await confirmBox(`¿Quitar a ${b.dataset.rm} del proyecto?`, 'Quitar')) { try { await team.remove(pid, b.dataset.rm); location.reload(); } catch (er) { toast(er.message); } } });
      on(root, '[data-share]', 'click', async () => { const t = `Te invité al proyecto «${p?.name || ''}» en Lumetra. Entra con tu correo: ${location.origin + location.pathname}`; if (navigator.share) { try { await navigator.share({ text: t }); return; } catch (er) { if (er.name === 'AbortError') return; } } await navigator.clipboard?.writeText(t); toast('Texto copiado'); });
    },
  };
}

// ======================================================================
// Tareas
// ======================================================================
export async function tasksView({ pid }) {
  const f = kv.get('taskFilter', { who: 'todas', st: 'abiertas' });
  const all = list('task', pid).sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || '') || a.priority - b.priority);
  const ts = all.filter((t) => (f.who !== 'mias' || mine(t)) && (f.st === 'todas' || (f.st === 'abiertas' ? ['pendiente', 'en curso', 'rechazada'].includes(t.status) : f.st === 'revisar' ? t.status === 'hecha' : t.status === f.st)));
  const toReview = all.filter((t) => t.status === 'hecha').length;
  return {
    title: '✅ Tareas de campo', back: `#/p/${pid}`,
    html: `<div class="kpis">${kpi('Abiertas', fmt0(all.filter((t) => ['pendiente', 'en curso', 'rechazada'].includes(t.status)).length))}${kpi('Vencidas', fmt0(all.filter(overdue).length))}${kpi('Por revisar', fmt0(toReview))}${kpi('Aprobadas', fmt0(all.filter((t) => t.status === 'aprobada').length))}</div>
<div class="toolbar"><button class="btn primary" data-new>＋ Tarea</button><a class="btn" href="#/p/${pid}/calendario">📅 Calendario</a><a class="btn" href="#/p/${pid}/equipo">👥 Equipo</a><button class="btn" data-ics>📆 Exportar a calendario (.ics)</button></div>
<div class="seg"><button data-who="todas" class="${f.who === 'todas' ? 'on' : ''}">Todas</button><button data-who="mias" class="${f.who === 'mias' ? 'on' : ''}">Mías</button></div>
<div class="seg"><button data-st="abiertas" class="${f.st === 'abiertas' ? 'on' : ''}">Abiertas</button><button data-st="revisar" class="${f.st === 'revisar' ? 'on' : ''}">Por revisar${toReview ? ' (' + toReview + ')' : ''}</button><button data-st="aprobada" class="${f.st === 'aprobada' ? 'on' : ''}">Aprobadas</button><button data-st="todas" class="${f.st === 'todas' ? 'on' : ''}">Todas</button></div>
<div class="list">${ts.map((t) => `<a class="item" href="#/p/${pid}/tarea/${t.id}"><b>${overdue(t) ? '⚠️ ' : ''}${esc(t.title || t.type)}</b><small>${stLabel(t.status)} · vence ${dateStr(t.dueDate)} · ${esc(lotName(t.lotID))}${t.assignee ? ' · 👤 ' + esc(t.assignee) : ''} · ${PRI[t.priority] || ''}${JSON.parse(t.photosJSON || '[]').length ? ' · 📷' : ''}</small></a>`).join('') || empty('No hay tareas con este filtro.')}</div>`,
    mount(root) {
      on(root, '[data-who]', 'click', (e, b) => { kv.set('taskFilter', { ...f, who: b.dataset.who }); location.reload(); });
      on(root, '[data-st]', 'click', (e, b) => { kv.set('taskFilter', { ...f, st: b.dataset.st }); location.reload(); });
      on(root, '[data-new]', 'click', async () => { if (!canEdit(pid)) return toast('Tu rol es de solo lectura.'); const t = defaults('task', pid); t.dueDate = new Date(Date.now() + 2 * DAY).toISOString(); await save(t); location.hash = `#/p/${pid}/tarea/${t.id}`; });
      on(root, '[data-ics]', 'click', () => download(`Lumetra_tareas_${today()}.ics`, toICS(list('task', pid), get(pid)?.name), 'text/calendar;charset=utf-8'));
    },
  };
}

export function toICS(tasks, proj = '') {
  const d = (iso) => iso.slice(0, 10).replace(/-/g, ''), esc2 = (s) => String(s || '').replace(/([,;\\])/g, '\\$1').replace(/\n/g, '\\n');
  const ev = tasks.filter((t) => t.dueDate && !['aprobada'].includes(t.status)).map((t) => ['BEGIN:VEVENT', `UID:${t.id}@lumetra`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`, `DTSTART;VALUE=DATE:${d(t.dueDate)}`, `DTEND;VALUE=DATE:${d(new Date(Date.parse(t.dueDate) + DAY).toISOString())}`,
    `SUMMARY:${esc2(t.title || t.type)}`, `DESCRIPTION:${esc2(`${proj} · ${lotName(t.lotID)} · ${t.assignee || ''}\n${t.notes || ''}`)}`, 'BEGIN:VALARM', 'TRIGGER:-PT12H', 'ACTION:DISPLAY', `DESCRIPTION:${esc2(t.title)}`, 'END:VALARM', 'END:VEVENT'].join('\r\n'));
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Lumetra//ES', 'CALSCALE:GREGORIAN', ...ev, 'END:VCALENDAR'].join('\r\n') + '\r\n';
}

export async function taskDetail({ pid, rid }) {
  const t = get(rid); if (!t) return { title: 'Tarea', back: `#/p/${pid}/tareas`, html: empty('Tarea no encontrada.') };
  const mgr = canManage(pid), ed = canEdit(pid);
  return {
    title: '✅ ' + (t.title || 'Tarea'), back: `#/p/${pid}/tareas`,
    html: `<div class="kpis">${kpi('Estado', stLabel(t.status))}${kpi('Vence', dateStr(t.dueDate), overdue(t) ? '<span class="red">vencida</span>' : '')}${kpi('Responsable', esc(t.assignee || '—'))}</div>
${t.status === 'rechazada' && t.reviewNote ? `<div class="alertbar">↩️ Devuelta: ${esc(t.reviewNote)}</div>` : ''}
<div class="toolbar">${ed && ['pendiente', 'rechazada'].includes(t.status) ? '<button class="btn" data-st="en curso">▶️ Empezar</button>' : ''}${ed && ['pendiente', 'en curso', 'rechazada'].includes(t.status) ? '<button class="btn primary" data-st="hecha">✅ Terminar</button>' : ''}
${mgr && t.status === 'hecha' ? '<button class="btn primary" data-st="aprobada">✔️ Aprobar</button><button class="btn danger" data-reject>↩️ Devolver</button>' : ''}${t.status === 'aprobada' || t.status === 'hecha' ? '<button class="btn" data-act>🧑‍🌾 Registrar como labor</button>' : ''}</div>
<div class="frm">${fld('title', 'Tarea', t.title, 'text', { ph: 'ej. Contar broca en el lote 3' })}${fld('type', 'Tipo', t.type, 'sel', { opts: TASK_TYPES })}${lotFld(pid, t.lotID)}
${fld('assignee', 'Responsable (correo o nombre)', t.assignee, 'text', { list: kv.get('assignees', []) })}${fld('startDate', 'Inicio', t.startDate, 'date')}${fld('dueDate', 'Vence', t.dueDate, 'date')}
${fld('priority', 'Prioridad', t.priority, 'sel', { opts: [[1, PRI[1]], [2, PRI[2]], [3, PRI[3]]] })}${fld('repeatDays', 'Repetir cada', t.repeatDays, 'num', { u: 'días', h: '0 = no se repite', zero: true })}
${fld('notes', 'Instrucciones / resultado', t.notes, 'area', { wide: true, rows: 4 })}</div>
${photoBlock(t, 'Foto de evidencia')}
<p class="muted">📍 ${t.latitude ? `${fmt(t.latitude, 6)}, ${fmt(t.longitude, 6)}` : 'Sin GPS'} <button class="btn" data-gps>Marcar GPS aquí</button>${t.doneAt ? ` · Terminada ${dateStr(t.doneAt)} por ${esc(t.doneBy)}` : ''}${t.approvedAt ? ` · Revisada por ${esc(t.approvedBy)}` : ''}</p>
<div class="toolbar"><button class="btn primary" data-save>Guardar</button><button class="btn danger ghost" data-del>Eliminar</button></div>`,
    mount(root) {
      const rd = () => { readInto(root, t); t.priority = +t.priority || 2; if (t.assignee) { const a = kv.get('assignees', []); if (!a.includes(t.assignee)) kv.set('assignees', [t.assignee, ...a].slice(0, 20)); } };
      photoMount(root, t, 'tareas', rd);
      on(root, '[data-st]', 'click', async (e, b) => {
        rd(); const s = b.dataset.st; t.status = s;
        if (s === 'hecha') { t.doneAt = new Date().toISOString(); t.doneBy = me(); if (!t.latitude) { try { const g = await getGPS(6000); t.latitude = g.lat; t.longitude = g.lon; } catch {} } if (!mgr) toast('Enviada para revisión'); else { t.status = 'aprobada'; t.approvedBy = me(); t.approvedAt = t.doneAt; } }
        if (s === 'aprobada') { t.approvedBy = me(); t.approvedAt = new Date().toISOString(); }
        await save(t);
        if ((t.status === 'hecha' || t.status === 'aprobada') && t.repeatDays > 0 && !list('task', pid).some((x) => x.title === t.title && x.status === 'pendiente')) {
          const n = defaults('task', pid); Object.assign(n, { title: t.title, type: t.type, lotID: t.lotID, assignee: t.assignee, priority: t.priority, repeatDays: t.repeatDays, notes: t.notes.split('\n')[0] || '', startDate: new Date(Date.parse(t.dueDate) + t.repeatDays * DAY).toISOString(), dueDate: new Date(Date.parse(t.dueDate) + t.repeatDays * DAY).toISOString() });
          await save(n); toast('Siguiente repetición creada para el ' + dateStr(n.dueDate));
        }
        location.reload();
      });
      on(root, '[data-reject]', 'click', () => { rd(); modal(`<h3>¿Qué hay que corregir?</h3><textarea rows="4" data-why style="width:100%"></textarea><div class="btns"><button class="btn danger" data-ok>Devolver tarea</button></div>`, { onOpen(s, close) { s.querySelector('[data-ok]').addEventListener('click', async () => { t.status = 'rechazada'; t.reviewNote = s.querySelector('[data-why]').value.trim(); t.approvedBy = me(); t.approvedAt = new Date().toISOString(); await save(t); close(); location.reload(); }); } }); });
      on(root, '[data-act]', 'click', async () => { rd(); const a = defaults('activity', pid); const ty = ACTIVITY_TYPES.includes(t.type) ? t.type : 'Otra'; Object.assign(a, { lotID: t.lotID, type: ty, date: t.doneAt || new Date().toISOString(), areaHa: get(t.lotID)?.areaHa || 0, notes: `${t.title}${t.notes ? ' · ' + t.notes : ''}` }); await save(a); location.hash = `#/p/${pid}/e/activity/${a.id}`; });
      on(root, '[data-gps]', 'click', async () => { try { const g = await getGPS(); rd(); Object.assign(t, { latitude: g.lat, longitude: g.lon }); t.lotID = t.lotID || lotAt(pid, g.lat, g.lon)?.id || ''; await save(t); location.reload(); } catch (e) { toast(e.message); } });
      on(root, '[data-save]', 'click', async () => { rd(); await save(t); toast('Tarea guardada'); location.hash = `#/p/${pid}/tareas`; });
      on(root, '[data-del]', 'click', async () => { if (await confirmBox('¿Eliminar esta tarea?')) { await remove(t); location.hash = `#/p/${pid}/tareas`; } });
    },
  };
}

// ======================================================================
// Calendario agrícola
// ======================================================================
export function calendarEvents(pid) {
  const ev = [], add = (date, icon, text, href, cls = '') => { if (date) ev.push({ day: isoDay(date), icon, text, href, cls }); };
  list('task', pid).forEach((t) => add(t.dueDate, t.status === 'aprobada' ? '✔️' : overdue(t) ? '⚠️' : '✅', t.title || t.type, `#/p/${pid}/tarea/${t.id}`, overdue(t) ? 'red' : ''));
  list('activity', pid).forEach((a) => add(a.date, '🧑‍🌾', `${a.type}${a.lotID ? ' · ' + lotName(a.lotID) : ''}`, `#/p/${pid}/e/activity/${a.id}`));
  list('season', pid).forEach((s) => { add(s.sowingDate, '🌱', `Siembra ${s.crop} · ${lotName(s.lotID)}`, `#/p/${pid}/rotacion`); add(s.harvestDate, '🌾', `Cosecha ${s.crop} · ${lotName(s.lotID)}`, `#/p/${pid}/rotacion`); });
  list('harvest', pid).forEach((h) => add(h.date, '⚖️', `Pesaje ${fmt0(h.kg)} kg`, `#/p/${pid}/e/harvest/${h.id}`));
  list('cmonitor', pid).forEach((m) => add(m.date, '🌍', m.label || 'Monitoreo de carbono', `#/p/${pid}/monitoreo/${m.id}`));
  list('note', pid).filter((n) => n.status === 'abierta').forEach((n) => add(n.date, '📝', n.title || n.category, `#/p/${pid}/nota/${n.id}`));
  list('machlog', pid).filter((l) => l.type === 'mantenimiento').forEach((l) => add(l.date, '🔧', `Mantenimiento ${get(l.machineID)?.name || ''}`, `#/p/${pid}/maquina/${l.machineID}`));
  return ev;
}

export async function calendarView({ pid }) {
  const ym = kv.get('calMonth') || today().slice(0, 7), [Y, M] = ym.split('-').map(Number);
  const first = new Date(Y, M - 1, 1), start = (first.getDay() + 6) % 7, nDays = new Date(Y, M, 0).getDate();
  const ev = calendarEvents(pid), byDay = {}; ev.forEach((e) => (byDay[e.day] = byDay[e.day] || []).push(e));
  const sel = kv.get('calDay') || today(), cells = [];
  for (let i = 0; i < start; i++) cells.push('<div class="cd off"></div>');
  for (let d = 1; d <= nDays; d++) {
    const k = `${ym}-${String(d).padStart(2, '0')}`, es = byDay[k] || [];
    cells.push(`<button class="cd${k === today() ? ' today' : ''}${k === sel ? ' sel' : ''}" data-day="${k}"><b>${d}</b><span>${es.slice(0, 3).map((e) => e.icon).join('')}${es.length > 3 ? '+' : ''}</span></button>`);
  }
  const label = first.toLocaleDateString('es-CO', { month: 'long', year: 'numeric' });
  const upcoming = ev.filter((e) => e.day >= today()).sort((a, b) => a.day.localeCompare(b.day)).slice(0, 12);
  return {
    title: '📅 Calendario agrícola', back: `#/p/${pid}`,
    html: `<div class="toolbar"><button class="btn" data-mv="-1">‹</button><b class="calt">${esc(label)}</b><button class="btn" data-mv="1">›</button><button class="btn" data-today>Hoy</button><a class="btn primary" href="#/p/${pid}/tareas">＋ Tarea</a></div>
<div class="cal"><div class="cw">L</div><div class="cw">M</div><div class="cw">M</div><div class="cw">J</div><div class="cw">V</div><div class="cw">S</div><div class="cw">D</div>${cells.join('')}</div>
<div class="panel"><h3>${dateStr(sel + 'T12:00:00')}</h3><div class="list">${(byDay[sel] || []).map((e) => `<a class="item" href="${e.href}"><b class="${e.cls}">${e.icon} ${esc(e.text)}</b></a>`).join('') || '<p class="muted">Nada este día.</p>'}</div>
${canEdit(pid) ? `<button class="btn" data-newday>＋ Tarea para este día</button>` : ''}</div>
<div class="panel"><h3>Próximos</h3><div class="list">${upcoming.map((e) => `<a class="item" href="${e.href}"><b>${e.icon} ${esc(e.text)}</b><small>${dateStr(e.day + 'T12:00:00')}</small></a>`).join('') || '<p class="muted">Sin eventos próximos.</p>'}</div></div>`,
    mount(root) {
      on(root, '[data-mv]', 'click', (e, b) => { const d = new Date(Y, M - 1 + +b.dataset.mv, 1); kv.set('calMonth', `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); location.reload(); });
      on(root, '[data-today]', 'click', () => { kv.del('calMonth'); kv.set('calDay', today()); location.reload(); });
      on(root, '[data-day]', 'click', (e, b) => { kv.set('calDay', b.dataset.day); location.reload(); });
      on(root, '[data-newday]', 'click', async () => { const t = defaults('task', pid); t.dueDate = t.startDate = new Date(sel + 'T12:00:00').toISOString(); await save(t); location.hash = `#/p/${pid}/tarea/${t.id}`; });
    },
  };
}

// ======================================================================
// Alertas
// ======================================================================
/** Lista de alertas del proyecto calculadas con lo guardado en el teléfono. lvl 0 crítico, 1 importante, 2 aviso. */
export function computeAlerts(pid) {
  const a = [], add = (id, lvl, icon, text, href) => a.push({ id, lvl, icon, text, href });
  const tasks = list('task', pid);
  tasks.filter(overdue).forEach((t) => add('tv_' + t.id + t.dueDate, 0, '⏰', `Tarea vencida: ${t.title || t.type} (${dateStr(t.dueDate)})`, `#/p/${pid}/tarea/${t.id}`));
  tasks.filter((t) => t.status === 'pendiente' && isoDay(t.dueDate) === today() && mine(t)).forEach((t) => add('th_' + t.id + t.dueDate, 1, '✅', `Para hoy: ${t.title || t.type}`, `#/p/${pid}/tarea/${t.id}`));
  if (canManage(pid)) { const n = tasks.filter((t) => t.status === 'hecha').length + list('formrec', pid).filter((r) => r.approval === 'pendiente').length; if (n) add('rev_' + n, 1, '📥', `${n} trabajo(s) de campo por revisar y aprobar`, `#/p/${pid}/tareas`); }
  list('input', pid).forEach((i) => { const s = stockOf(i.id); if (i.minStock > 0 && s <= i.minStock) add('st_' + i.id + Math.round(s), 1, '📦', `Stock bajo: ${i.name} (${fmt(s, 1)} ${i.unit})`, `#/p/${pid}/insumo/${i.id}`); if (i.expiry && Date.parse(i.expiry) < Date.now() + 30 * DAY) add('ex_' + i.id, 2, '⌛', `${i.name} vence el ${dateStr(i.expiry)}`, `#/p/${pid}/insumo/${i.id}`); });
  list('machine', pid).forEach((m) => { const d = serviceDue(m); if (d <= 25) add('mn_' + m.id + m.lastServiceH, d < 0 ? 0 : 1, '🔧', `${m.name}: mantenimiento ${d < 0 ? 'vencido' : 'en ' + fmt0(d) + ' h'}`, `#/p/${pid}/maquina/${m.id}`); });
  list('note', pid).filter((n) => n.status === 'abierta' && n.severity >= 3).forEach((n) => add('nt_' + n.id, n.severity >= 4 ? 0 : 1, '🐛', `${n.title || n.category} (severidad ${n.severity}) en ${lotName(n.lotID)}`, `#/p/${pid}/nota/${n.id}`));
  list('crop', pid).filter((c) => c.severity >= 3 && Date.parse(c.createdAt) > Date.now() - 14 * DAY).forEach((c) => add('cr_' + c.id, 1, '🍂', `${c.problemName || c.problemType}: severidad ${c.severity}, incidencia ${fmt0(c.incidencePct)} % (${lotName(c.lotID)})`, `#/p/${pid}/e/crop/${c.id}`));
  // clima guardado (Open-Meteo): lluvia fuerte, viento para aplicar, riesgo de hongos
  lotsOf(pid).forEach((l) => {
    const w = kv.get('wxpm_' + l.id) || kv.get('wx_' + l.id); const days = (w?.days || []).filter((d) => d.date >= today()).slice(0, 3); if (!days.length) return;
    const rain = days.reduce((s, d) => s + (d.rain || 0), 0); if (rain >= 30) add(`rn_${l.id}_${days[0].date}`, 1, '🌧️', `${l.name}: ${fmt0(rain)} mm de lluvia en 3 días: aplaza aplicaciones y revisa drenajes`, `#/p/${pid}/clima/${l.id}`);
    const windy = days.find((d) => d.u2 > 4.5); if (windy) add(`wd_${l.id}_${windy.date}`, 2, '💨', `${l.name}: viento ${fmt(windy.u2, 1)} m/s el ${dateStr(windy.date + 'T12:00:00')}: no asperjar (deriva)`, `#/p/${pid}/clima/${l.id}`);
    const past = (w?.days || []).filter((d) => d.date < today()).slice(-5), wet = past.filter((d) => (d.rain || 0) >= 2 && d.tmin >= 15 && d.tmax <= 30).length;
    if (wet >= 4) add(`fg_${l.id}_${today()}`, 1, '🍄', `${l.name}: ${wet} de los últimos 5 días húmedos y templados → riesgo alto de enfermedades fúngicas (${l.crop === 'Café' ? 'roya' : l.crop === 'Cacao' ? 'monilia' : 'hongos foliares'}). Monitorea.`, `#/p/${pid}/notas`);
  });
  const cp = cprojectOf(pid);
  if (cp) { const ms = list('cmonitor', pid).sort((x, y) => (x.date || '').localeCompare(y.date || '')), last = ms[ms.length - 1]; if (!last) add('cb0', 2, '🌍', 'Proyecto de carbono sin línea base: mide las parcelas y cierra el monitoreo t₀', `#/p/${pid}/carbono`); else if (Date.parse(last.date) < Date.now() - 365 * DAY) add('cb_' + last.id, 1, '🌍', `Monitoreo de carbono pendiente (el último fue el ${dateStr(last.date)})`, `#/p/${pid}/carbono`); }
  const img = kv.get('lastImgAlert'); if (img && img.at > Date.now() - 3 * DAY) add('img_' + img.at, 2, '🛰️', img.text, `#/p/${pid}/sat`);
  return a.sort((x, y) => x.lvl - y.lvl);
}

/** Revisa alertas y avisa con notificación del sistema solo las nuevas (al abrir la app y cada 30 min). */
export function notifyNew(pid) {
  if (!pid) return; const seen = new Set(kv.get('alertSeen', [])), fresh = computeAlerts(pid).filter((x) => x.lvl <= 1 && !seen.has(x.id));
  if (!fresh.length) return;
  fresh.forEach((x) => seen.add(x.id)); kv.set('alertSeen', [...seen].slice(-400));
  if (!kv.get('alertsOn', true)) return;
  const body = fresh.slice(0, 3).map((x) => `${x.icon} ${x.text}`).join('\n') + (fresh.length > 3 ? `\n… y ${fresh.length - 3} más` : '');
  if (inApp() && callNative({ type: 'notify', title: 'Lumetra', body })) return;
  try { if (window.Notification?.permission === 'granted') { navigator.serviceWorker?.ready.then((r) => r.showNotification('Lumetra', { body, icon: 'icons/icon-192.png', tag: 'lumetra-alertas' })).catch(() => new Notification('Lumetra', { body })); return; } } catch {}
  toast(fresh[0].icon + ' ' + fresh[0].text, 5000);
}

export async function alertsView({ pid }) {
  const al = computeAlerts(pid), LV = ['🔴 Crítico', '🟠 Importante', '🟢 Aviso'];
  const perm = window.Notification ? Notification.permission : 'na';
  return {
    title: '🔔 Alertas', back: `#/p/${pid}`,
    html: `<p class="muted">Se calculan en el teléfono con lo guardado (sin señal): tareas, plagas y enfermedades, clima descargado, insumos, maquinaria, carbono e imágenes satelitales nuevas. Con la app abierta te avisa de las nuevas.</p>
<div class="toolbar"><label class="row check"><input type="checkbox" data-on ${kv.get('alertsOn', true) ? 'checked' : ''}> <span>Avisarme con notificaciones</span></label>${!inApp() && perm === 'default' ? '<button class="btn" data-perm>Permitir notificaciones</button>' : ''}${perm === 'denied' ? '<small class="muted">Notificaciones bloqueadas en el navegador.</small>' : ''}</div>
<div class="kpis">${LV.map((n, i) => kpi(n, fmt0(al.filter((x) => x.lvl === i).length))).join('')}</div>
<div class="list">${al.map((x) => `<a class="item" href="${x.href}"><b>${x.icon} ${esc(x.text)}</b><small>${LV[x.lvl]}</small></a>`).join('') || empty('Todo en orden. 🎉')}</div>`,
    mount(root) {
      root.querySelector('[data-on]').addEventListener('change', (e) => kv.set('alertsOn', e.target.checked));
      on(root, '[data-perm]', 'click', async () => { try { await Notification.requestPermission(); } catch {} location.reload(); });
    },
  };
}

// ======================================================================
// Notas de voz con transcripción
// ======================================================================
const SR = () => window.SpeechRecognition || window.webkitSpeechRecognition;
export async function voiceView({ pid }) {
  const vs = list('voice', pid).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const canRec = !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
  return {
    title: '🎙️ Notas de voz', back: `#/p/${pid}`,
    html: `<p class="muted">Graba lo que ves en campo con las manos ocupadas: queda el audio, el GPS, el lote y el texto. ${SR() ? 'La transcripción se escribe mientras hablas.' : 'Para el texto usa el 🎤 del teclado del iPhone en el recuadro (dictado del sistema, funciona sin señal en iPhone recientes).'}</p>
${canRec ? `<div class="panel recbox"><button class="btn primary big" data-rec>🎙️ Grabar</button><span data-time class="muted"></span><p data-live class="live"></p></div>` : '<div class="alertbar">Este navegador no permite grabar audio. Usa la nota escrita con dictado del teclado.</div>'}
<div class="toolbar"><button class="btn" data-text>✍️ Nota dictada (solo texto)</button></div>
<div class="list">${vs.map((v) => `<a class="item" href="#/p/${pid}/voz/${v.id}"><b>🎙️ ${esc(v.title || (v.transcript || 'Nota de voz').slice(0, 60))}</b><small>${dateStr(v.date)} · ${esc(lotName(v.lotID))}${v.durationS ? ' · ' + fmt0(v.durationS) + ' s' : ''}${v.transcript ? '' : ' · sin texto'}</small></a>`).join('') || empty('Sin notas de voz.')}</div>`,
    mount(root) {
      let rec, chunks = [], t0 = 0, tick, sr, text = '', gps = null;
      const btn = root.querySelector('[data-rec]'), live = root.querySelector('[data-live]'), tm = root.querySelector('[data-time]');
      const stopAll = () => { try { sr?.stop(); } catch {} clearInterval(tick); };
      btn?.addEventListener('click', async () => {
        if (rec && rec.state === 'recording') { rec.stop(); stopAll(); return; }
        if (!canEdit(pid)) return toast('Tu rol es de solo lectura.');
        let stream; try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e) { return toast(inApp() ? 'Permite el micrófono en Ajustes → Lumetra LiDAR.' : 'Permite el micrófono para grabar.', 5000); }
        getGPS(10000).then((g) => (gps = g)).catch(() => {});
        const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
        rec = new MediaRecorder(stream, type ? { mimeType: type } : {}); chunks = []; text = '';
        rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
        rec.onstop = async () => {
          stream.getTracks().forEach((x) => x.stop());
          const blob = new Blob(chunks, { type: rec.mimeType || type || 'audio/mp4' }), v = defaults('voice', pid), ext = /mp4|aac/.test(blob.type) ? 'm4a' : 'webm';
          v.durationS = (Date.now() - t0) / 1000; v.mime = blob.type; v.transcript = text.trim(); v.title = text.trim().split(/[.\n]/)[0].slice(0, 60);
          if (gps) { Object.assign(v, { latitude: gps.lat, longitude: gps.lon, accuracyM: gps.acc || 0 }); v.lotID = lotAt(pid, gps.lat, gps.lon)?.id || ''; }
          v.audioFile = `voz/${v.id}.${ext}`; await putFile(v.audioFile, blob); await storePhoto(v.audioFile, blob); await save(v);
          location.hash = `#/p/${pid}/voz/${v.id}`;
        };
        rec.start(1000); t0 = Date.now(); btn.textContent = '⏹️ Detener'; btn.classList.add('danger');
        tick = setInterval(() => { tm.textContent = fmt0((Date.now() - t0) / 1000) + ' s'; }, 500);
        const S = SR(); if (S) { sr = new S(); sr.lang = 'es-CO'; sr.continuous = true; sr.interimResults = true; sr.onresult = (e) => { let fin = '', tmp = ''; for (const r of e.results) (r.isFinal ? (fin += r[0].transcript + ' ') : (tmp += r[0].transcript)); text = fin; live.textContent = fin + tmp; }; sr.onend = () => { if (rec?.state === 'recording') try { sr.start(); } catch {} }; try { sr.start(); } catch {} }
      });
      on(root, '[data-text]', 'click', async () => { const v = defaults('voice', pid); try { const g = await getGPS(6000); Object.assign(v, { latitude: g.lat, longitude: g.lon }); v.lotID = lotAt(pid, g.lat, g.lon)?.id || ''; } catch {} await save(v); location.hash = `#/p/${pid}/voz/${v.id}`; });
      return stopAll;
    },
  };
}

export async function voiceDetail({ pid, rid }) {
  const v = get(rid); if (!v) return { title: 'Nota de voz', back: `#/p/${pid}/voz`, html: empty('No encontrada.') };
  return {
    title: '🎙️ ' + (v.title || 'Nota de voz'), back: `#/p/${pid}/voz`,
    html: `${v.audioFile ? '<audio controls data-audio style="width:100%"></audio>' : ''}
<div class="frm">${fld('title', 'Título', v.title)}${lotFld(pid, v.lotID)}${fld('category', 'Tema', v.category, 'sel', { opts: [['general', 'General'], ['plaga', 'Plaga / enfermedad'], ['labor', 'Labor'], ['medicion', 'Medición'], ['cliente', 'Reunión con cliente'], ['otro', 'Otro']] })}
${fld('transcript', 'Transcripción (toca el 🎤 del teclado para dictar)', v.transcript, 'area', { wide: true, rows: 8 })}</div>
<p class="muted">📍 ${v.latitude ? `${fmt(v.latitude, 6)}, ${fmt(v.longitude, 6)}` : 'Sin GPS'} · ${dateStr(v.date)}${v.durationS ? ' · ' + fmt0(v.durationS) + ' s' : ''}</p>
<div class="toolbar"><button class="btn primary" data-save>Guardar</button><button class="btn" data-task>✅ Crear tarea con esto</button><button class="btn" data-note>📝 Pasar a nota de campo</button><button class="btn danger ghost" data-del>Eliminar</button></div>`,
    async mount(root) {
      if (v.audioFile) { const { loadFile } = await import('./cloud.js'); const b = (await getFile(v.audioFile).catch(() => null)) || (await loadFile(v.audioFile).catch(() => null)); if (b) root.querySelector('[data-audio]').src = URL.createObjectURL(b); }
      const rd = () => readInto(root, v);
      on(root, '[data-save]', 'click', async () => { rd(); await save(v); toast('Guardado'); location.hash = `#/p/${pid}/voz`; });
      on(root, '[data-task]', 'click', async () => { rd(); await save(v); const t = defaults('task', pid); Object.assign(t, { title: v.title || v.transcript.slice(0, 60), lotID: v.lotID, notes: v.transcript, latitude: v.latitude, longitude: v.longitude, dueDate: new Date(Date.now() + 2 * DAY).toISOString() }); await save(t); location.hash = `#/p/${pid}/tarea/${t.id}`; });
      on(root, '[data-note]', 'click', async () => { rd(); await save(v); const n = defaults('note', pid); Object.assign(n, { title: v.title || v.transcript.slice(0, 60), text: v.transcript, lotID: v.lotID, latitude: v.latitude, longitude: v.longitude, category: v.category === 'plaga' ? 'plaga' : 'otro' }); await save(n); location.hash = `#/p/${pid}/nota/${n.id}`; });
      on(root, '[data-del]', 'click', async () => { if (await confirmBox('¿Eliminar esta nota de voz?')) { await remove(v); location.hash = `#/p/${pid}/voz`; } });
    },
  };
}
