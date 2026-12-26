// Shapes a clean voice into hers: pitch and melody, tone, breath, S sounds, and how phrases fade.
// Works on any sample rate from 22 to 48 kHz. No other files needed.

/* ---- fast Fourier transform, in place ---- */
const plans = {};
function plan(n) {
  if (plans[n]) return plans[n];
  const rev = new Uint16Array(n), c = new Float32Array(n / 2), s = new Float32Array(n / 2), bits = Math.log2(n);
  for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= (i >> b & 1) << (bits - 1 - b); rev[i] = r; }
  for (let i = 0; i < n / 2; i++) { c[i] = Math.cos(2 * Math.PI * i / n); s[i] = -Math.sin(2 * Math.PI * i / n); }
  return plans[n] = { rev, c, s };
}
export function fft(re, im, back = false) {
  const n = re.length, { rev, c, s } = plan(n), g = back ? -1 : 1;
  for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let m = 2; m <= n; m <<= 1) {
    const h = m >> 1, step = n / m;
    for (let i = 0; i < n; i += m) for (let j = 0, k = 0; j < h; j++, k += step) {
      const a = i + j, b = a + h, wr = c[k], wi = s[k] * g, xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
      re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
    }
  }
  if (back) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

/* ---- small filters ---- */
function biquad(kind, hz, sr, q = .7071) { const w = 2 * Math.PI * Math.min(hz, sr * .45) / sr, c = Math.cos(w), al = Math.sin(w) / 2 / q, a0 = 1 + al, k = kind === 'low' ? 1 - c : 1 + c, s = kind === 'low' ? 1 : -1; return [k / 2 / a0, s * k / a0, k / 2 / a0, -2 * c / a0, (1 - al) / a0]; }
function run(x, [b0, b1, b2, a1, a2]) { const y = new Float32Array(x.length); let p = 0, q = 0, r = 0, s = 0; for (let i = 0; i < x.length; i++) { const v = b0 * x[i] + b1 * p + b2 * q - a1 * r - a2 * s; q = p; p = x[i]; s = r; r = y[i] = v; } return y; }
const twice = (x, f) => run(run(x, f).reverse(), f).reverse();              // no delay

/* ---- melody: find every beat of the voice, then lay the beats down again at the pitch we want ---- */
function track(x, sr) {
  const D = Math.max(2, Math.round(sr / 11025)), lo = run(run(x, biquad('low', 850, sr)), biquad('high', 90, sr)), dr = sr / D, d = new Float32Array(Math.floor(lo.length / D)); for (let i = 0; i < d.length; i++) d[i] = lo[i * D];
  const hop = Math.round(dr * .005), n = Math.floor(d.length / hop), f0 = new Float32Array(n), win = Math.round(dr * .034); let top = 0; const en = new Float32Array(n);
  for (let i = 0; i < n; i++) { const s = Math.max(0, i * hop - (win >> 1)); let e = 0; for (let j = 0; j < win && s + j < d.length; j++) e += d[s + j] ** 2; en[i] = e; if (e > top) top = e; }
  const hunt = (i, a, b) => { const s = Math.max(0, i * hop - (win >> 1)), L0 = Math.floor(dr / b), L1 = Math.ceil(dr / a); if (s + win + L1 >= d.length || en[i] < top * 2.5e-3) return 0; let best = 0, at = 0, y0 = 0, y1 = 0, pr = 0; const e0 = en[i]; let e = 0; for (let j = 0; j < win; j++) e += d[s + j + L0] ** 2; for (let L = L0; L <= L1; L++) { let r = 0; for (let j = 0; j < win; j++) r += d[s + j] * d[s + j + L]; const v = r / (Math.sqrt(e0 * e) + 1e-9) - L / L1 * .04; if (v > best) { best = v; at = L; y0 = pr; y1 = 0; } else if (L === at + 1) y1 = v; pr = v; e += d[s + win + L] ** 2 - d[s + L] ** 2; } if (best < .55) return 0; const q = y0 && y1 ? (y0 - y1) / (2 * (y0 - 2 * best + y1)) : 0; return dr / (at + (Math.abs(q) < 1 ? q : 0)); };
  for (let i = 0; i < n; i++) f0[i] = hunt(i, 115, 420);
  return { f0, hunt, lo, en, step: hop * D, n };
}
const middle = a => { const s = a.filter(v => v).sort((p, q) => p - q); return s.length ? s[s.length >> 1] : 0; };
function retune(x, sr, T, mid, { shift = 0, range = 1, rise = 0, fall = 0, notes = null, own = .2, fry = null, slow = [2.5, 1.9], size = 1, flat = .2, lift = 0, drop = 1 }) {
  const { f0, hunt, lo, en, step, n } = T; if (n < 8) return x;
  // the last word: does any voice follow its stressed vowel ("brace-lets"), or must that vowel do all the falling ("page")?
  const lid = shift - lift + 5.6, sink = drop > .4 ? .4 + .6 * drop : drop + .05, end = notes?.[notes.length - 1]; let more = !!end?.post; if (more) { let c = 0, top = 0; for (let i = 0; i < n; i++) if (en[i] > top) top = en[i]; for (let i = Math.round(end.ve / step) + 3; i * step < end.b && i < n; i++) if (f0[i] && en[i] > top * .01) c++; more = c > 5; }
  const mine = end && end.top > 0 && !rise, shut = mine && !more, tiny = end?.small && end.top <= 0, over = tiny ? Math.min(.34, Math.max(.2, (end.b - end.a) / sr * .8)) : .46; if (mine) fall *= .35;
  for (let i = 0; i < n; i++) if (f0[i] && (f0[i] > mid * 1.8 || f0[i] < mid * .58)) f0[i] = hunt(i, mid * .6, mid * 1.75);
  for (let i = 2; i < n - 2; i++) if (f0[i]) f0[i] = middle([f0[i - 2], f0[i - 1], f0[i], f0[i + 1], f0[i + 2]]);
  let last = n - 1; for (;;) { while (last > 0 && !f0[last]) last--; let q = last; while (q > 0 && f0[q]) q--; if (last - q >= 6 || q < 8) break; last = q; } // the last real stretch of voice, not a stray blip in a T
  // with a director: every word gets the note she would give it, and keeps a share of its own small movements
  let plan = null; if (notes?.length) {
    // three points to a word: the run-up, the stressed vowel, and what follows it. The peak word stands above its neighbours and then lets go
    const hop = step / sr, st = i => 12 * Math.log2(f0[i] / mid), mids = (a, b) => { const v = []; for (let i = Math.max(0, a / step | 0); i < Math.min(n, b / step); i++) if (f0[i]) v.push(st(i)); v.sort((p, q) => p - q); return v.length > 2 ? v[v.length >> 1] : null; }, hold = (v, a, b) => Math.min(b, Math.max(a, v)), key = [];
    const heard = (w, k) => { if (w.vs === undefined) return {}; const whole = shut && k === notes.length - 1 && !w.pre, e = Math.min(n - 1, Math.ceil((whole ? w.b : w.ve) / step)); let a = 0, b = 0, s = -1, z = -1, top = 0; const v0 = Math.max(0, (whole ? w.a : w.vs) / step | 0); for (let i = v0; i <= e; i++) if (en[i] > top) top = en[i]; for (let i = v0; i <= e; i++) { if (!f0[i] || en[i] < top * .07) continue; if (s < 0 || i - z > 4) s = i; z = i; if (z - s > b - a) { a = s; b = z; } } if (whole) while (a < b && en[a] < top * .3) a++; return b - a > 4 ? { vs: a * step, ve: b * step } : {}; }; // the part of the vowel that is really heard
    const W = notes.map((w, k) => ({ ...w, ...heard(w, k), ...(k === notes.length - 1 ? { post: more } : {}) })).map(w => ({ ...w, has: mids(w.vs ?? w.a, w.ve ?? w.b) ?? mids(w.a, w.b) })); W.forEach((w, k) => { if (w.has === null) { const a = W.slice(0, k).reverse().find(q => q.has !== null), b = W.slice(k + 1).find(q => q.has !== null); w.has = a && b ? (a.has + b.has) / 2 : a?.has ?? b?.has ?? 0; } const o = w.own ?? own; w.want = w.note * (1 - o) + w.has * o * range; });
    const top = W.find(w => w.top > 0); if (top) for (const w of W) if (w !== top && w.top !== -1 && w.lid) w.want = Math.min(w.want, top.want - .9);
    for (const w of W) {
      const c = ((w.vs ?? w.a) + (w.ve ?? w.b)) / 2, pk = w.top > 0, put = (at, want, has) => { if (!key.length || at / step > key[key.length - 1].at + .5) key.push({ at: at / step, want, has, glide: w.glide }); }, close = pk && !w.post && !rise && w === W[W.length - 1], after = W[W.indexOf(w) + 1], prior = W[W.indexOf(w) - 1];
      if (w.pre) { const m = mids(w.a, w.vs) ?? w.has; put((w.a + w.vs) / 2, pk ? w.want - 1.3 : w.want + hold((m - w.has) * range, -2, .8), m); }
      if (pk && w.vs !== undefined) { const l = w.ve - w.vs, hi = close ? Math.min(.32, Math.max(.14, l / sr * 2.4 - .1)) : .66; put(w.vs + l * Math.min(.08, hi / 3), w.want - (close ? .9 : 1.3), w.has); put(w.vs + l * hi, w.want + .5, w.has); if (close) { put(w.vs + l * (hi + (1 - hi) * .5), w.want - 2.1 * sink, w.has); put(w.ve, sink > .9 ? Math.min(w.want - 5 * sink, -2.2) : w.want - 5 * sink, w.has); } else if (!w.post && after?.top === -1) put(w.ve, w.want - .5, w.has); } else { if (w.top === -1 && prior?.top > 0 && w.vs !== undefined && !rise) put(w.vs, w.want + (w.low ? 0 : w.small ? .5 : 1), w.has); put(c, w.want, w.has); }
      if (close) put(w.b, w.want - 5.6 * sink, w.has);
      if (w.post) { const m = mids(w.ve, w.b) ?? w.has, z = last * step; if (mine && pk && w === W[W.length - 1] && z > w.ve + 4 * step) { const full = sink > .9; put((w.ve + z) / 2, full ? Math.min(w.want - 3.1 * sink, -.8) : w.want - Math.max(3.1 * sink, 2.2), m); put(z, full ? Math.min(w.want - 5.4 * sink, -3) : w.want - Math.max(5.4 * sink, 3.4), m); } else if (w.low) { put((w.ve + Math.max(z, w.ve + 6 * step)) / 2, w.want - 2.3, m); put(Math.max(z, w.ve + 8 * step), w.want - 2.6, m); } else put((w.ve + w.b) / 2, rise && w === W[W.length - 1] ? w.want - .6 : pk ? w.want - 2.4 : w.want + hold((m - w.has) * range, -2.5, .6), m); }
    }
    const line = f => { const o = new Float32Array(n); for (let i = 0, k = 0; i < n; i++) { while (k < key.length - 1 && i > key[k + 1].at) k++; const a = key[k], b = key[k + 1]; let u = b ? Math.min(1, Math.max(0, ((i - a.at) / (b.at - a.at) - flat) / (1 - 2 * flat))) : 0; u = u * u * (3 - 2 * u); o[i] = f(a) + (b ? f(b) - f(a) : 0) * u; } const w = Math.round((shut && W[W.length - 1].ve - W[W.length - 1].vs < .14 * sr ? .015 : .03) / hop), s = new Float32Array(n); for (let i = 0; i < n; i++) { let v = 0, c = 0; for (let j = Math.max(0, i - w); j <= Math.min(n - 1, i + w); j++) { v += o[j]; c++; } s[i] = v / c; } return s; };
    const target = line(q => q.want), was = line(q => q.has), g = line(q => q.glide); plan = i => { let own = g[i] * range * (st(i) - was[i]); const back = (last - i) * step / sr; if (!rise && back < .22 && own > 0) own *= back / .22; return target[i] + own; }; // no stray upturn at the end of a line
  }
  const out = Float32Array.from(x), want = p => { const i = Math.min(n - 1, p / step | 0), v = f0[i] || mid, back = (last - i) * step / sr; let st = (plan && f0[i] ? plan(i) : 12 * Math.log2(v / mid) * range) + shift; if (rise) st += rise * Math.max(0, 1 - back / .42) ** 1.4; if (fall) st -= fall * Math.max(0, 1 - back / over) ** 1.1; return mid * 2 ** (Math.max(-9, Math.min(12, plan && st > lid ? lid + (st - lid) * .3 : st)) / 12); };
  // fry: how many times longer than usual the wait for the next beat is
  const drag = p => { if (fry) for (const f of fry) if (p >= f.a && p < f.b) { const t = (p - f.a) / (f.b - f.a); return f.on ? 1.12 + (slow[0] - 1.12) * (1 - t) ** 1.2 : 1.1 + (slow[1] - 1.1) * t; } return 1; }; let dice = 1234567; const jig = () => ((dice = dice * 16807 % 2147483647) / 2147483647 - .5) * 2;
  T.out = Float32Array.from(f0, (v, i) => v && drag(i * step) === 1 ? want(i * step) : 0);
  for (let i = 0; i < n;) {
    if (!f0[i]) { i++; continue; } let j = i, gap = 0; while (j < n && gap < 4) { gap = f0[j] ? 0 : gap + 1; j++; } j -= gap; if (j - i < 6) { i = j + 1; continue; }
    const a = i * step, b = Math.min(x.length - 1, j * step), per = p => sr / (f0[Math.min(n - 1, p / step | 0)] || mid), marks = []; let m = a, top = -1; for (let q = a; q < Math.min(b, a + per(a)); q++) if (lo[q] > top) { top = lo[q]; m = q; }
    while (m < b) { marks.push(m); const P = per(m), s = Math.round(m + P * .80), e = Math.min(b, Math.round(m + P * 1.20)); if (s >= e) break; let q0 = s, v = -9; for (let q = s; q < e; q++) if (lo[q] > v) { v = lo[q]; q0 = q; } m = q0; }
    if (marks.length > 3) {
      const len = b - a, y = new Float32Array(len), w = new Float32Array(len), low = fry && new Uint8Array(len); let k = 0, p = marks[0];
      while (p < b) { while (k + 1 < marks.length && Math.abs(marks[k + 1] - p) <= Math.abs(marks[k] - p)) k++; const c = marks[k], P = Math.round(k + 1 < marks.length ? marks[k + 1] - c : c - marks[k - 1]), at = Math.round(p); for (let q = -P; q <= P; q++) { const z = c + q * size, s = Math.floor(z), o = at + q - a; if (s < 0 || s + 1 >= x.length || o < 0 || o >= len) continue; const g = .5 + .5 * Math.cos(Math.PI * q / P); y[o] += (x[s] + (x[s + 1] - x[s]) * (z - s)) * g; w[o] += g; } const m = drag(p), hop = sr / want(p) * (m > 1 ? m * (1 + .1 * jig()) : 1); if (m > 1 && low) low.fill(1, Math.max(0, Math.round(p - a)), Math.min(len, Math.round(p + hop - a))); p += hop; }
      const edge = Math.round(sr * .006); for (let q = 0; q < len; q++) { const mix = Math.min(1, q / edge, (len - 1 - q) / edge); if (w[q] > .15 || low && low[q]) out[a + q] = x[a + q] * (1 - mix) + y[q] / Math.max(.6, w[q]) * mix; }
    }
    i = j + 1;
  }
  return out;
}

/* ---- tone and breath, done together on short overlapping looks at the sound ---- */
const NF = 1024, HP = 256, HALF = NF / 2, WIN = Float32Array.from({ length: NF }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / NF));
const spread = (f, xs, ys) => { if (f <= xs[0]) return ys[0]; for (let i = 1; i < xs.length; i++) if (f <= xs[i]) { const t = Math.log(f / xs[i - 1]) / Math.log(xs[i] / xs[i - 1]); return ys[i - 1] + (ys[i] - ys[i - 1]) * t; } return ys[ys.length - 1]; };
let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
/* how loud each moment is, in dB against her loudest, one value every HP samples */
function loudness(x, sr) { const y = run(run(x, biquad('low', 4000, sr)), biquad('high', 130, sr)), m = Math.ceil(x.length / HP) + 1, e = new Float32Array(m), w = Math.round(sr * .012), P = new Float64Array(x.length + 1); for (let i = 0; i < x.length; i++) P[i + 1] = P[i] + y[i] * y[i]; for (let i = 0; i < m; i++) { const a = Math.max(0, i * HP - w), b = Math.min(x.length, i * HP + w); e[i] = b > a ? 10 * Math.log10((P[b] - P[a]) / (b - a) + 1e-10) : -99; } const v = [...e].filter(q => q > -70).sort((a, b) => a - b), top = v[Math.floor(v.length * .95)] ?? 0; for (let i = 0; i < m; i++) e[i] -= top; return e; }
/* she turns to breath as she gets quieter: 0 = full voice, 1 = whisper, one value every HP samples */
function quiet(x, sr, [from, to, much, wait = .03]) {
  const y = run(run(x, biquad('low', 1000, sr)), biquad('high', 110, sr)), m = Math.ceil(x.length / HP) + 1, e = new Float32Array(m), w = Math.round(sr * .016); let s = 0;
  const P = new Float64Array(x.length + 1); for (let i = 0; i < x.length; i++) P[i + 1] = P[i] + y[i] * y[i];
  for (let i = 0; i < m; i++) { const a = Math.max(0, i * HP - w), b = Math.min(x.length, i * HP + w); e[i] = b > a ? 10 * Math.log10((P[b] - P[a]) / (b - a) + 1e-10) : -99; }
  const v = [...e].filter(q => q > -70).sort((a, b) => a - b), top = v[Math.floor(v.length * .95)] ?? 0, o = new Float32Array(m), k = Math.max(1, Math.round(wait * sr / HP));
  for (let i = 0; i < m; i++) o[i] = much * Math.min(1, Math.max(0, (top - e[i] - from) / (to - from)));
  const r = new Float32Array(m); for (let i = 0; i < m; i++) { let t = 0, c = 0; for (let j = Math.max(0, i - k); j <= Math.min(m - 1, i + k); j++) { const g = 1 - Math.abs(j - i) / (k + 1); t += o[j] * g; c += g; } r[i] = t / c; } return r;
}
// the bright air that rides on every sound above 9 kHz, shaped as it is in her recordings
const SHINE_HZ = [8000, 8500, 9000, 9500, 10000, 11000, 11500, 11900, 12100, 12400, 13000], SHINE = [-20, -13, -5, 1.2, .8, .8, -4, -6, -12, -34, -60];
// how strong the first four tones of the voice should be at each pitch, so she keeps her soft colour as the melody moves
function first4(V, f, out) { const { hz, db } = V.tones; let i = 0; while (i < hz.length - 2 && f > hz[i + 1]) i++; const t = Math.min(1, Math.max(0, (f - hz[i]) / (hz[i + 1] - hz[i]))); for (let h = 0; h < 4; h++) out[h + 1] = (db[i][h] + (db[i + 1][h] - db[i][h]) * t) * .1151293; out[0] = out[1] * .5; out[5] = 0; return out; }
const CONS_HZ = [700, 1400, 2500, 3800, 5200, 6900, 8900, 11200];                  // each hissing consonant gets its own colour (V.cons, dB in these bands)
function breathe(x, sr, ends, V, air, hard, note, con) {
  // V.voice: how much of each band is voice rather than breath; V.eq: tone in dB; air > 1 means breathier
  const K = HALF + 1, G = new Float32Array(K), GS = V.eqS && new Float32Array(K), bin = f => Math.min(HALF, Math.round(f * NF / sr)), [b1, b2, b3, b4, b5, b6] = [150, 1000, 4000, 4500, 8500, 3600].map(bin), A = V.shine, Sh = new Float32Array(K), pw = new Float32Array(K), S = new Float32Array(K), Nk = new Float32Array(K), Low = new Float32Array(K), Hi = new Float32Array(K), LG = new Float32Array(K);
  for (let k = 0; k < K; k++) { const f = Math.max(20, k * sr / NF); G[k] = spread(f, V.eqHz, V.eq) * .1151293; if (GS) GS[k] = spread(f, V.eqHz, V.eqS) * .1151293; if (A) Sh[k] = f < 8000 ? 0 : 10 ** (spread(f, SHINE_HZ, SHINE) / 10); const s = Math.min(1, Math.max(0, spread(f, V.hz, V.voice))); S[k] = air === 1 ? s : s ** air; Low[k] = Math.min(1, Math.max(0, (f - 200) / 500)); Hi[k] = Math.min(1, Math.max(.35, (f - 200) / 640)) * (f > 3500 ? Math.max(.5, 1 - (f - 3500) / 3000) : 1); Nk[k] = Math.sqrt(Math.min(1, Math.max(0, (f - 120) / 300))) * (f > 12000 ? Math.max(0, 1 - (f - 12000) / 6000) : 1) * 1.7; }
  const n = x.length, voice = new Float32Array(n + NF), wind = new Float32Array(n + NF), re = new Float32Array(NF), im = new Float32Array(NF), R = Math.max(2, Math.round(300 * NF / sr));
  const CT = V.cons && [null, ...V.cons.map(r => Float32Array.from({ length: K }, (_, k) => spread(Math.max(20, k * sr / NF), CONS_HZ, r) * .1151293))];
  const kn = Float32Array.from({ length: K }, (_, k) => Math.min(1, Math.max(0, (k * sr / NF - 2200) / 1600)));
  const soft = V.soft && quiet(x, sr, V.soft), L = V.loud && loudness(x, sr), LR = L && V.loud.db.map(r => Float32Array.from({ length: K }, (_, k) => spread(Math.max(20, k * sr / NF), V.eqHz, r) * .1151293)), LA = L && V.loud.at;
  for (let c = 0; c < n + HALF; c += HP) {
    for (let i = 0; i < NF; i++) { const p = c - HALF + i; re[i] = p >= 0 && p < n ? x[p] * WIN[i] : 0; im[i] = 0; }
    fft(re, im); const e = ends[Math.min(n - 1, c)] || 0, hush = (soft ? 1 - soft[Math.min(soft.length - 1, c / HP | 0)] : 1) * (1 - hard[Math.min(n - 1, c)]);
    let ess = 0; if (GS) { let a = 0, b = 1e-12; for (let k = b1; k <= bin(10000); k++) { const v = re[k] * re[k] + im[k] * im[k]; b += v; if (k > b6) a += v; } ess = Math.min(1, Math.max(0, (a / b - .35) / .35)); }
    let lr = 0, lt = 0; if (L) { const v = -L[Math.min(L.length - 1, c / HP | 0)]; while (lr < LA.length - 2 && v > LA[lr + 1]) lr++; lt = Math.min(1, Math.max(0, (v - LA[lr]) / (LA[lr + 1] - LA[lr]))); }
    const cn = con ? con[c / HP | 0] : 0, CG = cn ? CT[Math.floor(cn)] : null, cw = CG ? Math.min(1, (cn % 1) * 1.0001 / .99) : 0, hc = c / HP | 0, near = CG && cn < 6 && Math.floor(cn) !== 3 && (note[hc] || note[hc - 1] || note[hc + 1] || note[hc + 2] || note[hc + 3]) ? 1 : 0; // the colour of a hiss must not spill onto the vowel beside it
    const hz = V.tones && note[c / HP | 0], T4 = hz ? first4(V, hz, new Float32Array(6)) : null, kh = hz ? sr / NF / hz : 0;
    for (let k = 0; k < K; k++) { let lg = GS ? G[k] + (GS[k] - G[k]) * ess : G[k]; if (L) lg += (LR[lr][k] + (LR[lr + 1][k] - LR[lr][k]) * lt) * (1 - ess); if (T4) { const u = k * kh; if (u < 5) { const j = u | 0; lg += (T4[j] + (T4[j + 1] - T4[j]) * (u - j)) * (1 - ess); } } if (CG) lg += CG[k] * cw * (near && CG[k] > 0 ? kn[k] : 1); const g = Math.exp(lg); re[k] *= g; im[k] *= g; pw[k] = re[k] * re[k] + im[k] * im[k]; LG[k] = .5 * Math.log(pw[k] + 1e-14); }
    let shine = 0; if (A) { const lv = (a, b) => { let v = 1e-12; for (let k = a; k < b; k++) v += pw[k]; return Math.log(v / (b - a)); }, lo = lv(b1, b3); shine = Math.exp(lo + A[0] * .2302585 + A[1] * (lv(b2, b3) - lo) + A[2] * (lv(b4, b5) - lo)); }
    // two passes of a running average give the smooth outline of her voice at this moment
    for (let pass = 0; pass < 2; pass++) { let sum = 0, cnt = 0; const src = Float32Array.from(LG); for (let k = 0; k < Math.min(K, R); k++) { sum += src[k]; cnt++; } for (let k = 0; k < K; k++) { if (k + R < K) { sum += src[k + R]; cnt++; } if (k - R - 1 >= 0) { sum -= src[k - R - 1]; cnt--; } LG[k] = sum / cnt; } }
    // the voice goes into the real part, the breath into the imaginary part, so one transform brings both back
    const vr = re, vi = im; 
    for (let k = 0; k < K; k++) {
      const a = S[k] * (1 - e * (.92 + .04 * Low[k])) * hush, h = Math.sqrt(a), w0 = Math.exp(LG[k]) * Nk[k] * Math.sqrt(Math.max(0, 1 - a)) * (1 - e * (1 - Hi[k])), w = Sh[k] ? Math.sqrt(w0 * w0 + 4 * Math.max(0, shine * Sh[k] * (CG && CG[k] < 0 ? Math.exp(2 * CG[k] * cw) : 1) - pw[k])) : w0, t = rnd() * 6.2831853, nr = w * Math.cos(t), ni = w * Math.sin(t), xr = vr[k] * h, xi = vi[k] * h;
      if (k === 0 || k === HALF) { vr[k] = xr; vi[k] = 0; } else { vr[k] = xr - ni; vi[k] = xi + nr; vr[NF - k] = xr + ni; vi[NF - k] = -xi + nr; }
    }
    fft(re, im, true); for (let i = 0; i < NF; i++) { const p = c - HALF + i; if (p >= 0 && p < n) { voice[p] += re[i] * WIN[i] / 1.5; wind[p] += im[i] * WIN[i] / 1.5; } }
  }
  // the breath pulses with each beat of the voice, as it does in a real throat
  const ab = run(run(x, biquad('low', 1300, sr)), biquad('high', 140, sr)); for (let i = 0; i < n; i++) ab[i] = Math.abs(ab[i]);
  const fast = twice(ab, biquad('low', 420, sr)), slow = twice(ab, biquad('low', 45, sr)); let top = 0; for (let i = 0; i < n; i += 7) if (slow[i] > top) top = slow[i];
  const y = new Float32Array(n); for (let i = 0; i < n; i++) { const m = slow[i] > top * .02 ? Math.min(2, Math.max(.35, Math.max(0, fast[i]) / slow[i])) : 1; y[i] = voice[i] + wind[i] * (1 + (m - 1) * .65); }
  return y;
}
function esses(w, sr, db) { if (!db) return w;                                                   // S, SH, F and T, brought up to the level she gives them
  const hi = twice(w, biquad('high', 3600, sr)), n = w.length, sq = new Float32Array(n), all = new Float32Array(n); for (let i = 0; i < n; i++) { sq[i] = hi[i] * hi[i]; all[i] = w[i] * w[i]; }
  const k = biquad('low', 28, sr, .6), a = twice(sq, k), b = twice(all, k), s = new Float32Array(n); for (let i = 0; i < n; i++) s[i] = Math.min(1, Math.max(0, (Math.max(0, a[i]) / Math.max(1e-10, b[i]) - .45) / .35));
  const t = twice(s, biquad('low', 40, sr, .6)), g = 10 ** (db / 20) - 1; for (let i = 0; i < n; i++) w[i] *= 1 + g * Math.min(1, Math.max(0, t[i])); return w;
}

/* word by word: a gentle rise and fall in loudness, and how whispered each small word is */
function spreadOver(n, sr, notes, f) { const o = new Float32Array(n); for (const w of notes) { const v = f(w); if (v) o.fill(v, Math.max(0, w.a | 0), Math.min(n, w.b | 0)); } const s = biquad('low', 14, sr, .55); return twice(o, s); }
const blanket = (n, sr, notes) => { const o = spreadOver(n, sr, notes, w => w.hush); for (let i = 0; i < n; i++) o[i] = Math.max(0, o[i]); return o; };
/* how strongly each word is said: every word is weighed at its vowel, then the ones that matter are brought up and the small ones let down, keeping a share of the voice's own balance */
function level(y, sr, bits, at, own = .22) {
  const e = loudness(y, sr), all = bits.map((b, i) => {
    const N = (b.notes || []).filter(w => w.vs !== undefined && w.loud !== undefined); let s = 0, c = 0;
    for (const w of N) { const v = [], a = w.main ? w.vs - .03 * sr : w.a + .012 * sr, b = w.main ? w.ve + .01 * sr : w.b - .012 * sr; for (let q = Math.floor((at[i] + a) / HP); q * HP <= at[i] + b && q < e.length; q++) if (q >= 0) v.push(e[q]); v.sort((p, q) => q - p); w.is = v[Math.min(v.length - 1, Math.round(.03 * sr / HP))] ?? -20; if (w.main > 1) w.by = Math.max(0, w.by); const g = w.small ? .4 : 1; s += g * (Math.max(-13, w.is) - w.by - w.loud); c += g; }
    return { N, ref: c ? s / c : 0 };
  }), some = all.filter(q => q.N.length), mean = some.reduce((n, q) => n + q.ref, 0) / (some.length || 1);
  all.forEach(({ N, ref }, i) => {
    if (!N.length) return; const at0 = .5 * ref + .5 * mean; for (const w of N) w.gain = Math.max(-6, Math.min(w.small ? Math.max(1.5, Math.min(14, (w.loud + at0 - w.is - 4) * .9)) : 7, (1 - own) * (w.loud + w.by + at0 - w.is)));
    const n = bits[i].x.length, g = spreadOver(n, sr, N, w => w.gain); for (let q = 0; q < n; q++) y[at[i] + q] *= 10 ** (g[q] / 20);
  }); return y;
}

/* beside a voiceless sound (p, t, k, s, h ...) a soft voice starts late and lets go early */
function edges(f0, step, n, sr, [before, after, much]) {
  const m = f0.length, B = Math.max(1, before * sr / step), A = Math.max(1, after * sr / step), d = new Float32Array(m), o = new Float32Array(n); let q = 99; const run = []; for (let i = 0; i < m;) { let j = i; while (j < m && !!f0[j] === !!f0[i]) j++; if (!f0[i] && j - i < 4) for (let k = i; k < j; k++) run[k] = 1; else for (let k = i; k < j; k++) run[k] = f0[i] ? 1 : 0; i = j; }
  for (let i = 0; i < m; i++) { q = run[i] ? q + 1 : 0; d[i] = Math.max(0, 1 - q / A); } q = 99; for (let i = m - 1; i >= 0; i--) { q = run[i] ? q + 1 : 0; d[i] = Math.max(d[i], Math.max(0, 1 - q / B)); }
  for (let i = 0; i < n; i++) o[i] = much * d[Math.min(m - 1, i / step | 0)]; return o;
}

/* p, t, k, b, d, g: a clean silence, then a clear pop. want: how far above (dB) the vowel beside it the pop should stand, [voiceless, voiced, most it may be raised] */
function crisp(y, sr, bits, at, want) {
  const hi = run(run(y, biquad('high', 1000, sr)), biquad('high', 1000, sr, 1)), up = twice(y, biquad('high', 700, sr)); for (let i = 0; i < hi.length; i++) hi[i] = Math.abs(hi[i]); const e = twice(hi, biquad('low', 200, sr)), ms = t => Math.round(t * sr / 1000), n = y.length, G = new Float32Array(n).fill(1), hiss = new Uint8Array(n); // S, SH, F are loud up there and are no measure for a pop
  bits.forEach((b, i) => { for (const s of b.cons || []) hiss.fill(1, Math.max(0, at[i] + s.a - ms(10) | 0), Math.min(n, at[i] + s.b + ms(14) | 0)); for (const s of b.pops || []) {
    const A = Math.max(at[i], at[i] + s.a | 0), Z = Math.min(at[i] + b.x.length, at[i] + s.b | 0); if (Z - A < ms(10)) continue; let top = A; for (let q = A; q < Z; q++) if (e[q] > e[top]) top = q;
    let on = top; while (on > A - ms(4) && on > 1 && e[on] > e[top] * .35) on--; const pre = []; for (let q = Math.max(0, on - ms(26)); q < on - ms(3); q += 8) pre.push(e[q]); pre.sort((p, q) => p - q); const quiet = pre[pre.length >> 1] ?? 0; if (quiet > e[top] * .42) continue;
    let ref = 0; for (let q = Math.max(at[i], A - ms(110)); q < Math.min(at[i] + b.x.length, Z + ms(130)); q++) if ((q < on - ms(20) || q > top + ms(26)) && e[q] > ref && !hiss[q]) ref = e[q]; if (!ref) continue;
    const g = Math.min(10 ** (want[2] / 20), Math.max(1, ref * 10 ** (want[s.v ? 1 : 0] / 20) / (e[top] + 1e-9))), hush = s.v ? .55 : .22, from = Math.max(at[i], on - ms(s.v ? 30 : 48));
    for (let q = from; q < on; q++) { if (e[q] > ref * .5) continue; const u = Math.min(1, (q - from) / ms(10)); G[q] = Math.min(G[q], 1 - (1 - hush) * u); }
    for (let q = on; q < Math.min(n, top + ms(40)); q++) { const u = q < top + ms(3) ? Math.min(1, (q - on + 1) / ms(.7)) : Math.exp(-(q - top - ms(3)) / ms(7)); G[q] = Math.max(G[q], 1 + (g - 1) * u); }
  } });
  for (let i = 0; i < n; i++) y[i] = G[i] > 1 ? y[i] + (G[i] - 1) * up[i] : y[i] * G[i]; return y;
}

/* carry the voice across the little valleys between words, the way she does. [from, slope, most]: dB below her loudest where it starts, dB given per dB, most dB */
function glue(y, sr, [from, slope, most]) {
  const m = Math.ceil(y.length / HP) + 1, w = Math.round(sr * .013), P = new Float64Array(y.length + 1), e = new Float32Array(m); for (let i = 0; i < y.length; i++) P[i + 1] = P[i] + y[i] * y[i];
  for (let i = 0; i < m; i++) { const a = Math.max(0, i * HP - w), b = Math.min(y.length, i * HP + w); e[i] = b > a ? 10 * Math.log10((P[b] - P[a]) / (b - a) + 1e-12) : -120; }
  const v = [...e].filter(q => q > -70).sort((a, b) => a - b), top = v[Math.floor(v.length * .95)] ?? 0, g = Float32Array.from(e, q => { const d = top - q - from; return d <= 0 ? 0 : d > 34 ? 0 : Math.min(most, d * slope) * Math.min(1, (34 - d) / 8); });
  const s = Float32Array.from(g, (_, i) => (g[Math.max(0, i - 1)] + 2 * g[i] + g[Math.min(m - 1, i + 1)]) / 4); for (let i = 0; i < y.length; i++) { const u = i / HP, k = u | 0; y[i] *= 10 ** ((s[k] + (s[Math.min(m - 1, k + 1)] - s[k]) * (u - k)) / 20); } return y;
}

/* breath without any added hiss: whatever in the voice does not repeat from one beat to the next IS her breath, so turn that part up.
   amt: how much above 1.8 kHz while she speaks; ends: 0..1, where she lets the voice go and only the breath is left */
function breathOut(x, note, ends, sr, [amt, let_, most]) {
  const n = x.length, air = new Float32Array(n), v = new Float32Array(n); let f = 0;
  for (let i = 0; i < n; i++) { const g = note[i / HP | 0], want = g > 0 ? 1 : 0; if (g > 0) f = f ? f + (g - f) * .004 : g; v[i] = (i ? v[i - 1] : 0) + (want - (i ? v[i - 1] : 0)) * .004; if (!f) { air[i] = x[i]; continue; } const p = i - sr / f, k = Math.floor(p); const old = k > 0 && k + 1 < n ? x[k] + (x[k + 1] - x[k]) * (p - k) : 0; air[i] = x[i] - old * v[i]; }
  const hi = twice(air, biquad('high', 1500, sr, .6)), y = new Float32Array(n);
  for (let i = 0; i < n; i++) { const e = Math.min(1, ends[i]) * most; y[i] = x[i] * (1 - e) + hi[i] * amt * (1 - e) * v[i] + air[i] * e * (1 + (let_ - 1) * v[i]); } return y;
}

/* how open her mouth sounds, every hundredth of a second: the level (dB) of the band that only an open mouth lets out */
export function openness(x, sr) { const hi = biquad('high', 380, sr), lo = biquad('low', 2600, sr), y = run(run(run(run(x, hi), hi), lo), lo), h = Math.round(sr / 100), w = Math.round(sr * .008), n = Math.floor(x.length / h), o = new Float32Array(n); for (let i = 0; i < n; i++) { let s = 1e-9; const a = Math.max(0, i * h - w), b = Math.min(x.length, i * h + w); for (let q = a; q < b; q++) s += y[q] * y[q]; o[i] = 10 * Math.log10(s / (b - a)); } return o; }

/* everything together. bits: [{ x, gap, text }], gap in seconds of silence after it.
   V: the voice's own settings; each phrase can carry a mood { lift, range, fall }; user: { pitch, air } */
export function finish(bits, sr, V, user = {}) {
  const T = bits.map(b => track(b.x, sr)), mid = middle(T.flatMap(t => [...t.f0])) || V.pitch, shift = 12 * Math.log2(V.pitch * (user.pitch || 1) / mid);
  let n = 0; for (const b of bits) n += b.x.length + Math.round(b.gap * sr);
  const clean = new Float32Array(n), ends = new Float32Array(n), hard = new Float32Array(n), note = new Float32Array(Math.ceil(n / HP) + 1), con = V.cons ? new Float32Array(Math.ceil(n / HP) + 1) : null, at = []; let p = 0;
  bits.forEach((b, i) => {
    const mood = b.mood || {};
    let x; const ask = /\?["'\u201d\u2019)]*\s*$/.test(b.text || ''), lastBit = i === bits.length - 1 || /[.!?]["'\u201d\u2019)]*\s*$/.test(b.text || ''), lead = 0; x = retune(b.x, sr, T[i], mid, { shift: shift + (mood.lift || 0), range: V.range * (b.notes ? 1 : mood.range || 1), rise: b.notes ? b.ask * (V.ask || 3) : ask ? 2 : 0, fall: b.notes ? (b.drop || 0) * ((V.drop ?? 2.4) + (mood.fall || 0)) : lastBit && !ask ? mood.fall || 0 : 0, notes: b.notes, own: V.own ?? .2, fry: V.fry ? b.fry : null, slow: V.fry || undefined, size: V.size || 1, flat: V.flat ?? .2, lift: mood.lift || 0, drop: b.drop ?? 1 });
    const full = b.gap >= .33 || i === bits.length - 1, len = Math.min(x.length, Math.round((V.fades ? V.fades[full ? 0 : 1] : full ? .30 : .17) * sr)), amt = V.fade * (full ? 1 : .6), low = b.notes && blanket(x.length, sr, b.notes), rim = V.edge && edges(T[i].f0, T[i].step, x.length, sr, V.edge); at.push(p); if (rim) hard.set(rim, p); if (con) for (const s of b.cons || []) { const e = sr * .007; for (let q = Math.max(0, Math.ceil((p + s.a - e) / HP)); q * HP < p + s.b + e && q < con.length; q++) { const d = Math.min(q * HP - (p + s.a - e), p + s.b + e - q * HP), w = Math.min(1, d / (2 * e)); if (w > con[q] % 1) con[q] = s.c + 1 + Math.min(.99, w * .99); } } if (T[i].out) for (let q = 0; q < x.length; q += HP) note[(p + q) / HP | 0] = T[i].out[Math.min(T[i].n - 1, q / T[i].step | 0)];
    for (let q = 0; q < x.length; q++) { const u = q - (x.length - len), z = u > 0 ? (u / len) ** 1.3 * amt : 0; ends[p + q] = low ? Math.max(z, low[q]) : z; clean[p + q] = x[q] * (1 - .30 * z); }
    p += x.length + Math.round(b.gap * sr);
  });
  const src = V.breath ? breathOut(clean, note, ends, sr, [V.breath[0] * (user.air || 1), V.breath[1], V.breath[2]]) : clean, none = V.breath ? new Float32Array(n) : ends;
  const y = level(esses(breathe(src, sr, none, V, V.breath ? 1 : user.air || 1, hard, note, con), sr, V.eqS ? 0 : V.sib), sr, bits, at); if (V.glue) glue(y, sr, V.glue); if (V.crisp) crisp(y, sr, bits, at, V.crisp); let top = 0; const bag = []; for (let i = 0; i < n; i += 5) bag.push(Math.abs(y[i])); bag.sort((a, b) => a - b); top = bag[Math.floor(bag.length * .999)] || 1;
  for (let i = 0; i < n; i++) y[i] = Math.tanh(y[i] / top * .765) * .93;
  return { sound: y, clean, at };
}
