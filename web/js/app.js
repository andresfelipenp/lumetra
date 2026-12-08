// Lumetra web · arranque, navegación, inicio, perfil y administración.
import { APP, inApp, callNative, $, esc, fmt, fmt0, toast, openDB, list, get, save, defaults, kv, onChange, pending, recs, dateTimeStr, download, pickFiles, ingest, emitChange } from './core.js';
import { session, cfg, login, register, resetPassword, changePassword, useLocally, logout, sync, syncState, testConnection, admin, refreshProfile, refreshAccess, useServer, push, inbox } from './cloud.js';
import { access, allowed, featureFor, FEATURES, FEATURE_KEYS } from './plans.js';
import { card, empty, kpi, modal, confirmBox, on, form, read } from './ui.js';
import { evaluate } from './advisor.js';
import * as P from './views-project.js';
import * as T from './views-tools.js';
import * as FV from './views-field.js';
import * as SV from './views-sat.js';
import * as ST from './views-stones.js';
import * as SO from './views-soil.js';
import * as MV from './views-map.js';
import * as AG from './views-agro.js';
import * as CM from './views-compare.js';
import * as IA from './views-ia.js';
import * as HB from './views-hub.js';
import * as AGR from './views-agri.js';
import * as GEO from './views-geo.js';
import * as CB from './views-carbon.js';
import * as OF from './views-office.js';
import * as INV from './views-inv.js';
import * as TM from './views-team.js';
import * as DR from './views-drone.js';
import * as CV from './views-civil.js'; // civil

const routes = [
  [/^#\/?$/, dashboard], [/^#\/proyectos$/, home],
  [/^#\/p\/([^/]+)$/, (m) => P.projectHome({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/l\/(\w+)$/, (m) => P.recordList({ pid: m[1], kind: m[2] })],
  [/^#\/p\/([^/]+)\/e\/(\w+)\/([^/?]+)(?:\?lote=([^/]+))?$/, (m) => P.recordEdit({ pid: m[1], kind: m[2], rid: m[3], lot: m[4] })],
  [/^#\/p\/([^/]+)\/lotes$/, (m) => P.lotsList({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/lote\/([^/]+)$/, (m) => P.lotDetail({ pid: m[1], rid: m[2] })],
  [/^#\/p\/([^/]+)\/protocolo$/, (m) => P.fieldProtocol({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/consejos$/, (m) => P.advisorView({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/importar$/, (m) => P.importView({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/sig$/, (m) => P.gisView({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/sig\/mapa$/, async (m) => (await import('./views-sig.js')).sigView({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/mapa$/, (m) => P.projectMap({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/modelos$/, (m) => P.modelsView({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/recorridos$/, (m) => FV.trackList({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/recorrido\/nuevo$/, (m) => FV.trackRecorder({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/recorrido\/([^/]+)$/, (m) => FV.trackDetail({ pid: m[1], rid: m[2] })],
  [/^#\/p\/([^/]+)\/suelo\/([^/]+)$/, (m) => SO.soilLot({ pid: m[1], lid: m[2] })],
  [/^#\/p\/([^/]+)\/piedras$/, (m) => ST.stonesView({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/sat$/, (m) => SV.satHome({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/sat\/([^/]+)$/, (m) => SV.satLot({ pid: m[1], lid: m[2] })],
  [/^#\/p\/([^/]+)\/rendimiento$/, (m) => FV.yieldView({ pid: m[1] })],
  [/^#\/monitor$/, () => FV.monitorView({})], [/^#\/monitor\/(\w+)$/, (m) => FV.monitorView({ code: m[1] })],
  [/^#\/p\/([^/]+)\/vuelo$/, (m) => T.flightTool({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/notas$/, (m) => AG.notesView({ pid: m[1] })], [/^#\/p\/([^/]+)\/nota\/([^/]+)$/, (m) => AG.noteDetail({ pid: m[1], rid: m[2] })],
  [/^#\/p\/([^/]+)\/rotacion$/, (m) => AG.rotationView({ pid: m[1] })], [/^#\/p\/([^/]+)\/clima\/([^/]+)$/, (m) => AG.climaLot({ pid: m[1], lid: m[2] })],
  [/^#\/p\/([^/]+)\/cosecha$/, (m) => AG.harvestView({ pid: m[1] })], [/^#\/p\/([^/]+)\/capas$/, (m) => AG.layersView({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/ensayos$/, (m) => AG.trialsView({ pid: m[1] })], [/^#\/p\/([^/]+)\/ensayo\/([^/]+)$/, (m) => AG.trialDetail({ pid: m[1], rid: m[2] })],
  [/^#\/p\/([^/]+)\/informe$/, (m) => AG.reportView({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/historial$/, (m) => CM.historyView({ pid: m[1] })], [/^#\/p\/([^/]+)\/comparar\/([^/]+)$/, (m) => CM.mapCompare({ pid: m[1], lid: m[2] })],
  [/^#\/p\/([^/]+)\/dron$/, (m) => DR.droneHome({ pid: m[1] })], [/^#\/p\/([^/]+)\/dron\/([^/]+)$/, (m) => DR.droneFlight({ pid: m[1], fid: m[2] })],
  [/^#\/compartido$/, () => { const p = list('project').find((x) => x.id === kv.get('lastProject'))?.id || list('project')[0]?.id; location.replace(p ? `#/p/${p}/dron` : '#/proyectos'); return { title: 'Compartido', html: '' }; }],
  [/^#\/p\/([^/]+)\/ia$/, (m) => IA.iaView({ pid: m[1] })], [/^#\/t\/ia$/, () => IA.iaView({})],
  [/^#\/ver\/([\w-]+)$/, (m) => AG.sharedView({ data: m[1] })],
  [/^#\/p\/([^/]+)\/nativa\/(\w+)$/, (m) => nativeOnly(m[2], m[1])], [/^#\/nativa\/(\w+)$/, (m) => nativeOnly(m[1])],
  // civil: bloque 6 «Obra civil»
  [/^#\/p\/([^/]+)\/civil\/historial$/, (m) => CV.civilHistory({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/civil\/(\w+)$/, (m) => CV.civilList({ pid: m[1], seg: m[2] })],
  [/^#\/p\/([^/]+)\/civil\/(\w+)\/([^/?]+)(?:\?(.*))?$/, (m) => CV.civilDetail({ pid: m[1], seg: m[2], rid: m[3], q: m[4] || '' })],
  [/^#\/b\/([1-6])$/, (m) => HB.blockHub({ n: m[1] })], [/^#\/mapa$/, MV.globalMap], [/^#\/t\/medir$/, MV.measureTool], [/^#\/t\/etc$/, T.etcTool], [/^#\/t\/densidad$/, T.densityTool],
  [/^#\/t$/, T.toolsHome], [/^#\/t\/clino$/, T.clinoTool], [/^#\/t\/co2$/, T.co2Tool], [/^#\/t\/vuelo$/, () => T.flightTool({})], [/^#\/t\/canal$/, T.channelTool],
  [/^#\/t\/riego$/, T.dripTool], [/^#\/t\/calib$/, T.calibTool], [/^#\/t\/rgb$/, T.rgbTool], [/^#\/t\/muestra$/, T.sampleTool], [/^#\/t\/coords$/, T.coordsTool],
  [/^#\/visor$/, () => T.viewerView({})], [/^#\/visor\/([^/]+)$/, (m) => T.viewerView({ id: m[1] })],
  // agrícola
  [/^#\/t\/eto$/, () => AGR.etoTool({})], [/^#\/p\/([^/]+)\/eto(?:\/([^/]+))?$/, (m) => AGR.etoTool({ pid: m[1], lid: m[2] })],
  [/^#\/p\/([^/]+)\/balance(?:\/([^/]+))?$/, (m) => AGR.waterBalanceView({ pid: m[1], lid: m[2] })],
  [/^#\/t\/disenoriego$/, () => AGR.irrigationDesign({})], [/^#\/p\/([^/]+)\/riego$/, (m) => AGR.irrigationDesign({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/fertil(?:\/([^/]+))?$/, (m) => AGR.fertView({ pid: m[1], sid: m[2] })],
  [/^#\/p\/([^/]+)\/erosion(?:\/([^/]+))?$/, (m) => AGR.erosionView({ pid: m[1], lid: m[2] })],
  [/^#\/p\/([^/]+)\/indices3(?:\/([^/?]+))?$/, async (m) => (await import('./views-teledet.js')).indices3({ pid: m[1], lid: m[2] })],
  [/^#\/p\/([^/]+)\/resolucion(?:\/([^/?]+))?$/, async (m) => (await import('./views-teledet.js')).resolutionView({ pid: m[1], lid: m[2] })],
  [/^#\/p\/([^/]+)\/cambios(?:\/([^/?]+))?$/, async (m) => (await import('./views-teledet.js')).changeView({ pid: m[1], lid: m[2] })],
  [/^#\/p\/([^/]+)\/conteo$/, async (m) => (await import('./views-imagen.js')).conteoList({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/conteo\/nuevo(?:\?.*)?$/, async (m) => (await import('./views-imagen.js')).conteoNew({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/conteo\/([^/?]+)$/, async (m) => (await import('./views-imagen.js')).conteoView({ pid: m[1], rid: m[2] })],
  [/^#\/p\/([^/]+)\/imagen$/, async (m) => (await import('./views-imagen.js')).imagenView({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/sig\/georef$/, async (m) => (await import('./views-imagen.js')).georefView({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/entorno(?:\/([^/?]+))?$/, async (m) => (await import('./views-entorno.js')).entornoView({ pid: m[1], lid: m[2] })],
  [/^#\/p\/([^/]+)\/gemelo(?:\/([^/]+))?$/, async (m) => (await import('./views-gemelo.js')).gemeloView({ pid: m[1], lid: m[2] })],
  [/^#\/p\/([^/]+)\/costos(?:\/([^/]+))?$/, (m) => AGR.costsView({ pid: m[1], lid: m[2] })],
  // ubicación precisa y dispositivos
  [/^#\/t\/gps$/, () => GEO.gpsTool({})], [/^#\/p\/([^/]+)\/gps$/, (m) => GEO.gpsTool({ pid: m[1] })], [/^#\/p\/([^/]+)\/ubicacion$/, (m) => GEO.locationHub({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/marco$/, (m) => GEO.gridView({ pid: m[1] })], [/^#\/p\/([^/]+)\/poligonal$/, (m) => GEO.traverseView({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/amarre$/, (m) => GEO.droneTieView({ pid: m[1] })], [/^#\/p\/([^/]+)\/control$/, (m) => GEO.controlView({ pid: m[1] })], [/^#\/dispositivos$/, GEO.devicesView],
  // carbono MRV, informes, Excel, equipo, tareas, calendario, alertas, voz, inventario, maquinaria y formularios
  [/^#\/p\/([^/]+)\/carbono$/, (m) => CB.carbonHome({ pid: m[1] })], [/^#\/p\/([^/]+)\/carbono\/config$/, (m) => CB.carbonConfig({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/parcela\/([^/]+)$/, (m) => CB.plotDetail({ pid: m[1], rid: m[2] })], [/^#\/p\/([^/]+)\/monitoreo\/([^/]+)$/, (m) => CB.monitorDetail({ pid: m[1], rid: m[2] })],
  [/^#\/p\/([^/]+)\/reporte(?:\/(\w+))?(?:\/([^/]+))?$/, (m) => OF.reportBuilder({ pid: m[1], type: m[2] || 'proyecto', lid: m[3] })],
  [/^#\/p\/([^/]+)\/excel(?:\?k=(\w+))?$/, (m) => OF.excelView({ pid: m[1], k: m[2] })], [/^#\/marca$/, OF.brandView],
  [/^#\/p\/([^/]+)\/equipo$/, (m) => TM.teamView({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/tareas$/, (m) => TM.tasksView({ pid: m[1] })], [/^#\/p\/([^/]+)\/tarea\/([^/]+)$/, (m) => TM.taskDetail({ pid: m[1], rid: m[2] })],
  [/^#\/p\/([^/]+)\/calendario$/, (m) => TM.calendarView({ pid: m[1] })], [/^#\/p\/([^/]+)\/alertas$/, (m) => TM.alertsView({ pid: m[1] })],
  [/^#\/p\/([^/]+)\/voz$/, (m) => TM.voiceView({ pid: m[1] })], [/^#\/p\/([^/]+)\/voz\/([^/]+)$/, (m) => TM.voiceDetail({ pid: m[1], rid: m[2] })],
  [/^#\/p\/([^/]+)\/inventario$/, (m) => INV.inventoryView({ pid: m[1] })], [/^#\/p\/([^/]+)\/insumo\/([^/]+)$/, (m) => INV.inputDetail({ pid: m[1], rid: m[2] })],
  [/^#\/p\/([^/]+)\/maquinaria$/, (m) => INV.machineryView({ pid: m[1] })], [/^#\/p\/([^/]+)\/maquina\/([^/]+)$/, (m) => INV.machineDetail({ pid: m[1], rid: m[2] })],
  [/^#\/p\/([^/]+)\/formularios$/, (m) => INV.formsView({ pid: m[1] })], [/^#\/p\/([^/]+)\/formulario\/([^/]+)$/, (m) => INV.formHome({ pid: m[1], rid: m[2] })],
  [/^#\/p\/([^/]+)\/formulario\/([^/]+)\/editar$/, (m) => INV.formEdit({ pid: m[1], rid: m[2] })], [/^#\/p\/([^/]+)\/respuesta\/([^/]+)$/, (m) => INV.formFill({ pid: m[1], rid: m[2] })],
  [/^#\/perfil$/, profile], [/^#\/admin$/, adminView], [/^#\/mensajes$/, inboxView], [/^#\/instalar$/, installView], [/^#\/acerca$/, aboutView],
];

let cleanup = null, rendering = false, pendingRender = false, lastHash = null;
async function render() {
  if (rendering) { pendingRender = true; return; }
  rendering = true;
  try {
    if (!session.loggedIn && !/^#\/ver\//.test(location.hash)) return renderWelcome();
    const h = location.hash || '#/';
    const pm = h.match(/^#\/p\/([^/]+)/); if (pm) kv.set('lastProject', pm[1]);
    const r = routes.find(([re]) => re.test(h));
    const blk = access.blocked();
    const view = blk && !/^#\/(perfil|acerca)$/.test(h) ? blockedView(blk) : !allowed(h) ? lockedView(featureFor(h)) : r ? await r[1](h.match(r[0])) : { title: 'No encontrado', html: empty('Página no encontrada.') };
    if (typeof cleanup === 'function') { try { cleanup(); } catch {} } cleanup = null;
    // al cambiar de pantalla (Atrás o gesto de volver) se cierran las ventanas abiertas de la anterior
    if (h !== lastHash) document.querySelectorAll('body > .modal').forEach((m) => m.remove()); lastHash = h;
    // contenedor nuevo en cada pantalla: así no se acumulan los eventos de pantallas anteriores
    const main = freshMain();
    $('#title').textContent = view.title || APP.name; document.title = view.title || APP.name;
    // botón ‹ Atrás en toda pantalla que no sea una pestaña principal
    const isTab = !view.back && /^#\/?$|^#\/(mapa|t|perfil|proyectos)$|^#\/b\/\d$/.test(h);
    $('#back').hidden = isTab; $('#back').href = view.back || (h.match(/^#\/p\/([^/]+)\//) ? `#/p/${h.split('/')[2]}` : h.startsWith('#/t/') ? '#/t' : '#/');
    document.body.classList.toggle('fullview', !!view.full);
    main.innerHTML = view.html; main.scrollTop = 0; if (!view.keepScroll) window.scrollTo(0, 0);
    const c = view.mount?.(main); cleanup = c instanceof Promise ? null : c; if (c instanceof Promise) c.then((f) => (cleanup = f));
    document.querySelectorAll('.nav a').forEach((a) => a.classList.toggle('on', h === a.getAttribute('href') || (a.dataset.match && new RegExp(a.dataset.match).test(h))));
    document.querySelectorAll('.topicons a').forEach((a) => a.classList.toggle('on', new RegExp(a.dataset.top).test(h)));
    updateSyncBadge();
  } catch (e) { console.error(e); $('#main').innerHTML = `<div class="panel"><p class="red">Error: ${esc(e.message)}</p></div>`; }
  finally { rendering = false; if (pendingRender) { pendingRender = false; render(); } }
}

// ---------- funciones que solo existen en la app nativa ----------
const NATIVE = {
  arbol: ['📱', 'Medir árbol con LiDAR', 'Mide DAP y altura con el sensor LiDAR del iPhone.', (pid) => card(`#/p/${pid}/l/tree`, '🌳', 'Registrar el árbol a mano', 'DAP con cinta y altura con el clinómetro')],
  acopio: ['⛰️', 'Acopio con LiDAR', 'Escanea el montón con el LiDAR y calcula el volumen.', (pid) => card(`#/p/${pid}/l/stockpile`, '⛰️', 'Calcular el acopio a mano', 'Cono o prisma con radio y altura')],
  seccion: ['🌊', 'Sección de canal con LiDAR', 'Levanta el perfil del canal con el LiDAR.', (pid) => card(`#/p/${pid}/l/section`, '🌊', 'Registrar la sección a mano', 'Tirante, pendiente y n de Manning')],
  escaner: ['🧊', 'Escáner 3D (malla PLY)', 'Escanea el entorno con el LiDAR y guarda la malla.', (pid) => card(`#/p/${pid}/l/scan`, '☁️', 'Ver o importar un PLY', 'Del escáner de la app, Polycam o Scaniverse')],
  ia: ['🤖', 'Diagnóstico de enfermedades con IA', 'Reconoce la enfermedad en la foto con modelos Core ML.', (pid) => (pid ? card(`#/p/${pid}/l/crop`, '🌱', 'Registrar sanidad a mano', 'Foto con índices RGB, incidencia y severidad') : '')],
  faceid: ['🔒', 'Bloqueo con Face ID', 'Protege la app con Face ID o el código del iPhone.', () => ''],
  ajustes: ['📱', 'Ajustes del iPhone', 'Face ID, valores por defecto de árboles y modelos de IA.', () => ''],
};
async function nativeOnly(key, pid) {
  const [ic, t, what, alt] = NATIVE[key] || ['📱', 'Función de la app nativa', '', () => ''];
  const a = alt(pid);
  if (inApp()) {
    // dentro de la app nativa: se abre la pantalla nativa (LiDAR, IA, Face ID) por el puente
    const open = () => callNative({ type: 'open', key, pid: pid || '', projectName: pid ? get(pid)?.name || '' : '' });
    return {
      title: t, back: pid ? `#/p/${pid}` : '#/perfil',
      html: `<div class="panel nativeonly"><div class="big">${ic}</div><h3>${esc(t)}</h3><p>${esc(what)}</p><button class="btn primary wide" data-open>Abrir</button><p class="muted">Lo que guardes ahí aparece aquí al sincronizar.</p></div>`,
      // se abre la pantalla nativa y la web vuelve atrás: al cerrarla quedas donde estabas
      mount(root) { on(root, '[data-open]', 'click', open); if (open()) setTimeout(() => history.back(), 250); },
    };
  }
  return {
    title: t, back: pid ? `#/p/${pid}` : '#/perfil',
    html: `<div class="panel nativeonly"><div class="big">${ic}</div><h3>No disponible en la versión web</h3><p>${esc(what)}</p><p class="muted">Esta función solo funciona en la app nativa <b>Lumetra LiDAR</b> del iPhone, porque Safari y Chrome no dejan que una página use el sensor LiDAR, Face ID ni modelos Core ML. En la app la encuentras en el mismo sitio.</p></div>${a ? `<h2>Mientras tanto, en la web</h2><div class="cards menu">${a}</div>` : ''}`,
  };
}

// ---------- planes: función no incluida o acceso vencido ----------
function lockedView(f) {
  const F = FEATURES[f] || { name: 'Esta función', ic: '🔒' };
  return {
    title: F.name, back: '#/',
    html: `<div class="panel nativeonly"><div class="big">🔒</div><h3>${esc(F.name)}</h3><p>${access.info?.plan === 'pendiente' ? 'Tu cuenta está <b>pendiente de aprobación</b>: el administrador de Lumetra te asigna el plan y las funciones.' : `Esta función no está incluida en tu plan${access.info?.plan_name ? ` (<b>${esc(access.info.plan_name)}</b>)` : session.local ? ' sin cuenta' : ''}.`}</p>
<p class="muted">${session.local ? 'Crea una cuenta para ver los planes disponibles.' : 'Pídele al administrador de Lumetra que la active en tu cuenta.'} Tus datos siguen guardados en este dispositivo.</p>
${session.local ? '<button class="btn primary wide" data-login>Crear cuenta o ingresar</button>' : '<button class="btn wide" data-chk>Ya me la activaron: actualizar</button>'}</div>`,
    mount(root) {
      on(root, '[data-login]', 'click', () => { logout(); render(); });
      on(root, '[data-chk]', 'click', async () => { try { await refreshAccess(); toast(allowed(location.hash) ? 'Función activada' : 'Aún no está activada'); render(); } catch (e) { toast(e.message); } });
    },
  };
}
function blockedView(why) {
  const a = access.info;
  return {
    title: 'Acceso ' + (why === 'vencida' ? 'vencido' : 'restringido'),
    html: `<div class="panel nativeonly"><div class="big">⏳</div><h3>${why === 'vencida' ? `Tu acceso a Lumetra venció el ${dateTimeStr(a?.expires_at)}` : 'Tu cuenta está restringida'}</h3>
<p>Tus datos no se borran: quedan guardados en este dispositivo y en la nube. Para seguir usando la app, comunícate con el administrador de Lumetra.</p>
<div class="btns"><button class="btn primary" data-chk>Ya me renovaron: actualizar</button><a class="btn" href="#/perfil">Perfil y copia de seguridad</a></div></div>`,
    mount(root) { on(root, '[data-chk]', 'click', async () => { try { await refreshAccess(); toast(access.blocked() ? 'El acceso sigue sin renovarse' : 'Acceso renovado'); render(); } catch (e) { toast(e.message); } }); },
  };
}

// ---------- bienvenida / ingreso ----------
const freshMain = () => { const old = $('#main'), m = old.cloneNode(false); old.replaceWith(m); return m; };
function renderWelcome() {
  document.body.classList.add('welcome');
  freshMain().innerHTML = `<div class="hero"><img src="icons/logo.png" alt="" class="logo"><h1>${APP.name}</h1><p>${APP.tagline}</p><small>por ${APP.creator}</small></div>
<div class="panel auth"><div class="seg"><button class="on" data-m="in">Ingresar</button><button data-m="up">Crear cuenta</button></div>
<form data-f><label class="fld" data-name hidden><span>Nombre</span><input name="name" autocomplete="name"></label><label class="fld"><span>Correo</span><input name="email" type="email" autocomplete="email" required></label><label class="fld"><span>Contraseña</span><input name="password" type="password" autocomplete="current-password" required></label>
<button class="btn primary wide" type="submit" data-go>Ingresar</button></form>
<p class="muted"><a href="#" data-reset>¿Olvidaste la contraseña?</a></p>${cfg.ok ? '' : '<p class="orange">La nube aún no está conectada. Puedes usar la app sin cuenta y conectarla luego en Perfil → Conexiones.</p>'}
${kv.get('appcfg')?.modo_sin_cuenta === false ? '' : '<button class="btn ghost wide" data-local>Usar sin cuenta (solo en este dispositivo)</button>'}<button class="btn ghost wide" data-conn>Conectar la nube (Supabase)</button></div>`;
  let mode = 'in'; const root = $('#main');
  if (cfg.ok && navigator.onLine && !renderWelcome.cfgLoaded) { renderWelcome.cfgLoaded = true; admin.config().then((c) => { const was = kv.get('appcfg')?.modo_sin_cuenta; kv.set('appcfg', c); if (was !== c.modo_sin_cuenta && document.body.classList.contains('welcome')) renderWelcome(); }).catch(() => {}); }
  on(root, '[data-m]', 'click', (e, t) => { mode = t.dataset.m; root.querySelectorAll('[data-m]').forEach((b) => b.classList.toggle('on', b === t)); root.querySelector('[data-name]').hidden = mode === 'in'; root.querySelector('[data-go]').textContent = mode === 'in' ? 'Ingresar' : 'Crear cuenta'; });
  root.querySelector('[data-f]').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = new FormData(e.target), b = root.querySelector('[data-go]'); b.disabled = true;
    try {
      if (mode === 'in') await login(f.get('email'), f.get('password'));
      else { const msg = await register(f.get('name'), f.get('email'), f.get('password')); if (msg) { toast(msg, 6000); b.disabled = false; return; } }
      document.body.classList.remove('welcome'); toast('Bienvenido'); sync().catch(() => {}); location.hash = '#/'; render();
    } catch (err) { toast(err.message, 5000); } finally { b.disabled = false; }
  });
  on(root, '[data-reset]', 'click', async (e) => { e.preventDefault(); const em = root.querySelector('[name=email]').value; if (!em) return toast('Escribe tu correo arriba.'); try { await resetPassword(em); toast('Te enviamos un correo para cambiar la contraseña.', 5000); } catch (err) { toast(err.message); } });
  on(root, '[data-local]', 'click', () => { useLocally(); document.body.classList.remove('welcome'); render(); });
  on(root, '[data-conn]', 'click', () => connectionsDialog(() => renderWelcome()));
}

// ---------- inicio: tablero del proyecto activo ----------
async function dashboard() {
  const ps = list('project').sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  if (!ps.length) return home();
  const last = kv.get('lastProject'), p = ps.find((x) => x.id === last) || ps[0];
  const v = await P.projectHome({ pid: p.id, dashboard: true });
  const msg = kv.get('globalMsg'), u = session.user;
  v.html = `${msg ? `<div class="banner">📢 ${esc(msg)}</div>` : ''}${statusBanners()}<p class="hello">Hola${u?.name && !session.local ? ', ' + esc(u.name.split(' ')[0]) : ''} 👋</p>` + v.html;
  return v;
}

function statusBanners() {
  const a = access.info; let h = '';
  if (a?.plan === 'pendiente' && a.role !== 'admin') h += '<div class="banner">⏳ Tu cuenta está pendiente de aprobación. Puedes registrar datos; el administrador de Lumetra activa tu plan.</div>';
  const d = access.daysLeft(); if (d !== null && d > 0 && d <= 5) h += `<div class="banner">⏳ Tu acceso vence en ${d} día${d === 1 ? '' : 's'}.</div>`;
  const um = session.local ? 0 : inbox.unread();
  if (um) h += `<a class="banner" href="#/mensajes">✉️ Tienes ${um} mensaje${um === 1 ? '' : 's'} nuevo${um === 1 ? '' : 's'} de Lumetra →</a>`;
  const n = session.isAdmin ? kv.get('pendingAccounts') || 0 : 0;
  if (n) h += `<a class="banner" href="#/admin">🛡️ ${n} cuenta${n === 1 ? '' : 's'} nueva${n === 1 ? '' : 's'} por aprobar →</a>`;
  return h;
}
/** Cuentas por aprobar (solo admin). Si aparecen nuevas con la app abierta, avisa con notificación del sistema. */
async function countPending() {
  if (!session.isAdmin || !navigator.onLine) return;
  try {
    const pend = (await admin.accounts()).filter((u) => u.role !== 'admin' && u.plan === 'pendiente');
    const seen = new Set(kv.get('pendingSeen', [])), fresh = pend.filter((u) => !seen.has(u.id));
    kv.set('pendingAccounts', pend.length); kv.set('pendingSeen', pend.map((u) => u.id));
    if (!fresh.length) return;
    const body = `${fresh.map((u) => u.name || u.email).slice(0, 3).join(', ')}${fresh.length > 3 ? ` y ${fresh.length - 3} más` : ''}: ${fresh.length === 1 ? 'cuenta nueva' : 'cuentas nuevas'} por aprobar.`;
    if (inApp() && callNative({ type: 'notify', title: 'Lumetra', body })) return;
    if (window.Notification?.permission === 'granted') { navigator.serviceWorker?.ready.then((r) => r.showNotification('Lumetra', { body, icon: 'icons/icon-192.png', tag: 'lumetra-cuentas', data: { url: './#/admin' } })).catch(() => new Notification('Lumetra', { body })); return; }
    toast('🛡️ ' + body, 6000);
  } catch {}
}

/** Mensajes del administrador: guarda el buzón y avisa con notificación si llegó uno nuevo con la app abierta. */
async function countUnread() {
  if (session.local || !session.loggedIn || !navigator.onLine) return;
  try {
    const ms = await inbox.list(), seen = new Set(kv.get('msgSeen', [])), fresh = ms.filter((m) => !m.leido && !seen.has(m.id));
    kv.set('msgSeen', ms.map((m) => m.id));
    if (!fresh.length || !kv.get('msgSeenInit')) { kv.set('msgSeenInit', true); return; }
    const title = fresh.length === 1 ? fresh[0].title : `${fresh.length} mensajes nuevos`, body = fresh.length === 1 ? fresh[0].body.slice(0, 140) : fresh.map((m) => m.title).slice(0, 3).join(' · ');
    if (inApp() && callNative({ type: 'notify', title: 'Lumetra · ' + title, body })) return;
    if (window.Notification?.permission === 'granted') { navigator.serviceWorker?.ready.then((r) => r.showNotification('Lumetra · ' + title, { body, icon: 'icons/icon-192.png', tag: 'lumetra-mensajes', data: { url: './#/mensajes' } })).catch(() => {}); return; }
    toast('✉️ ' + title, 6000);
  } catch {}
}

async function inboxView() {
  if (session.local) return { title: 'Mensajes', back: '#/perfil', html: empty('Los mensajes de Lumetra llegan a las cuentas. Crea una cuenta o ingresa.') };
  let ms = inbox.cached(), err = '';
  try { ms = await inbox.list(); } catch (e) { err = navigator.onLine ? e.message : 'Sin internet: se muestran los mensajes guardados.'; }
  const canPush = push.supported(), on_ = canPush ? await push.active() : false;
  return {
    title: 'Mensajes', back: '#/perfil',
    html: `${err ? `<p class="muted">${esc(err)}</p>` : ''}
<div class="panel"><p class="muted">Avisos del administrador de Lumetra: para todos, para tu plan o solo para ti.</p>${canPush ? `<button class="btn ${on_ ? '' : 'primary'}" data-pushme="${on_ ? 0 : 1}">${on_ ? '🔕 Desactivar avisos en este dispositivo' : '🔔 Recibir avisos aunque la app esté cerrada'}</button>` : inApp() ? '<p class="muted">En la app del iPhone los mensajes llegan al abrirla. Para recibirlos con la app cerrada, usa Lumetra instalada desde Safari («Agregar a inicio»).</p>' : ''}</div>
<div class="msgs">${ms.length ? ms.map((m) => `<details class="msg${m.leido ? '' : ' new'}" data-id="${esc(m.id)}"><summary><b>${m.leido ? '' : '● '}${esc(m.title)}</b><small class="muted"> · ${dateTimeStr(m.created_at)} · ${m.audience === 'cuenta' ? 'para ti' : m.audience === 'plan' ? 'tu plan' : 'todos'}</small></summary><p>${esc(m.body).replace(/\n/g, '<br>')}</p></details>`).join('') : empty('No tienes mensajes.')}</div>`,
    mount(root) {
      root.querySelectorAll('details.msg').forEach((d) => d.addEventListener('toggle', async () => {
        if (!d.open || !d.classList.contains('new')) return;
        d.classList.remove('new'); const b = d.querySelector('summary b'); b.textContent = b.textContent.replace(/^● /, '');
        try { await inbox.read(d.dataset.id); } catch {}
      }));
      on(root, '[data-pushme]', 'click', async (e, t) => { try { if (t.dataset.pushme === '1') { await push.enable(); toast('Avisos activados'); } else { await push.disable(); toast('Avisos desactivados'); } render(); } catch (err2) { toast(err2.message, 6000); } });
    },
  };
}

// ---------- lista de proyectos ----------
async function home() {
  const projects = list('project').sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  const msg = kv.get('globalMsg'); const u = session.user;
  return {
    title: 'Proyectos', back: projects.length ? '#/' : '',
    html: `${msg ? `<div class="banner">📢 ${esc(msg)}</div>` : ''}${statusBanners()}<p class="hello">Hola${u?.name && !session.local ? ', ' + esc(u.name.split(' ')[0]) : ''} 👋</p>
<div class="toolbar"><button class="btn primary" data-new>＋ Nuevo proyecto</button>${!session.local ? '<button class="btn" data-sync>⟳ Sincronizar</button>' : ''}</div>
<div class="cards">${projects.length ? projects.map((p) => { const a = evaluate(p.id), crit = a.filter((x) => x.priority === 0).length; return card(`#/p/${p.id}`, '📁', p.name || 'Sin nombre', `${esc(p.location || '')} · ${list('tree', p.id).length} árboles · ${list('lot', p.id).length} lotes`, crit ? String(crit) : ''); }).join('') : empty('Crea tu primer proyecto (finca, tesis o cliente) para empezar.')}</div>`,
    mount(root) {
      on(root, '[data-new]', 'click', () => { const p = defaults('project'); p._new = true; P.editDialog('project', p, (r) => (location.hash = `#/p/${r.id}`)); });
      on(root, '[data-sync]', 'click', doSync);
    },
  };
}

async function doSync() { if (!navigator.onLine) return toast('Sin internet. Se sincroniza solo cuando vuelva la conexión.'); toast('Sincronizando…'); try { await sync(); toast(syncState.log[0] || 'Listo'); loadGlobalMsg(); refreshAccess().then(countUnread).then(() => render()).catch(() => {}); } catch (e) { toast(e.message, 5000); } }

// ---------- perfil ----------
function planInfo() {
  const a = access.info; if (!a || session.local) return '';
  const d = access.daysLeft(), tr = a.trial_until ? Math.ceil((new Date(a.trial_until) - Date.now()) / 864e5) : null;
  return `<p class="muted">Plan <b>${esc(a.plan_name || a.plan || '—')}</b>${tr !== null ? ` · prueba: ${tr} días` : ''}${d !== null ? ` · ${d > 0 ? `acceso hasta ${dateTimeStr(a.expires_at)} (${d} días)` : '<span class="red">acceso vencido</span>'}` : ''}${a.role !== 'admin' && access.has('satelite') ? ` · imágenes satelitales este mes: ${fmt0(a.sat_usado)} de ${fmt0(a.sat_mes)}` : ''}</p>`;
}
async function profile() {
  const u = session.user, p = session.profile, n = pending().length, last = kv.get('lastSync');
  return {
    title: 'Perfil',
    html: `<div class="panel"><h3>${esc(u?.name || 'Usuario')}</h3><p class="muted">${session.local ? 'Modo sin cuenta: los datos solo están en este dispositivo.' : esc(u?.email)} ${p?.role === 'admin' ? '<span class="tag">Administrador</span>' : ''}</p>
${session.local ? '<button class="btn primary" data-login>Crear cuenta o ingresar</button>' : ''}${planInfo()}</div>
${!session.local ? `<div class="panel"><h3>Nube</h3><p>${n ? `<b>${n}</b> registros sin respaldar` : '✅ Todo respaldado'} · Última sincronización: ${dateTimeStr(last)}</p><button class="btn primary" data-sync>⟳ Sincronizar ahora</button><details><summary>Registro</summary><pre>${esc(syncState.log.join('\n') || '—')}</pre></details></div>` : ''}
<div class="cards menu">
${!session.local ? card('#/mensajes', '✉️', 'Mensajes', 'Avisos del administrador de Lumetra', inbox.unread() ? String(inbox.unread()) : '') : ''}
${session.isAdmin ? card('#/admin', '🛡️', 'Administración de cuentas', 'Planes, funciones, acceso temporal, restringir o eliminar', kv.get('pendingAccounts') ? String(kv.get('pendingAccounts')) : '') : ''}
${inApp() ? card('#/nativa/ajustes', '📱', 'Face ID y ajustes del iPhone', 'Bloqueo, valores por defecto de árboles y modelos de IA') : card('#/nativa/faceid', '🔒', 'Bloquear la app con Face ID', '', 'App')}
${card('#/dispositivos', '🛰️', 'Dispositivos', 'RTK/GNSS por Bluetooth, NTRIP, balizas, básculas, estaciones y sondas')}
<button class="card" data-conn><span class="ic">🔌</span><span class="tx"><b>Conexiones</b><small>Supabase ${cfg.ok ? '✅' : '❌'} · Satélite ${cfg.cdseId ? '✅ cuenta propia' : useServer() ? '✅ cuenta de Lumetra' : '✅ fuente gratuita'}</small></span></button>
${!session.local ? '<button class="card" data-pass><span class="ic">🔑</span><span class="tx"><b>Cambiar contraseña</b></span></button>' : ''}
<button class="card" data-backup><span class="ic">💾</span><span class="tx"><b>Copia de seguridad</b><small>Descargar todos los datos (JSON) o restaurar</small></span></button>
${card('#/marca', '🏷️', 'Logo y firma de los informes', 'Empresa, responsable, matrícula y color')}
${inApp() ? '' : card('#/instalar', '📲', 'Instalar en iPhone y PC')}
${card('#/acerca', 'ℹ️', 'Acerca de Lumetra', 'Versión ' + APP.version)}
</div><button class="btn danger ghost wide" data-out>${session.local ? 'Salir del modo sin cuenta' : 'Cerrar sesión'}</button>`,
    mount(root) {
      on(root, '[data-sync]', 'click', doSync);
      on(root, '[data-login]', 'click', () => { logout(); render(); });
      on(root, '[data-conn]', 'click', () => connectionsDialog(() => render()));
      on(root, '[data-pass]', 'click', () => modal(`<h2>Cambiar contraseña</h2><label class="fld"><span>Nueva contraseña (8+ con letras y números)</span><input type="password" data-p></label><div class="btns"><button class="btn primary" data-ok>Guardar</button></div>`, { onOpen(s, close) { on(s, '[data-ok]', 'click', async () => { try { await changePassword(s.querySelector('[data-p]').value); toast('Contraseña actualizada'); close(); } catch (e) { toast(e.message); } }); } }));
      on(root, '[data-backup]', 'click', () => modal(`<h2>Copia de seguridad</h2><p class="muted">Descarga todos tus registros en un archivo JSON (fotos y nubes aparte) o restaura uno. Al restaurar gana la versión más reciente de cada registro.</p><div class="btns"><button class="btn primary" data-dl>Descargar copia</button><button class="btn" data-rs>Restaurar copia</button></div>`, {
        onOpen(s, close) {
          on(s, '[data-dl]', 'click', () => download(`lumetra_copia_${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ app: 'Lumetra', version: APP.version, date: new Date().toISOString(), records: [...recs.values()] }), 'application/json'));
          on(s, '[data-rs]', 'click', async () => { const [f] = await pickFiles('.json'); if (!f) return; try { const d = JSON.parse(await f.text()); let n = 0; for (const r of d.records || []) { const ok = await ingest({ ...r }); if (ok) { n++; await save(get(r.id), { silent: true }); } } emitChange(); toast(`Restaurados ${n} registros`); close(); } catch (e) { toast('Archivo no válido: ' + e.message); } });
        },
      }));
      on(root, '[data-out]', 'click', async () => {
        const n = pending().length;
        if (n && !session.local && !(await confirmBox(`Hay ${n} registros sin respaldar. Si cierras sesión se pueden perder. ¿Cerrar igual?`, 'Cerrar sesión'))) return;
        logout(); location.hash = '#/'; render();
      });
    },
  };
}

function connectionsDialog(after) {
  const f = [{ k: 'url', l: 'Supabase · Project URL' }, { k: 'key', l: 'Supabase · anon public key' }, { k: 'cid', l: 'Copernicus propio · Client ID (opcional)' }, { k: 'cs', l: 'Copernicus propio · Client secret (opcional)' }];
  const rec = { url: cfg.url, key: cfg.key, cid: cfg.cdseId, cs: cfg.cdseSecret };
  modal(`<h2>Conexiones</h2><p class="muted">Supabase guarda cuentas y datos (gratis). Lo normal es que ya vengan configuradas al publicar la app; aquí puedes cambiarlas. Las imágenes Sentinel-2 se piden con la cuenta de Lumetra desde el servidor; solo si quieres usar tu propia cuenta de Copernicus pon aquí sus claves (quedan solo en este dispositivo).</p><form class="frm">${form(f, rec)}</form><p data-t></p><div class="btns"><button class="btn" data-test>Probar conexión</button><button class="btn primary" data-ok>Guardar</button></div>`, {
    onOpen(s, close) {
      const store = () => { read(s, f, rec); kv.set('cfg_supabaseURL', rec.url.replace(/\/+$/, '')); kv.set('cfg_supabaseAnonKey', rec.key); kv.set('cfg_cdseClientID', rec.cid); kv.set('cfg_cdseClientSecret', rec.cs); };
      on(s, '[data-test]', 'click', async () => { store(); s.querySelector('[data-t]').textContent = 'Probando…'; s.querySelector('[data-t]').textContent = await testConnection(); });
      on(s, '[data-ok]', 'click', () => { store(); toast('Conexiones guardadas'); close(); after?.(); });
    },
  });
}

// ---------- administración ----------
// Solo el dueño (primera cuenta). El servidor vuelve a verificarlo en cada función admin_*.
const b64rand = () => { const a = crypto.getRandomValues(new Uint8Array(24)); return btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const isoDate = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
async function adminView() {
  if (!session.isAdmin) return { title: 'Administración', back: '#/perfil', html: empty('Solo el administrador puede ver esta sección.') };
  return {
    title: 'Administración', back: '#/perfil',
    html: `<div class="panel"><h3>Configuración global</h3><label class="row check"><input type="checkbox" data-open> Registros de cuentas nuevas abiertos</label>
<label class="row check"><input type="checkbox" data-local> Permitir usar la app sin cuenta (solo funciones del plan Gratis)</label>
<div class="acct grid2"><label class="fld"><span>Plan de las cuentas nuevas</span><select data-newplan></select></label><label class="fld"><span>Días de prueba con plan Completo</span><input type="number" min="0" max="90" data-trial></label></div>
<label class="fld"><span>Tope mensual de imágenes satelitales del negocio (Copernicus gratis da 10 000 solicitudes/mes)</span><input type="number" min="0" data-tope></label>
<button class="btn" data-savecfg>Guardar configuración</button>
<label class="fld"><span>Mensaje para todos los usuarios (vacío = ninguno)</span><textarea rows="2" data-msg></textarea></label><button class="btn" data-pub>Publicar mensaje</button></div>
<div class="panel"><h3>✉️ Mensajes a usuarios</h3><p class="muted">Llegan como aviso al teléfono y quedan en el buzón de cada cuenta (con leído). El mensaje fijo de arriba sigue apareciendo en el inicio.</p>
<div class="acct grid2"><label class="fld"><span>Para</span><select data-aud><option value="todos">Todas las cuentas (general)</option><option value="plan">Las cuentas de un plan</option><option value="cuenta">Una cuenta (individual)</option></select></label>
<label class="fld" data-audplan hidden><span>Plan</span><select data-mplan></select></label><label class="fld" data-audacct hidden><span>Cuenta</span><select data-macct></select></label></div>
<label class="fld"><span>Título</span><input maxlength="120" data-mt></label><label class="fld"><span>Mensaje</span><textarea rows="3" maxlength="2000" data-mb></textarea></label>
<button class="btn primary" data-msend>Enviar mensaje</button><details><summary>Mensajes enviados</summary><div data-msent><p class="muted">Cargando…</p></div></details></div>
<div class="panel"><h3>Servicios del negocio</h3><div data-svc><p class="muted">Cargando…</p></div></div>
<div class="panel"><h3>🔔 Avisos de cuentas nuevas</h3><div data-push><p class="muted">Cargando…</p></div></div>
<div class="panel"><h3>Planes</h3><div data-plans><p class="muted">Cargando…</p></div><button class="btn" data-newp>＋ Nuevo plan</button></div>
<div class="panel" data-pendp hidden><h3>⏳ Cuentas nuevas por aprobar</h3><p class="muted">Ninguna cuenta nueva recibe plan sola: elige el plan de cada una (luego puedes ajustar funciones y vencimiento).</p><div data-pend></div></div>
<div class="panel"><h3>Cuentas</h3><input type="search" placeholder="Buscar por nombre o correo" data-q><div data-users><p class="muted">Cargando…</p></div></div>`,
    async mount(root) {
      let cfgv = {}, plans = [], accts = [], modern = true;
      const $r = (q) => root.querySelector(q);
      try {
        cfgv = await admin.config();
        $r('[data-open]').checked = cfgv.registros_abiertos !== false; $r('[data-msg]').value = cfgv.mensaje_global || '';
        $r('[data-local]').checked = cfgv.modo_sin_cuenta !== false; $r('[data-trial]').value = cfgv.dias_prueba ?? 0; $r('[data-tope]').value = cfgv.tope_sat_mes_negocio ?? 9000;
      } catch (e) { toast(e.message); }
      on(root, '[data-open]', 'change', async (e, t) => { try { await admin.setConfig('registros_abiertos', t.checked); toast(t.checked ? 'Registros abiertos' : 'Registros cerrados'); } catch (err) { toast(err.message); } });
      on(root, '[data-pub]', 'click', async () => { try { await admin.setConfig('mensaje_global', $r('[data-msg]').value.trim()); toast('Mensaje publicado'); loadGlobalMsg(); } catch (err) { toast(err.message); } });
      on(root, '[data-savecfg]', 'click', async () => {
        try {
          await admin.setConfig('modo_sin_cuenta', $r('[data-local]').checked);
          await admin.setConfig('plan_nuevas_cuentas', $r('[data-newplan]').value);
          await admin.setConfig('dias_prueba', Math.max(0, Math.round(+$r('[data-trial]').value || 0)));
          await admin.setConfig('tope_sat_mes_negocio', Math.max(0, Math.round(+$r('[data-tope]').value || 0)));
          toast('Configuración guardada'); loadGlobalMsg();
        } catch (err) { toast(err.message); }
      });
      const featBoxes = (sel, name) => `<div class="feats">${FEATURE_KEYS.map((k) => `<label><input type="checkbox" name="${name}" value="${k}" ${sel.includes(k) ? 'checked' : ''}> ${FEATURES[k].ic} ${esc(FEATURES[k].name.split(' (')[0])}</label>`).join('')}</div>`;
      const checked = (s, name) => [...s.querySelectorAll(`input[name=${name}]:checked`)].map((i) => i.value);
      const services = async () => {
        let st = null, us = [];
        try { st = await admin.serviceStatus(); } catch {}
        try { us = await admin.usage(3); } catch {}
        const m = new Date().toISOString().slice(0, 7), now = us.filter((u) => u.service === 'sat' && String(u.month).startsWith(m))[0];
        $r('[data-svc]').innerHTML = `<p>🛰️ Copernicus (cuenta general del negocio): ${st?.sat ? '✅ configurado en el servidor' : st ? '❌ faltan los secretos CDSE_CLIENT_ID y CDSE_CLIENT_SECRET' : '❌ función «servicios» sin publicar'}</p>
<p class="muted">Imágenes este mes: <b>${fmt0(now?.total || 0)}</b> de ${fmt0(cfgv.tope_sat_mes_negocio ?? 9000)} (tope) · ${fmt0(now?.cuentas || 0)} cuentas</p>${us.length ? `<details><summary>Últimos meses</summary><pre>${esc(us.map((u) => `${String(u.month).slice(0, 7)}  ${u.service}  ${u.total} (${u.cuentas} cuentas)`).join('\n'))}</pre></details>` : ''}`;
      };
      const renderPlans = () => {
        $r('[data-newplan]').innerHTML = plans.map((p) => `<option value="${esc(p.id)}" ${p.id === (cfgv.plan_nuevas_cuentas || 'gratis') ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
        $r('[data-plans]').innerHTML = plans.map((p) => `<div class="acct"><b>${esc(p.name)}</b> <small class="muted">(${esc(p.id)})</small><small> · ${p.features.length} funciones · ${fmt0(p.quotas?.sat_mes || 0)} imágenes/mes</small> <button class="btn ghost" data-ep="${esc(p.id)}">Editar</button></div>`).join('');
      };
      const planDialog = (p) => modal(`<h2>${p.id ? 'Plan ' + esc(p.name) : 'Nuevo plan'}</h2>
<div class="acct grid2"><label class="fld"><span>Identificador (minúsculas, sin espacios)</span><input data-id value="${esc(p.id || '')}" ${p.id ? 'readonly' : ''}></label><label class="fld"><span>Nombre</span><input data-nm value="${esc(p.name || '')}"></label></div>
<p><b>Funciones incluidas</b></p>${featBoxes(p.features || [], 'pf')}
<div class="acct grid2"><label class="fld"><span>Imágenes satelitales por mes</span><input type="number" min="0" data-sat value="${p.quotas?.sat_mes ?? 0}"></label><label class="fld"><span>Orden</span><input type="number" data-sort value="${p.sort ?? plans.length + 1}"></label></div>
<p class="muted">Lo de proyectos, lotes, registros, fotos, notas, mapas y herramientas básicas está en todos los planes.</p><div class="btns"><button class="btn primary" data-ok>Guardar plan</button></div>`, {
        onOpen(s, close) {
          on(s, '[data-ok]', 'click', async () => {
            const np = { id: s.querySelector('[data-id]').value.trim().toLowerCase(), name: s.querySelector('[data-nm]').value.trim(), features: checked(s, 'pf'), quotas: { ...(p.quotas || {}), sat_mes: Math.max(0, Math.round(+s.querySelector('[data-sat]').value || 0)) }, sort: +s.querySelector('[data-sort]').value || 0 };
            if (!np.id || !np.name) return toast('Pon identificador y nombre');
            try { await admin.savePlan(np); toast('Plan guardado'); close(); await loadPlans(); loadAccounts(); } catch (err) { toast(err.message); }
          });
        },
      });
      on(root, '[data-ep]', 'click', (e, t) => planDialog(plans.find((p) => p.id === t.dataset.ep)));
      on(root, '[data-newp]', 'click', () => planDialog({ features: [], quotas: { sat_mes: 0 } }));
      const loadPlans = async () => { try { plans = await admin.plans(); renderPlans(); } catch { modern = false; $r('[data-plans]').innerHTML = '<p class="orange">Falta correr la migración de cuentas (supabase/migracion_cuentas.sql) para tener planes, funciones por cuenta y acceso temporal.</p>'; } };
      const me = session.user?.id;
      const row = (u) => {
        const exp = u.expires_at ? new Date(u.expires_at) : null, vencida = exp && exp < new Date();
        const pl = plans.find((p) => p.id === u.plan_efectivo);
        return `<div class="acct"><b>${esc(u.name || u.email)} ${u.role === 'admin' ? '<span class="tag">dueño · admin</span>' : ''} ${u.status === 'suspended' ? '<span class="tag red">restringida</span>' : ''} ${vencida ? '<span class="tag red">vencida</span>' : ''}</b>
<small>${esc(u.email)} · ${fmt0(u.registros)} registros · creada ${dateTimeStr(u.created_at)} · última conexión ${dateTimeStr(u.last_seen)}</small>
${modern && u.role !== 'admin' ? `<small>Plan <b>${esc(pl?.name || u.plan_efectivo || u.plan || '—')}</b>${u.plan_efectivo !== u.plan ? ' (prueba)' : ''} · ${(u.features || []).length} funciones${(u.features_add || []).length ? ' · +' + u.features_add.length : ''}${(u.features_del || []).length ? ' · −' + u.features_del.length : ''} · acceso ${exp ? (vencida ? 'venció ' : 'hasta ') + dateTimeStr(u.expires_at) : 'sin vencimiento'} · satélite ${fmt0(u.sat_usado || 0)}/mes</small>` : ''}
${u.id !== me && u.role !== 'admin' ? `<div class="btns">${modern ? `<button class="btn" data-ed="${u.id}">Plan y funciones</button>` : ''}<button class="btn" data-st="${u.id}" data-s="${u.status === 'suspended' ? 0 : 1}">${u.status === 'suspended' ? 'Reactivar' : 'Restringir'}</button><button class="btn danger ghost" data-del="${u.id}" data-em="${esc(u.email)}">Eliminar</button></div>` : ''}</div>`;
      };
      const paintPending = () => {
        const pend = modern ? accts.filter((u) => u.role !== 'admin' && u.plan === 'pendiente') : [];
        kv.set('pendingAccounts', pend.length);
        $r('[data-pendp]').hidden = !pend.length;
        $r('[data-pend]').innerHTML = pend.map((u) => `<div class="acct"><b>${esc(u.name || u.email)}</b><small>${esc(u.email)} · creada ${dateTimeStr(u.created_at)}</small><div class="btns">${plans.filter((p) => p.id !== 'pendiente').map((p) => `<button class="btn" data-ap="${u.id}" data-plan="${esc(p.id)}">${esc(p.name)}</button>`).join('')}<button class="btn ghost" data-ed="${u.id}">Más opciones</button></div></div>`).join('');
      };
      on(root, '[data-ap]', 'click', async (e, t) => { try { await admin.updateAccount(t.dataset.ap, { new_plan: t.dataset.plan }); toast('Plan asignado'); loadAccounts(); } catch (err) { toast(err.message); } });
      const paint = () => { paintPending(); const q = ($r('[data-q]').value || '').toLowerCase(); $r('[data-users]').innerHTML = accts.filter((u) => !q || `${u.name} ${u.email}`.toLowerCase().includes(q)).map(row).join('') || empty('Sin cuentas'); };
      const loadAccounts = async () => {
        try { accts = modern ? await admin.accounts() : await admin.users(); }
        catch (e) { if (modern) { modern = false; return loadAccounts(); } $r('[data-users]').innerHTML = `<p class="red">${esc(e.message)}</p>`; return; }
        paint();
      };
      on(root, '[data-q]', 'input', paint);
      on(root, '[data-ed]', 'click', (e, t) => {
        const u = accts.find((x) => x.id === t.dataset.ed); if (!u) return;
        const base = () => plans.find((p) => p.id === s0.querySelector('[data-pl]').value)?.features || [];
        let s0;
        modal(`<h2>${esc(u.name || u.email)}</h2><p class="muted">${esc(u.email)}</p>
<label class="fld"><span>Plan</span><select data-pl>${plans.map((p) => `<option value="${esc(p.id)}" ${p.id === u.plan ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
<p><b>Funciones de esta cuenta</b> <small class="muted">(marca o desmarca para darle o quitarle algo aparte de su plan)</small></p><div data-fb>${featBoxes(u.features || [], 'af')}</div>
<div class="acct grid2"><label class="fld"><span>Imágenes satelitales por mes (vacío = las del plan)</span><input type="number" min="0" data-sat value="${u.quotas?.sat_mes ?? ''}"></label>
<label class="fld"><span>Acceso hasta (vacío = sin vencimiento)</span><input type="date" data-exp value="${isoDate(u.expires_at)}"></label></div>
<div class="btns"><button class="btn ghost" data-add="7">+7 días</button><button class="btn ghost" data-add="30">+30 días</button><button class="btn ghost" data-add="365">+1 año</button><button class="btn ghost" data-add="0">Sin vencimiento</button></div>
<label class="fld"><span>Notas (pago, contacto…)</span><textarea rows="2" data-notes>${esc(u.notes || '')}</textarea></label>
<div class="btns"><button class="btn primary" data-ok>Guardar</button></div>`, {
          onOpen(s, close) {
            s0 = s;
            on(s, '[data-pl]', 'change', () => { s.querySelector('[data-fb]').innerHTML = featBoxes(base(), 'af'); });
            on(s, '[data-add]', 'click', (ev, b) => {
              const n = +b.dataset.add, inp = s.querySelector('[data-exp]');
              if (!n) { inp.value = ''; return; }
              const from = inp.value && new Date(inp.value) > new Date() ? new Date(inp.value) : new Date();
              inp.value = isoDate(new Date(from.getTime() + n * 864e5));
            });
            on(s, '[data-ok]', 'click', async () => {
              const want = checked(s, 'af'), pf = base();
              const ex = s.querySelector('[data-exp]').value, sat = s.querySelector('[data-sat]').value;
              const quotas = { ...(u.quotas || {}) }; if (sat === '') delete quotas.sat_mes; else quotas.sat_mes = Math.max(0, Math.round(+sat));
              const c = { new_plan: s.querySelector('[data-pl]').value, add_features: want.filter((f) => !pf.includes(f)), del_features: pf.filter((f) => !want.includes(f)),
                new_quotas: quotas, new_notes: s.querySelector('[data-notes]').value };
              // fin del día en hora de Colombia
              if (ex) c.new_expires_at = new Date(ex + 'T23:59:59-05:00').toISOString(); else c.clear_expiry = true;
              try { await admin.updateAccount(u.id, c); toast('Cuenta actualizada'); close(); loadAccounts(); } catch (err) { toast(err.message); }
            });
          },
        });
      });
      on(root, '[data-st]', 'click', async (e, t) => { try { await admin.setStatus(t.dataset.st, t.dataset.s === '1'); toast('Listo'); loadAccounts(); } catch (err) { toast(err.message); } });
      on(root, '[data-del]', 'click', async (e, t) => { if (!(await confirmBox(`¿Eliminar la cuenta ${t.dataset.em} con todos sus datos y archivos? No se puede deshacer.`))) return; try { await admin.remove(t.dataset.del); toast('Cuenta eliminada'); loadAccounts(); } catch (err) { toast(err.message); } });
      const pushPanel = async () => {
        const el = $r('[data-push]'), on_ = push.supported() ? await push.active() : false;
        el.innerHTML = `<p class="muted">Con la app abierta te avisa cada 10 minutos. Para que te llegue aunque la app esté cerrada, activa los avisos en el teléfono donde tengas Lumetra instalada desde Safari («Agregar a inicio») o en el PC.</p>
${cfgv.vapid_public ? '' : '<p class="orange">Falta configurar las claves de avisos (una sola vez).</p><button class="btn" data-genk>Generar claves de avisos</button>'}
${push.supported() ? `<button class="btn ${on_ ? '' : 'primary'}" data-pushon="${on_ ? 0 : 1}">${on_ ? 'Desactivar avisos en este dispositivo' : 'Activar avisos en este dispositivo'}</button>` : `<p class="muted">${inApp() ? 'Dentro de la app nativa los avisos llegan al abrirla (Apple solo permite avisos con la app cerrada a apps de pago en la App Store). Actívalos en la versión instalada desde Safari.' : 'Este navegador no admite avisos push.'}</p>`}`;
      };
      on(root, '[data-pushon]', 'click', async (e, t) => { try { if (t.dataset.pushon === '1') { await push.enable(); toast('Avisos activados en este dispositivo'); } else { await push.disable(); toast('Avisos desactivados'); } pushPanel(); } catch (err) { toast(err.message, 6000); } });
      on(root, '[data-genk]', 'click', async () => {
        try {
          const k = await push.generateKeys(), sec = b64rand();
          await admin.setConfig('vapid_public', k.publicKey); cfgv.vapid_public = k.publicKey;
          modal(`<h2>Claves de avisos</h2><p>Cópialas <b>ahora</b> en Supabase → Edge Functions → Secrets (no se vuelven a mostrar y no se guardan en ningún otro lado):</p>
<label class="fld"><span>VAPID_PUBLIC_KEY</span><input readonly value="${k.publicKey}"></label><label class="fld"><span>VAPID_PRIVATE_KEY</span><input readonly value="${k.privateKey}"></label><label class="fld"><span>AVISOS_SECRET (también va en la cabecera x-lumetra-aviso del webhook)</span><input readonly value="${sec}"></label>
<p class="muted">Ninguna de estas claves da acceso a tus datos ni a Copernicus; solo sirven para enviar los avisos.</p>`);
          pushPanel();
        } catch (err) { toast(err.message); }
      });
      const audSel = () => { const a = $r('[data-aud]').value; $r('[data-audplan]').hidden = a !== 'plan'; $r('[data-audacct]').hidden = a !== 'cuenta'; };
      const fillMsgTargets = () => {
        $r('[data-mplan]').innerHTML = plans.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
        $r('[data-macct]').innerHTML = accts.filter((u) => u.id !== me).map((u) => `<option value="${u.id}">${esc(u.name || u.email)} · ${esc(u.email)}</option>`).join('');
      };
      const loadSent = async () => {
        try { const ms = await admin.sentMessages(30); $r('[data-msent]').innerHTML = ms.length ? ms.map((m) => `<div class="acct"><b>${esc(m.title)}</b><br><small>${dateTimeStr(m.created_at)} · ${m.audience === 'todos' ? 'todas las cuentas' : m.audience === 'plan' ? 'plan ' + esc(plans.find((p) => p.id === m.plan)?.name || m.plan) : esc(m.target_email || 'una cuenta')} · leído por ${fmt0(m.leidos)}</small><br><small>${esc(m.body)}</small></div>`).join('') : '<p class="muted">Aún no has enviado mensajes.</p>'; }
        catch { $r('[data-msent]').innerHTML = '<p class="orange">Falta correr la migración (mensajes).</p>'; }
      };
      on(root, '[data-aud]', 'change', audSel);
      on(root, '[data-msend]', 'click', async () => {
        const aud = $r('[data-aud]').value, ttl = $r('[data-mt]').value.trim(), txt = $r('[data-mb]').value.trim();
        if (!ttl || !txt) return toast('Escribe título y mensaje');
        const pl = aud === 'plan' ? $r('[data-mplan]').value : null, tg = aud === 'cuenta' ? $r('[data-macct]').value : null;
        if (aud === 'cuenta' && !tg) return toast('Elige la cuenta');
        const who = aud === 'todos' ? 'todas las cuentas' : aud === 'plan' ? 'las cuentas del plan ' + (plans.find((p) => p.id === pl)?.name || pl) : (accts.find((u) => u.id === tg)?.email || 'esa cuenta');
        if (!(await confirmBox(`¿Enviar «${ttl}» a ${who}?`, 'Enviar'))) return;
        try { await admin.sendMessage(aud, ttl, txt, pl, tg); toast('Mensaje enviado'); $r('[data-mt]').value = ''; $r('[data-mb]').value = ''; loadSent(); } catch (err) { toast(err.message); }
      });
      await loadPlans(); services(); await loadAccounts(); pushPanel(); fillMsgTargets(); audSel(); loadSent();
    },
  };
}

async function installView() {
  return {
    title: 'Instalar', back: '#/perfil',
    html: `<div class="panel"><h3>📱 iPhone (Safari)</h3><ol><li>Abre esta página en <b>Safari</b>.</li><li>Toca el botón <b>Compartir</b> (cuadro con flecha).</li><li>Elige <b>Agregar a pantalla de inicio</b> → <b>Agregar</b>.</li><li>Abre Lumetra desde el ícono: funciona a pantalla completa y sin internet.</li></ol><p class="muted">En iOS 16.4 o superior también puedes instalarla desde Chrome o Edge con el mismo menú Compartir.</p></div>
<div class="panel"><h3>💻 PC (Chrome o Edge)</h3><ol><li>Abre esta página.</li><li>Toca el ícono <b>Instalar</b> en la barra de direcciones (o menú ⋮ → <b>Instalar Lumetra</b>).</li><li>Queda como programa en el menú Inicio, con su propia ventana.</li></ol></div>
<div class="panel"><h3>Datos</h3><p>Todo se guarda primero en el dispositivo y se respalda en tu nube privada de Supabase. Con la misma cuenta ves los mismos proyectos en el iPhone, el PC y la app iOS nativa.</p><p class="muted">Las mediciones con el sensor LiDAR y el diagnóstico de enfermedades con IA solo existen en la app iOS nativa, porque Safari no deja que una página use el LiDAR ni modelos Core ML.</p></div>
${installPrompt ? '<button class="btn primary wide" data-inst>Instalar ahora</button>' : ''}`,
    mount(root) { on(root, '[data-inst]', 'click', async () => { installPrompt.prompt(); installPrompt = null; }); },
  };
}

async function aboutView() {
  return {
    title: 'Acerca de', back: '#/perfil',
    html: `<div class="hero small"><img src="icons/logo.png" class="logo" alt=""><h1>${APP.name}</h1><p>${APP.tagline}</p><small>Versión web ${APP.version}</small></div>
<div class="panel"><p><b>${APP.creator}</b><br>${APP.role}<br>${APP.company}<br>${APP.place}</p></div>
<div class="panel"><h3>Fuentes técnicas</h3><ul class="muted"><li>Biomasa: Chave et al. (2014), Global Change Biology 20: 3177–3190.</li><li>Evapotranspiración y Kc: FAO-56 (Allen et al., 1998).</li><li>Clima: Open-Meteo. NDVI: Copernicus Sentinel-2 L2A (CDSE).</li><li>Hidráulica: ecuación de Manning (SI).</li><li>Coordenadas: MAGNA-SIRGAS Origen-Nacional, Resolución IGAC 471 de 2020.</li></ul></div>`,
  };
}

// ---------- arranque ----------
// Dentro de la app nativa (WKWebView) la web se abre con ?embed=1: sin pestañas propias ni service worker.
const EMBED = new URLSearchParams(location.search).has('embed');
const APPMODE = new URLSearchParams(location.search).has('app');
if (APPMODE) document.body.classList.add('inapp');
let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; });

function updateSyncBadge() {
  const n = pending().length, b = $('#syncb');
  b.hidden = session.local || !session.loggedIn;
  b.textContent = syncState.running ? '⟳' : n ? `☁︎ ${n}` : '☁︎ ✓';
  b.classList.toggle('warn', n > 0 && !syncState.running);
  b.title = n ? `${n} registros sin respaldar` : 'Todo respaldado';
}
async function loadGlobalMsg() { try { if (!cfg.ok) return; const c = await admin.config(); kv.set('globalMsg', c.mensaje_global || ''); kv.set('appcfg', c); } catch {} }

// cualquier fallo que no se mostró (por ejemplo al procesar una foto) se ve en pantalla en vez de quedar en silencio
window.addEventListener('unhandledrejection', (e) => { const m = e.reason?.message || String(e.reason || ''); if (m && !/abort|network|fetch|load failed/i.test(m)) toast('No se pudo completar: ' + m, 6000); });

async function start() {
  if (EMBED) document.body.classList.add('embed');
  if (APPMODE) document.body.classList.add('inapp');
  await openDB();
  $('#syncb').addEventListener('click', doSync);
  window.addEventListener('hashchange', render);
  let t; onChange(() => { updateSyncBadge(); clearTimeout(t); t = setTimeout(() => { if (!document.querySelector('.modal') && !document.activeElement?.matches('input,textarea,select') && !/\/e\/|\/lote\/|\/visor|\/t\/|\/recorrido|\/monitor|\/rendimiento|\/sat|\/piedras|\/suelo\/|\/nota|\/ensayo|\/capas|\/historial|\/comparar|\/clima\/|\/ia$|\/dron|\/rotacion|\/informe|\/ver\/|\/eto|\/balance|\/riego|\/fertil|\/erosion|\/costos|\/civil\/|\/carbono|\/parcela\/|\/monitoreo\/|\/reporte|\/excel|\/marca|\/equipo|\/tarea|\/calendario|\/alertas|\/voz|\/inventario|\/insumo\/|\/maquina|\/formulario|\/respuesta\/|\/gps|\/ubicacion|\/marco|\/poligonal|\/amarre|\/control$|\/dispositivos|\/sig\/mapa|\/gemelo|\/indices3|\/resolucion|\/cambios|\/conteo|\/imagen$|\/sig\/georef|\/entorno|^#\/admin$/.test(location.hash)) render(); }, 150); });
  window.addEventListener('online', () => sync().catch(() => {}));
  setInterval(() => { if (pending().length) sync().catch(() => {}); }, 45000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && pending().length) sync().catch(() => {}); });
  // pide almacenamiento persistente para que el sistema no borre los datos guardados sin señal
  navigator.storage?.persist?.().then((ok) => kv.set('persist', !!ok)).catch(() => {});
  await render();
  setTimeout(() => AG.checkNewImages().catch(() => {}), 15000);
  // alertas: al abrir y cada 30 min con la app abierta (notificación del sistema solo para las nuevas)
  const alertTick = () => { try { const p = HB.activeProject(); if (p) TM.notifyNew(p.id); } catch (e) { console.error(e); } };
  setTimeout(alertTick, 20000); setInterval(alertTick, 30 * 60000);
  setInterval(() => countPending().then(countUnread).then(() => { if (/^#\/?$|^#\/proyectos$/.test(location.hash)) render(); }), 10 * 60000);
  // splash
  // dura lo mismo que en la app nativa (2,3 s desde que se abrió la página), aunque cargue al instante
  const wait = Math.max(0, 2300 - performance.now());
  setTimeout(() => $('#splash')?.classList.add('out'), wait); setTimeout(() => $('#splash')?.remove(), wait + 600);
  if (session.loggedIn && !session.local) { sync().catch(() => {}); loadGlobalMsg(); refreshProfile().then(countPending).then(countUnread).catch(() => {}); }
  if (!EMBED && !APPMODE && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').then((reg) => {
    reg.addEventListener('updatefound', () => { const w = reg.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) { const b = document.createElement('div'); b.className = 'update'; b.innerHTML = 'Nueva versión de Lumetra disponible <button>Actualizar</button>'; b.querySelector('button').onclick = () => location.reload(); document.body.appendChild(b); } }); });
  }).catch(() => {});
}
start();
