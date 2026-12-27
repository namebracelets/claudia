"""Her resting mouths for claudia.js: rest.webp (one finished mouth for each smile in AT, three across) and rest.json (how
far each bends toward its neighbors, so the smiles between them are bent and blended). Usage: make_rest.py <cells> <out> [quality]"""
import sys, json, base64, numpy as np
from PIL import Image
from mouths import *
CELLS, OUT = sys.argv[1:3]; quality = int(sys.argv[3]) if len(sys.argv) > 3 else 90
AT = [-.35, 0, .3, .55, .8, 1.05, 1.3, 1.6, 1.9]; COLS = 3; ROWS = (len(AT) + COLS - 1)//COLS
sheet = Image.new('RGB', (COLS*BW, ROWS*BH))
for n in range(len(AT)):
    a = np.fromfile(f'{CELLS}/{n}.rgba', np.uint8).reshape(BH, BW, 4).astype(float); rgb = a[..., :3]/np.maximum(a[..., 3:], 2.55)*255; hole = a[..., 3] < 128
    if hole.any():   # the outermost pixels aren't drawn: their neighbor's color
        ys_, xs_ = np.where(hole); rgb[ys_, xs_] = rgb[np.clip(ys_, 1, BH-2), np.clip(xs_, 1, BW-2)]
    sheet.paste(Image.fromarray(np.clip(np.round(rgb), 0, 255).astype(np.uint8)), (n % COLS*BW, n//COLS*BH))
sheet.save(f'{OUT}/rest.webp', quality=quality, method=6)
V = [field(row(SHUT, s)) for s in AT]; W = [weigh(v) for v in V]; bend = []
for a in range(len(AT) - 1):
    for f, t in ((a, a+1), (a+1, a)):
        for c in (0, 1): bend.append((W[f]*(V[t][c::3] - V[f][c::3])).sum(0))   # this smile's picture, bent toward the other
bend = np.array(bend); unit = float(np.abs(bend).max()/127); print('largest bend between two neighbors: %.1f of her 1024 points' % np.abs(bend).max())
json.dump({'at': AT, 'cols': COLS, 'rows': ROWS, 'unit': round(unit, 6), 'bend': base64.b64encode(np.clip(np.round(bend/unit), -127, 127).astype(np.int8).tobytes()).decode()}, open(f'{OUT}/rest.json', 'w'), separators=(',', ':'))
