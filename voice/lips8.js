// Listens to her voice and says where the lips and jaw should be, 100 times a second.
// A tiny copy of the listening half of EdTalk (tanshuai0219, Apache-2.0), trained on her own practice speech.
import { fft } from './tone8.js';
const RATE = 100;
export function lips(x, sr, net) {
  const n = sr > 30000 ? 1024 : 512, K = n / 2 + 1, T = Math.ceil(x.length / sr * RATE), B = net.bands, re = new Float32Array(n), im = new Float32Array(n), P = new Float32Array(K), F = new Float32Array(T * B), tot = new Float32Array(T);
  // sound -> 32 bands, each look about 23 thousandths of a second wide
  const mel = f => 2595 * Math.log10(1 + f / 700), hz = m => 700 * (10 ** (m / 2595) - 1), edge = Array.from({ length: B + 2 }, (_, i) => hz(mel(80) + (mel(7600) - mel(80)) * i / (B + 1))), W = Array.from({ length: n }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / n));
  const bank = Array.from({ length: B }, (_, b) => { const a = []; for (let k = 0; k < K; k++) { const f = k * sr / n, v = Math.min((f - edge[b]) / (edge[b + 1] - edge[b]), (edge[b + 2] - f) / (edge[b + 2] - edge[b + 1])); if (v > 0) a.push(k, v); } return a; });
  for (let t = 0; t < T; t++) {
    const s = Math.round(t / RATE * sr) - n / 2; for (let i = 0; i < n; i++) { const p = s + i; re[i] = p >= 0 && p < x.length ? x[p] * W[i] : 0; im[i] = 0; } fft(re, im);
    let all = 0; for (let k = 0; k < K; k++) all += P[k] = (re[k] * re[k] + im[k] * im[k]) / n; tot[t] = all; for (let b = 0; b < B; b++) { let v = 0; const a = bank[b]; for (let i = 0; i < a.length; i += 2) v += P[a[i]] * a[i + 1]; F[t * B + b] = v; }
  }
  const loud = Float32Array.from(tot).sort()[Math.min(T - 1, Math.floor(T * .95))] + 1e-9; for (let t = 0; t < T; t++) for (let b = 0; b < B; b++) F[t * B + b] = (Math.log10(F[t * B + b] / loud + 1e-5) - net.mean[b]) / net.dev[b];
  // bands -> six numbers, through four small layers
  let h = F, wide = B;
  net.layers.forEach(({ w, b, k, gap, out }, L) => {
    const y = new Float32Array(T * out), half = (k - 1) / 2, lastOne = L === net.layers.length - 1;
    for (let t = 0; t < T; t++) for (let j = 0; j < k; j++) { const q = t + (j - half) * gap; if (q < 0 || q >= T) continue; for (let i = 0; i < wide; i++) { const v = h[q * wide + i]; if (v) { const o = (j * wide + i) * out, p = t * out; for (let c = 0; c < out; c++) y[p + c] += v * w[o + c]; } } }
    for (let t = 0; t < T; t++) for (let c = 0; c < out; c++) { let v = y[t * out + c] + b[c]; if (!lastOne) { if (v < 0) v *= .2; if (wide === out) v += h[t * out + c]; } y[t * out + c] = v; }
    h = y; wide = out;
  });
  // settle small shakes, and close the lips fully in silence
  const y = new Float32Array(T * 6), g = [.06, .24, .4, .24, .06]; for (let t = 0; t < T; t++) for (let c = 0; c < 6; c++) { let v = 0; for (let j = -2; j <= 2; j++) v += g[j + 2] * h[Math.min(T - 1, Math.max(0, t + j)) * 6 + c]; y[t * 6 + c] = v; }
  return y;
}
export function openNet(j, bytes) { // numbers are kept in two bytes each
  const all = new Int16Array(bytes); let p = 0; return { bands: j.bands, mean: j.mean, dev: j.dev, layers: j.layers.map(l => { const n = l.in * l.out * l.k, w = Float32Array.from(all.subarray(p, p + n), v => v * l.ws); p += n; const b = Float32Array.from(all.subarray(p, p + l.out), v => v * l.bs); p += l.out; return { w, b, k: l.k, gap: l.gap, out: l.out }; }) };
}
