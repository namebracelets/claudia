"""Which of her 36 mouth pictures, and how much of their bending data, she needs while she isn't talking (lips shut or
gently pressed, any smile). The same sums as shape() in claudia.js, in numpy."""
import json, base64, pathlib, numpy as np
HER = pathlib.Path(__file__).resolve().parents[2]; S = (HER/'claudia.js').read_text(encoding='utf-8'); IMG = str(HER/'img') + '/'
i = S.index('/*RIG*/') + 7; d = 0
for j in range(i, len(S)):
    d += (S[j] == '{') - (S[j] == '}')
    if d == 0: break
Q = json.loads(S[i:j+1])['mouth']; K, R, GX, GY = Q['K'], Q['R'], Q['GX'], Q['GY']; NG, CH = GX*GY, K*3; BX, BY, BW, BH = Q['box']
raw = base64.b64decode(open(IMG + 'mouth12.txt').read()); MU = np.frombuffer(raw, np.int16, CH*NG).reshape(CH, NG).astype(float); BAS = np.frombuffer(raw, np.int8, R*CH*NG, CH*NG*2).reshape(R, CH, NG).astype(float)
ms, bs = np.array(Q['ms']), np.array(Q['bs']).reshape(R, CH); LN = len(Q['div']); ZN = LN + 1; NF = len(Q['cen'])//ZN + ZN + 1; coef = np.array(Q['coef']).reshape(NF, R); cen = np.array(Q['cen']).reshape(-1, ZN); div = np.array(Q['div'])
SHUT = np.array([.01, -.38, -.82, .37, .3, -.42, 0, 0, 0]); PRESS = np.array([.01, -.42, -.94, .43, .35, -.48, 0, 0, 0])
xs = np.array([g % GX * (BW-1)/(GX-1) for g in range(NG)]); ys = np.array([(g//GX) * (BH-1)/(GY-1) for g in range(NG)])
inside = np.where((np.abs(xs + BX - 526) < 85) & (ys + BY - 768 > -40) & (ys + BY - 768 < 75))[0]
def row(c, s):
    z = np.append(np.clip(c, -5, 5)/div, (s - .14)/.75); f = np.concatenate([[1], z*.5, np.exp(-((z - cen)**2).sum(1)/(2*Q['sig']**2))]); return f @ coef
MUs = MU*ms[:, None]; BASs = BAS*bs[:, :, None]
def field(r): return MUs + np.tensordot(r, BASs, 1)          # 108 x 1394: for each picture, how far to bend (x, y) and how badly it fits
def weigh(V, keys=None):
    e = V[2::3].copy(); e += Q['pull']*e[:, inside].mean(1, keepdims=True)
    if keys is not None: e = e[keys]
    w = np.exp(-np.minimum((e - e.min(0))/Q['tau'], 700)); w[(e - e.min(0))/Q['tau'] > 6] = 0; return w/w.sum(0)
STATES = [(t, s) for t in (0, .5, 1) for s in np.arange(-.35, 1.901, .05)]
if __name__ == '__main__':
    rows = np.array([row(SHUT + t*(PRESS - SHUT), s) for t, s in STATES]); top = np.zeros(K); by = {}
    for (t, s), r in zip(STATES, rows):
        w = weigh(field(r)); top = np.maximum(top, w.max(1)); by.setdefault(round(s, 2), set()).update(np.where(w.max(1) >= .05)[0])
    keys = np.where(top >= .05)[0]; print('pictures used:', len(keys), list(keys)); print({s: sorted(int(x) for x in v) for s, v in by.items() if abs(s*10 - round(s*10)) < 1e-6 and round(s*10) % 2 == 0})
    mean = rows.mean(0); u, sv, vt = np.linalg.svd(rows - mean, full_matrices=False); print('how much each combined bend matters:', np.round(sv[:10]/sv[0], 4))
