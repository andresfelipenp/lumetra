"""Monta una parte del video: cada escena (cuadros del screencast + marco de iPhone o de PC + título + subtítulo de la
frase), una tarjeta de entrada, la voz de cada frase en su momento y música de fondo que baja bajo la voz.
Uso: python3 componer.py <salida> <parte>   →  <salida>/final/Lumetra_tutorial_parte_<n>.mp4 y .srt"""
import json, os, subprocess, sys, wave
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

OUT = os.path.abspath(sys.argv[1]); PARTE = int(sys.argv[2])
DIR = os.path.dirname(os.path.abspath(__file__))
PARTES = ['Introducción', 'Lotes y mapa', 'Medir en campo', 'Maquinaria y cosecha', 'Satélite y drones', 'Análisis y entrega', 'Obra civil', 'Herramientas, perfil y sin señal']
W, H, FPS = 1920, 1080, 30
GREEN = (48, 209, 88)
B = os.path.join(OUT, 'build', f'p{PARTE}'); os.makedirs(B, exist_ok=True); os.makedirs(os.path.join(OUT, 'final'), exist_ok=True)

def fuente(peso, s):
    for f in [f'/usr/share/fonts/opentype/inter/Inter-{peso}.otf', f'/usr/share/fonts/truetype/inter/Inter-{peso}.ttf', f'/usr/share/fonts/opentype/inter/Inter{peso}.otf']:
        if os.path.exists(f): return ImageFont.truetype(f, s)
    alt = {'Bold': 'DejaVuSans-Bold', 'SemiBold': 'DejaVuSans-Bold'}.get(peso, 'DejaVuSans')
    return ImageFont.truetype(f'/usr/share/fonts/truetype/dejavu/{alt}.ttf', int(s * 0.92))

LOGO = Image.open(os.path.join(DIR, '..', '..', 'web', 'icons', 'logo.png')).convert('RGBA')

def fondo():
    im = Image.new('RGB', (W, H)); d = ImageDraw.Draw(im)
    for y in range(H):
        t = y / H; d.line([(0, y), (W, y)], fill=(int(10 + 6 * t), int(30 + 12 * t), int(20 + 8 * t)))
    g = Image.new('L', (W, H), 0); ImageDraw.Draw(g).ellipse([1000, -300, 2300, 900], fill=60); g = g.filter(ImageFilter.GaussianBlur(160))
    im.paste((40, 120, 70), (0, 0), g); im = im.convert('RGBA')
    im.alpha_composite(LOGO.resize((60, 60)), (56, 30))
    d = ImageDraw.Draw(im); d.text((132, 34), 'Lumetra', font=fuente('Bold', 32), fill='white'); d.text((132, 72), 'Tutorial completo', font=fuente('Medium', 19), fill=(170, 200, 180))
    return im
BG = fondo()

SW, SH, PX, PY, R, BZ = 436, 944, 330, 72, 46, 14     # teléfono
DW, DH, DX, DY = 1200, 713, 60, 250                      # PC

def marco(pc):
    fr = Image.new('RGBA', (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(fr); hole = Image.new('L', (W, H), 0)
    if pc:
        d.rounded_rectangle([DX - 2, DY - 44, DX + DW + 2, DY + DH + 2], radius=12, fill=(32, 36, 34, 255), outline=(70, 80, 75, 255), width=2)
        for i, c in enumerate([(255, 95, 87), (254, 188, 46), (40, 200, 64)]): d.ellipse([DX + 16 + i * 22, DY - 28, DX + 30 + i * 22, DY - 14], fill=c)
        d.rounded_rectangle([DX + 110, DY - 34, DX + DW - 20, DY - 8], radius=8, fill=(20, 22, 21, 255)); d.text((DX + 126, DY - 31), 'andresfelipenp.github.io/lumetra', font=fuente('Regular', 16), fill=(190, 200, 195))
        ImageDraw.Draw(hole).rectangle([DX, DY, DX + DW - 1, DY + DH - 1], fill=255)
    else:
        d.rounded_rectangle([PX - BZ, PY - BZ, PX + SW + BZ, PY + SH + BZ], radius=R + BZ, fill=(18, 18, 20, 255), outline=(70, 80, 75, 255), width=3)
        ImageDraw.Draw(hole).rounded_rectangle([PX, PY, PX + SW, PY + SH], radius=R, fill=255)
    a = fr.getchannel('A'); fr.putalpha(Image.composite(Image.new('L', (W, H), 0), a, hole)); return fr

def partir(text, f, maxw, d):
    out, cur = [], ''
    for w in text.split():
        t = (cur + ' ' + w).strip()
        if d.textlength(t, font=f) <= maxw: cur = t
        else: out.append(cur); cur = w
    out.append(cur); return out

def zona(pc): return (1310, 1860 - 1310) if pc else (900, 1840 - 900)

def capa_titulo(titulo, i, n, pc):
    im = Image.new('RGBA', (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(im); x, mw = zona(pc)
    y = 120 if not pc else 150
    d.text((x, y), f'Parte {PARTE} · {PARTES[PARTE]}'.upper() if PARTE else PARTES[0].upper(), font=fuente('SemiBold', 24 if not pc else 20), fill=GREEN); y += 44
    f = fuente('Bold', 54 if not pc else 40)
    for ln in partir(titulo, f, mw, d): d.text((x, y), ln, font=f, fill='white'); y += (66 if not pc else 50)
    d.rounded_rectangle([x, y + 14, x + 90, y + 20], radius=3, fill=GREEN)
    d.rounded_rectangle([60, H - 30, W - 60, H - 24], radius=3, fill=(255, 255, 255, 40)); d.rounded_rectangle([60, H - 30, 60 + (W - 120) * i / n, H - 24], radius=3, fill=GREEN)
    return im, y + 56

def capa_frase(text, y0, pc):
    im = Image.new('RGBA', (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(im); x, mw = zona(pc)
    f = fuente('Medium', 38 if not pc else 29); lh = 52 if not pc else 40
    ls = partir(text, f, mw, d); h = len(ls) * lh + 48
    d.rounded_rectangle([x - 28, y0, x + mw + 28, y0 + h], radius=22, fill=(255, 255, 255, 22), outline=(255, 255, 255, 40), width=2)
    y = y0 + 22
    for ln in ls: d.text((x, y), ln, font=f, fill=(240, 248, 242)); y += lh
    return im

def run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode: print(' '.join(cmd[:6]), '\n', r.stderr[-1500:], flush=True); raise SystemExit(1)

def escena(i, n, sc):
    m = json.load(open(os.path.join(OUT, 'cap', sc, 'meta.json'))); fr = m['frames']; cues = m['cues']; fin = m['fin']; pc = m.get('pc')
    d = os.path.join(B, sc); os.makedirs(d, exist_ok=True)
    with open(f'{d}/lista.txt', 'w') as f:
        for k, x in enumerate(fr):
            nxt = fr[k + 1]['t'] if k + 1 < len(fr) else fin
            f.write(f"file '{os.path.join(OUT, x['file'])}'\nduration {max(0.001, nxt - x['t']):.3f}\n")
        f.write(f"file '{os.path.join(OUT, fr[-1]['file'])}'\n")
    tit, ycap = capa_titulo(m['titulo'], i, n, pc); b = BG.copy(); b.alpha_composite(tit); b.convert('RGB').save(f'{d}/fondo.png')
    marco(pc).save(f'{d}/marco.png')
    sw, sh, sx, sy = (DW, DH, DX, DY) if pc else (SW, SH, PX, PY)
    cmd = ['ffmpeg', '-loglevel', 'error', '-y', '-loop', '1', '-t', f'{fin:.2f}', '-i', f'{d}/fondo.png', '-f', 'concat', '-safe', '0', '-i', f'{d}/lista.txt', '-loop', '1', '-t', f'{fin:.2f}', '-i', f'{d}/marco.png']
    flt = [f"[1:v]fps={FPS},scale={sw}:{sh}:flags=lanczos,setsar=1,tpad=start_duration={fr[0]['t']:.3f}:start_mode=clone[scr]", f"[0:v][scr]overlay={sx}:{sy}[a0]", "[a0][2:v]overlay=0:0[b0]"]
    ult = 'b0'
    for k, c in enumerate(cues):
        cp = f'{d}/frase{k}.png'; capa_frase(c['text'], ycap, pc).save(cp); cmd += ['-loop', '1', '-t', f'{fin:.2f}', '-i', cp]
        t1 = cues[k + 1]['t'] if k + 1 < len(cues) else fin + 1
        flt.append(f"[{ult}][{3 + k}:v]overlay=0:0:enable='between(t,{c['t']:.2f},{t1:.2f})'[c{k}]"); ult = f'c{k}'
    flt.append(f"[{ult}]fade=t=in:st=0:d=0.3,fade=t=out:st={max(0, fin - 0.3):.2f}:d=0.3,format=yuv420p[v]")
    cmd += ['-filter_complex', ';'.join(flt), '-map', '[v]', '-t', f'{fin:.2f}', '-r', str(FPS), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-g', '60', f'{d}/escena.mp4']
    run(cmd); print(sc, f'{fin:.1f} s', flush=True)
    return f'{d}/escena.mp4', fin, cues

def tarjeta(titulos, dur=5.0):
    im = BG.copy(); d = ImageDraw.Draw(im)
    im.alpha_composite(LOGO.resize((150, 150)), ((W - 150) // 2, 150))
    y = 330
    l1 = 'Lumetra · Tutorial completo' if PARTE == 0 else f'Parte {PARTE}'
    for txt, f, col in [(l1, fuente('SemiBold', 34), GREEN), (PARTES[PARTE], fuente('Bold', 84), (255, 255, 255))]:
        w = d.textlength(txt, font=f); d.text(((W - w) / 2, y), txt, font=f, fill=col); y += f.size + 30
    f = fuente('Regular', 28); col = 2 if len(titulos) > 6 else 1; per = -(-len(titulos) // col); cw = 760
    x0 = (W - cw * col) // 2
    for k, t in enumerate(titulos):
        cx = x0 + (k // per) * cw; cy = y + 20 + (k % per) * 44
        d.text((cx, cy), f'{k + 1:>2}.  {t}', font=f, fill=(200, 225, 208))
    p = f'{B}/tarjeta.png'; im.convert('RGB').save(p)
    run(['ffmpeg', '-loglevel', 'error', '-y', '-loop', '1', '-t', f'{dur}', '-i', p, '-vf', f'fade=t=in:st=0:d=0.5,fade=t=out:st={dur - 0.5}:d=0.5,format=yuv420p', '-r', str(FPS), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-g', '60', f'{B}/tarjeta.mp4'])
    return f'{B}/tarjeta.mp4', dur

def leer_voz(f, sr=24000):
    raw = subprocess.run(['ffmpeg', '-loglevel', 'error', '-i', f, '-f', 's16le', '-ac', '1', '-ar', str(sr), '-'], capture_output=True).stdout
    return np.frombuffer(raw, dtype='<i2').astype(np.float32) / 32768

def ts(x):
    h = int(x // 3600); m = int(x % 3600 // 60); s = x % 60
    return f'{h:02d}:{m:02d}:{int(s):02d},{int(round((s % 1) * 1000)) % 1000:03d}'

if __name__ == '__main__':
    orden = json.load(open(os.path.join(OUT, f'orden-{PARTE}.json')))
    orden = [o for o in orden if os.path.exists(os.path.join(OUT, 'cap', o['id'], 'meta.json'))]
    partes, voces, subs = [], [], []
    p, off = tarjeta([o['titulo'] for o in orden]); partes.append(p)
    capitulos = []
    for i, o in enumerate(orden, 1):
        p, dur, cues = escena(i, len(orden), o['id']); partes.append(p); capitulos.append((off, o['titulo']))
        for k, c in enumerate(cues):
            if c.get('voz'): voces.append((os.path.join(OUT, c['voz']), off + c['t'] + 0.2))
            t1 = cues[k + 1]['t'] if k + 1 < len(cues) else dur
            subs.append((off + c['t'], off + t1, c['text']))
        off += dur
    with open(f'{B}/todo.txt', 'w') as f:
        for q in partes: f.write(f"file '{q}'\n")
    run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', f'{B}/todo.txt', '-c', 'copy', f'{B}/video.mp4'])
    total = off
    sr = 24000; vz = np.zeros(int((total + 2) * sr), dtype=np.float32)
    for f, t in voces:
        a = leer_voz(f, sr); s0 = int(t * sr); e = min(len(vz), s0 + len(a)); vz[s0:e] += a[:e - s0]
    with wave.open(f'{B}/voz.wav', 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr); w.writeframes((np.clip(vz, -1, 1) * 32767).astype('<i2').tobytes())
    run(['python3', os.path.join(DIR, 'musica.py'), f'{total + 1:.2f}', f'{B}/musica.wav', str(PARTE)])
    nombre = os.path.join(OUT, 'final', f'Lumetra_tutorial_parte_{PARTE}')
    filtro = "[1:a]aresample=44100,aformat=channel_layouts=stereo,loudnorm=I=-16:TP=-1.5:LRA=11,asplit=2[vz][sc];[2:a]volume=0.30[mu];[mu][sc]sidechaincompress=threshold=0.03:ratio=6:attack=40:release=600[md];[vz][md]amix=inputs=2:normalize=0,alimiter=limit=0.95,apad[a]"
    run(['ffmpeg', '-loglevel', 'error', '-y', '-i', f'{B}/video.mp4', '-i', f'{B}/voz.wav', '-i', f'{B}/musica.wav', '-filter_complex', filtro,
         '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-ar', '44100', '-movflags', '+faststart', '-t', f'{total:.2f}', nombre + '.mp4'])
    open(nombre + '.srt', 'w').write('\n'.join(f'{k + 1}\n{ts(a)} --> {ts(max(a + 0.5, b - 0.05))}\n{t}\n' for k, (a, b, t) in enumerate(subs)))
    json.dump({'parte': PARTE, 'nombre': PARTES[PARTE], 'duracion': total, 'capitulos': capitulos}, open(nombre + '.json', 'w'), ensure_ascii=False)
    print('listo', nombre, f'{total:.1f} s', flush=True)
