"""Hoja de contacto por escena: un cuadro por frase (al final de cada frase), para revisar el video sin verlo entero.
Uso: python3 hoja.py <salida> [escena...]"""
import json, os, sys
from PIL import Image, ImageDraw
OUT = sys.argv[1]; only = sys.argv[2:]
cap = os.path.join(OUT, 'cap'); os.makedirs(os.path.join(OUT, 'hojas'), exist_ok=True)
for sc in sorted(os.listdir(cap)):
    if only and sc not in only: continue
    mp = os.path.join(cap, sc, 'meta.json')
    if not os.path.exists(mp): continue
    m = json.load(open(mp)); fr = m['frames']; cues = m['cues']
    if not fr: continue
    ts = [(cues[k + 1]['t'] if k + 1 < len(cues) else m['fin']) - 0.15 for k in range(len(cues))] or [m['fin']]
    ims = []
    for t in ts:
        f = [x for x in fr if x['t'] <= t]; f = f[-1] if f else fr[0]
        im = Image.open(os.path.join(OUT, f['file'])).convert('RGB'); im.thumbnail((300, 600)); ims.append(im)
    W = sum(i.width for i in ims) + 6 * len(ims); Hh = max(i.height for i in ims) + 24
    sheet = Image.new('RGB', (W, Hh), 'white'); x = 0; d = ImageDraw.Draw(sheet)
    for k, i in enumerate(ims): sheet.paste(i, (x, 24)); d.text((x + 4, 4), f'{k}', fill='black'); x += i.width + 6
    d.text((60, 4), sc + ('  ERR: ' + ' | '.join(m.get('errores', []))[:200] if m.get('errores') else ''), fill='red')
    sheet.save(os.path.join(OUT, 'hojas', sc + '.jpg'), quality=80)
print('ok')
