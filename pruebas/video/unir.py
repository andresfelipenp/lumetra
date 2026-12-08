#!/usr/bin/env python3
"""Une las partes del tutorial en un solo MP4 con capítulos y un SRT continuo.
Uso: python3 unir.py <carpeta con p0..p7> <salida>
Deja: Lumetra_tutorial_completo.mp4, .srt, capitulos.txt y una copia por parte a 720p (≤ 24 MB) en pc/."""
import json, os, re, subprocess, sys

src, out = sys.argv[1], sys.argv[2]
os.makedirs(os.path.join(out, 'pc'), exist_ok=True)
partes = sorted(d for d in os.listdir(src) if re.fullmatch(r'p\d', d))
t0, caps, srt, n, lista = 0.0, [], [], 1, []

def ts(s):
    ms = int(round(s * 1000)); h, ms = divmod(ms, 3600000); m, ms = divmod(ms, 60000); s2, ms = divmod(ms, 1000)
    return f'{h:02}:{m:02}:{s2:02},{ms:03}'
def seg(x):
    h, m, r = x.split(':'); s, ms = r.split(','); return int(h) * 3600 + int(m) * 60 + int(s) + int(ms) / 1000

for p in partes:
    k = p[1:]; base = os.path.join(src, p, f'Lumetra_tutorial_parte_{k}')
    meta = json.load(open(base + '.json'))
    dur = float(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', base + '.mp4']))
    for c in meta['capitulos']:
        caps.append((t0 + (0 if c is meta['capitulos'][0] else c[0]), f"Parte {k} · {meta['nombre']} — {c[1]}" if c is meta['capitulos'][0] else c[1]))
    for blk in open(base + '.srt', encoding='utf-8').read().strip().split('\n\n'):
        ls = blk.split('\n')
        if len(ls) < 3: continue
        a, b = ls[1].split(' --> ')
        srt.append(f"{n}\n{ts(seg(a) + t0)} --> {ts(seg(b) + t0)}\n" + '\n'.join(ls[2:])); n += 1
    lista.append(base + '.mp4'); t0 += dur
    # copia liviana por parte para el PC (límite 25 MB por archivo)
    kb = int(23.5 * 8 * 1024 / dur) - 96
    pc = os.path.join(out, 'pc', f'Lumetra_tutorial_parte_{k}.mp4')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', base + '.mp4', '-vf', 'scale=1280:720', '-c:v', 'libx264', '-preset', 'medium', '-b:v', f'{min(kb, 2500)}k', '-maxrate', f'{int(min(kb, 2500) * 1.3)}k', '-bufsize', f'{min(kb, 2500) * 2}k', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', pc], check=True)
    subprocess.run(['cp', base + '.srt', os.path.join(out, 'pc', f'Lumetra_tutorial_parte_{k}.srt')], check=True)

with open('/tmp/lista.txt', 'w') as f: f.writelines(f"file '{os.path.abspath(x)}'\n" for x in lista)
md = [';FFMETADATA1', 'title=Lumetra · Tutorial completo', 'artist=MANDingeniería']
for i, (a, t) in enumerate(caps):
    b = caps[i + 1][0] if i + 1 < len(caps) else t0
    md += ['[CHAPTER]', 'TIMEBASE=1/1000', f'START={int(a * 1000)}', f'END={int(b * 1000)}', 'title=' + t.replace('=', '\\=').replace(';', '\\;')]
open('/tmp/meta.txt', 'w').write('\n'.join(md) + '\n')
full = os.path.join(out, 'Lumetra_tutorial_completo.mp4')
subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', '/tmp/lista.txt', '-i', '/tmp/meta.txt', '-map_metadata', '1', '-map_chapters', '1', '-c', 'copy', '-movflags', '+faststart', full], check=True)
open(os.path.join(out, 'Lumetra_tutorial_completo.srt'), 'w', encoding='utf-8').write('\n\n'.join(srt) + '\n')
with open(os.path.join(out, 'capitulos.txt'), 'w', encoding='utf-8') as f:
    for a, t in caps: f.write(f"{int(a // 3600)}:{int(a % 3600 // 60):02}:{int(a % 60):02}  {t}\n")
print(f'{len(caps)} capítulos, {t0 / 60:.1f} min')
