// Claudia's ears. She listens to her own voice: where her lips and jaw should be, when each word is said, and how open the sound is.
// lips: a tiny copy of the listening half of EdTalk (tanshuai0219, Apache-2.0), trained on her own practice speech.
// timing: a small net that knows the sounds of English, taught with speech whose timing was known exactly.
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

/* sound -> 32 bands, 100 looks a second, each about 21 thousandths of a second wide */
const RATE = 100;
export function hear(x, sr, net) {
  const n = sr > 30000 ? 1024 : 512, K = n / 2 + 1, T = Math.ceil(x.length / sr * RATE), B = net.bands, re = new Float32Array(n), im = new Float32Array(n), P = new Float32Array(K), F = new Float32Array(T * B), tot = new Float32Array(T);
  const mel = f => 2595 * Math.log10(1 + f / 700), hz = m => 700 * (10 ** (m / 2595) - 1), edge = Array.from({ length: B + 2 }, (_, i) => hz(mel(80) + (mel(7600) - mel(80)) * i / (B + 1))), W = Array.from({ length: n }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / n));
  const bank = Array.from({ length: B }, (_, b) => { const a = []; for (let k = 0; k < K; k++) { const f = k * sr / n, v = Math.min((f - edge[b]) / (edge[b + 1] - edge[b]), (edge[b + 2] - f) / (edge[b + 2] - edge[b + 1])); if (v > 0) a.push(k, v); } return a; });
  for (let t = 0; t < T; t++) {
    const s = Math.round(t / RATE * sr) - n / 2; for (let i = 0; i < n; i++) { const p = s + i; re[i] = p >= 0 && p < x.length ? x[p] * W[i] : 0; im[i] = 0; } fft(re, im);
    let all = 0; for (let k = 0; k < K; k++) all += P[k] = (re[k] * re[k] + im[k] * im[k]) / n; tot[t] = all; for (let b = 0; b < B; b++) { let v = 0; const a = bank[b]; for (let i = 0; i < a.length; i += 2) v += P[a[i]] * a[i + 1]; F[t * B + b] = v; }
  }
  const loud = Float32Array.from(tot).sort()[Math.min(T - 1, Math.floor(T * .95))] + 1e-9; for (let t = 0; t < T; t++) for (let b = 0; b < B; b++) F[t * B + b] = (Math.log10(F[t * B + b] / loud + 1e-5) - net.mean[b]) / net.dev[b];
  return F;
}
/* six numbers for the lips, with small shakes settled */
export function lips(F, net) {
  const h = net.ask(F), T = h.length / 6, y = new Float32Array(T * 6), g = [.06, .24, .4, .24, .06]; for (let t = 0; t < T; t++) for (let c = 0; c < 6; c++) { let v = 0; for (let j = -2; j <= 2; j++) v += g[j + 2] * h[Math.min(T - 1, Math.max(0, t + j)) * 6 + c]; y[t * 6 + c] = v; }
  return y;
}
export function openness(x, sr) { const hi = biquad('high', 380, sr), lo = biquad('low', 2600, sr), y = run(run(run(run(x, hi), hi), lo), lo), h = Math.round(sr / 100), w = Math.round(sr * .008), n = Math.floor(x.length / h), o = new Float32Array(n); for (let i = 0; i < n; i++) { let s = 1e-9; const a = Math.max(0, i * h - w), b = Math.min(x.length, i * h + w); for (let q = a; q < b; q++) s += y[q] * y[q]; o[i] = 10 * Math.log10(s / (b - a)); } return o; }

/* when is each sound said? `row` lists the sounds she was asked for: [which sound, may it be left out]. Returns [from, to) for each in hundredths of a second, and how sure it is */
export function timing(F, net, row) {
  const C = net.sounds.length, L = net.ask(F), T = L.length / C, K = row.length, fit = new Float32Array(T * C);
  for (let t = 0; t < T; t++) { let m = -1e9, s = 0; for (let c = 0; c < C; c++) m = Math.max(m, L[t * C + c]); for (let c = 0; c < C; c++) s += Math.exp(L[t * C + c] - m); s = m + Math.log(s); for (let c = 0; c < C; c++) fit[t * C + c] = Math.max(-9, L[t * C + c] - s - .6 * net.usual[c]); }
  // silence is silence: where there is next to no sound, only a pause (or the held breath of a p, t or k) will do
  const B2 = net.bands, soft = net.sounds.map(c => c === '_' ? 0 : 'ptkbdɡfθhs'.includes(c) ? .25 : 1); for (let t = 0; t < T; t++) { let e = 1e-9; for (let b = 0; b < B2; b++) e += Math.max(1e-9, 10 ** (F[t * B2 + b] * net.dev[b] + net.mean[b]) - 1e-5); const q = 4 * Math.min(1, Math.max(0, (-27 - 10 * Math.log10(e)) / 8)); if (q) { for (let c = 0; c < C; c++) fit[t * C + c] -= q * soft[c]; fit[t * C] += q * .5; } }
  let D = new Float32Array(K).fill(-1e9), N = new Float32Array(K); const B = new Uint8Array(T * K), GO = -.6, SKIP = -.2; D[0] = fit[row[0][0]]; if (row[0][1] && K > 1) D[1] = fit[row[1][0]];
  for (let t = 1; t < T; t++) {
    for (let j = 0; j < K; j++) { let v = D[j], b = 0; if (j > 0 && D[j - 1] + GO > v) { v = D[j - 1] + GO; b = 1; } if (j > 1 && row[j - 1][1] && D[j - 2] + GO + SKIP > v) { v = D[j - 2] + GO + SKIP; b = 2; } N[j] = v + fit[t * C + row[j][0]]; B[t * K + j] = b; }
    [D, N] = [N, D];
  }
  let j = K > 1 && row[K - 1][1] && D[K - 2] > D[K - 1] ? K - 2 : K - 1; const sure = D[j] / T, out = row.map(() => null); for (let t = T - 1; t >= 0; t--) { out[j] ? out[j][0] = t : out[j] = [t, t + 1]; j -= B[t * K + j]; } return { at: out, sure, T };
}
export function openNet(j, bytes, engine) { // numbers are kept in two bytes each; the engine does the sums
  const all = new Int16Array(bytes); let p = 0; return { ...j, data: null, layers: null, ask: engine.net(j.layers.map(l => { const n = l.in * l.out * l.k, w = Float32Array.from(all.subarray(p, p + n), v => v * l.ws); p += n; const b = Float32Array.from(all.subarray(p, p + l.out), v => v * l.bs); p += l.out; return { w, b, in: l.in, k: l.k, gap: l.gap, out: l.out }; })) };
}
