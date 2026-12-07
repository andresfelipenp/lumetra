// Enlace SIN INTERNET entre el celular del tractor y el monitor: WebRTC (canal de datos) directo por la red local
// (hotspot de uno de los teléfonos o el wifi de la finca). No hay servidor: el «saludo» se intercambia con dos
// códigos QR (el tractor muestra el suyo, el monitor lo lee y muestra la respuesta, el tractor la lee).
// Misma interfaz que LiveChannel (emit, onMsg, onJoin, close) para que el recorrido y el monitor no cambien.
import { esc, toast } from './core.js';
import { modal } from './ui.js';

const enc = async (txt) => { const s = new Blob([txt]).stream().pipeThrough(new CompressionStream('deflate-raw')); const u8 = new Uint8Array(await new Response(s).arrayBuffer()); let b = ''; u8.forEach((c) => (b += String.fromCharCode(c))); return 'LMT1:' + btoa(b); };
const dec = async (code) => { const b = atob(String(code).trim().replace(/^LMT1:/, '')); const s = new Blob([Uint8Array.from(b, (c) => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('deflate-raw')); return new Response(s).text(); };

function loadScript(src, global) {
  if (window[global]) return Promise.resolve(window[global]);
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = () => res(window[global]); s.onerror = () => rej(new Error('No se pudo cargar ' + src)); document.head.appendChild(s); });
}
/** SVG de un código QR (librería qrcode-generator, MIT). */
export async function qrSVG(text) {
  const qrcode = await loadScript('lib/qr/qrcode.js', 'qrcode');
  const q = qrcode(0, 'L'); q.addData(text, 'Byte'); q.make();
  return q.createSvgTag({ cellSize: 4, margin: 3, scalable: true });
}

/** Lee un QR con la cámara (jsQR, Apache-2.0). También acepta pegar el texto (PC sin cámara). */
export async function scanQR(title = 'Leer código QR') {
  const jsQR = await loadScript('lib/qr/jsQR.js', 'jsQR');
  return new Promise((resolve) => {
    let stream, timer, done = false;
    const close = modal(`<h3>${esc(title)}</h3><video data-v playsinline muted style="width:100%;border-radius:12px;background:#000"></video>
<p class="muted" data-m>Apunta la cámara al código QR del otro celular.</p>
<details><summary>No tengo cámara: pegar el código</summary><textarea data-t rows="3" style="width:100%"></textarea><button class="btn" data-ok>Usar</button></details>`, {
      async onOpen(box, cl) {
        const finish = (v) => { if (done) return; done = true; clearInterval(timer); stream?.getTracks().forEach((t) => t.stop()); cl(); resolve(v); };
        box.closest('.modal').addEventListener('click', (e) => { if (e.target.classList.contains('x') || e.target.classList.contains('modal')) finish(null); });
        box.querySelector('[data-ok]').onclick = () => finish(box.querySelector('[data-t]').value.trim() || null);
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
          const v = box.querySelector('[data-v]'); v.srcObject = stream; await v.play();
          const cv = document.createElement('canvas'), g = cv.getContext('2d', { willReadFrequently: true });
          timer = setInterval(() => {
            if (!v.videoWidth) return; const w = Math.min(640, v.videoWidth), h = Math.round(v.videoHeight * w / v.videoWidth);
            cv.width = w; cv.height = h; g.drawImage(v, 0, 0, w, h);
            const r = jsQR(g.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
            if (r?.data?.startsWith('LMT1:')) finish(r.data);
          }, 250);
        } catch (e) { box.querySelector('[data-m]').innerHTML = `<span class="orange">Cámara no disponible (${esc(e.message)}). Pega el código.</span>`; }
      },
    });
    void close;
  });
}

async function gathered(pc, ms = 4000) { // sin servidor STUN solo hay candidatos locales: se esperan todos
  if (pc.iceGatheringState === 'complete') return;
  await new Promise((r) => { const t = setTimeout(r, ms); pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); r(); } }); });
}

export class LocalChannel {
  constructor(onMsg, onState = () => {}) {
    this.onMsg = onMsg; this.onState = onState; this.joined = false; this.closed = false;
    this.pc = new RTCPeerConnection({ iceServers: [] });
    this.pc.addEventListener('connectionstatechange', () => {
      const s = this.pc.connectionState;
      if (s === 'failed' || s === 'disconnected') { this.joined = false; this.onState('sin conexión local'); }
    });
  }
  bind(dc) {
    this.dc = dc;
    dc.onopen = () => { this.joined = true; this.onState('en vivo (sin internet)'); this.onJoin?.(); };
    dc.onclose = () => { this.joined = false; if (!this.closed) this.onState('enlace local cerrado'); };
    dc.onmessage = (e) => { try { const m = JSON.parse(e.data); this.onMsg(m.e, m.p); } catch {} };
  }
  /** Lado tractor: crea la oferta (código para el QR). */
  async offer() {
    this.bind(this.pc.createDataChannel('lumetra', { ordered: true }));
    await this.pc.setLocalDescription(await this.pc.createOffer()); await gathered(this.pc);
    this.onState('esperando al monitor'); return enc(JSON.stringify(this.pc.localDescription));
  }
  /** Lado monitor: recibe la oferta y devuelve la respuesta (código para el QR). */
  async answer(code) {
    this.pc.addEventListener('datachannel', (e) => this.bind(e.channel));
    await this.pc.setRemoteDescription(JSON.parse(await dec(code)));
    await this.pc.setLocalDescription(await this.pc.createAnswer()); await gathered(this.pc);
    this.onState('muestra este código al tractor'); return enc(JSON.stringify(this.pc.localDescription));
  }
  /** Lado tractor: aplica la respuesta del monitor. */
  async accept(code) { await this.pc.setRemoteDescription(JSON.parse(await dec(code))); this.onState('conectando…'); }
  emit(e, p) { if (!this.joined || this.dc?.readyState !== 'open') return false; try { this.dc.send(JSON.stringify({ e, p })); return true; } catch { return false; } }
  close() { this.closed = true; try { this.dc?.close(); this.pc.close(); } catch {} }
}

/** Reparte cada evento a varios canales (nube y local a la vez). */
export class Fanout {
  constructor() { this.chans = []; }
  add(c) { this.chans.push(c); return c; }
  emit(e, p) { let ok = false; this.chans.forEach((c) => { ok = c.emit(e, p) || ok; }); return ok; }
  close() { this.chans.forEach((c) => c.close()); this.chans = []; }
}

/** Asistente del tractor: muestra el QR, lee la respuesta y deja el canal listo. */
export async function pairAsTractor(ch) {
  let code; try { code = await ch.offer(); } catch (e) { toast('No se pudo crear el enlace local: ' + e.message, 5000); return false; }
  const svg = await qrSVG(code);
  return new Promise((resolve) => {
    modal(`<h3>📶 Monitor sin internet · paso 1 de 2</h3><ol class="muted"><li>Activa el <b>punto de acceso</b> de este celular (o usen el mismo wifi de la finca) y conecta el monitor a esa red.</li><li>En el monitor: <b>Monitor en vivo → Sin internet → Leer QR del tractor</b>.</li></ol>
<div style="background:#fff;padding:8px;border-radius:12px;max-width:320px;margin:auto">${svg}</div>
<details><summary>Copiar el código como texto</summary><textarea rows="3" style="width:100%" readonly>${esc(code)}</textarea></details>
<div class="btns"><button class="btn primary" data-next>Paso 2: leer el QR del monitor</button></div>`, {
      onOpen(box, cl) {
        box.querySelector('[data-next]').onclick = async () => {
          cl(); const ans = await scanQR('Paso 2 de 2: QR que muestra el monitor');
          if (!ans) return resolve(false);
          try { await ch.accept(ans); toast('Conectando con el monitor…'); resolve(true); } catch (e) { toast('Código no válido: ' + e.message, 5000); resolve(false); }
        };
      },
    });
  });
}

/** Asistente del monitor: lee el QR del tractor y muestra el de respuesta. */
export async function pairAsMonitor(ch) {
  const offer = await scanQR('Paso 1: QR que muestra el celular del tractor'); if (!offer) return false;
  let code; try { code = await ch.answer(offer); } catch (e) { toast('Código no válido: ' + e.message, 5000); return false; }
  const svg = await qrSVG(code);
  const close = modal(`<h3>📶 Paso 2: muéstrale este QR al tractor</h3><p class="muted">El celular del tractor lo lee con «Paso 2». La conexión se abre sola y este aviso se cierra.</p>
<div style="background:#fff;padding:8px;border-radius:12px;max-width:320px;margin:auto">${svg}</div>
<details><summary>Copiar el código como texto</summary><textarea rows="3" style="width:100%" readonly>${esc(code)}</textarea></details>`);
  const prev = ch.onJoin; ch.onJoin = () => { close(); prev?.(); };
  return true;
}
