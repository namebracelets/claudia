/* Runs the voice itself: words in, sound out. Weights: Kyutai Pocket TTS (CC BY 4.0). The engine (pocket.wasm) was written for this page. */

/* ---- opening the packages. Each is an empty WebAssembly file with the squeezed numbers in its one section ---- */
const inside = b => { let i = 9, n = 0, s = 0, c; do { c = b[i++]; n |= (c & 127) << s; s += 7; } while (c & 128); return b.subarray(i + 1 + b[i], i + n); };
async function pour(files, sink) { const r = new Blob(files.map(inside)).stream().pipeThrough(new DecompressionStream('deflate')).getReader(); let at = 0; for (;;) { const { done, value } = await r.read(); if (done) return at; sink(value, at); at += value.length; } }
const HALF = (() => { const o = new Float32Array(65536); for (let h = 0; h < 65536; h++) { const e = h >> 10 & 31, m = h & 1023; o[h] = (h & 32768 ? -1 : 1) * (e ? 2 ** (e - 15) * (1 + m / 1024) : 2 ** -14 * m / 1024); } return o; });
let table = null; const half = u => { table ||= HALF(); const o = new Float32Array(u.length); for (let i = 0; i < u.length; i++) o[i] = table[u[i]]; return o; };

async function start(wasm) { const { instance } = await WebAssembly.instantiate(wasm, {}), X = instance.exports; return { X, F: (p, n) => new Float32Array(X.memory.buffer, p, n), U: (p, n) => new Uint8Array(X.memory.buffer, p, n) }; }
async function fill({ X, F, U }, part, files) {
  const p = X.grab(part.size + 64); if (!p) throw Error('out of memory');
  if (part.lay.length === 1 && !part.lay[0][2]) { await pour(files, (v, at) => U(p + at, v.length).set(v)); return p; }
  const raw = new Uint8Array(part.raw); await pour(files, (v, at) => raw.set(v, at)); let i = 0;
  for (const [at, n, two] of part.lay) { if (two) { const u = new Uint16Array(raw.slice(i, i + n / 2).buffer); F(p + at, n / 4).set(half(u)); i += n / 2; } else { U(p + at, n).set(raw.subarray(i, i + n)); i += n; } } return p;
}

/* the mind: written words -> 32 numbers for every 80 thousandths of a second of speech */
export async function mind(wasm, part, files, room = 700) {
  const M = await start(wasm), { X, F } = M, p = await fill(M, part, files); if (!X.maker(p, room)) throw Error('out of memory'); const BIT = 32, box = X.grab(BIT * 4096); let ready = 0;
  /* desks in the engine's memory, where other work can be laid down for it; a longer line gets a bigger desk */
  const desks = [], desk = (i, n) => { const d = desks[i] ||= { p: 0, n: 0 }; if (d.n < n) { d.n = Math.ceil(n * 1.3 / 16) * 16; d.p = X.grab(d.n * 4); if (!d.p) throw Error('out of memory'); } return d.p; };
  return {
    /* a small listening net: hand over its numbers once, then ask as often as you like */
    net(layers) { const L = layers.map(l => { const n = l.in * l.k, W = X.grab(n * l.out * 4), b = X.grab(l.out * 4 + 16); if (!W || !b) throw Error('out of memory'); const w = F(W, n * l.out); for (let r = 0; r < l.out; r++) for (let i = 0; i < n; i++) w[r * n + i] = l.w[i * l.out + r]; F(b, l.out).set(l.b); return { ...l, w: null, W, B: b }; }); return x => { const T = x.length / L[0].in, most = Math.max(...L.map(l => Math.max(l.in, l.out))) * T + 16; let a = desk(0, most), b = desk(1, most); F(a, x.length).set(x); L.forEach((l, i) => { X.layer(a, T, l.in, l.k, l.gap, l.out, l.W, l.B, i === L.length - 1 ? 1 : 0, b); [a, b] = [b, a]; }); return F(a, T * L[L.length - 1].out).slice(); }; },
    /* one long filter over a whole line */
    fir(x, h) { const n = x.length, m = h.length, c = m >> 1, a = desk(2, n + m + 32), b = desk(3, n + 16), k = desk(4, m), v = F(a, n + m + 32); v.fill(0); v.set(x, c); F(k, m).set(h); X.fir(a, n, k, m, b); return F(b, n).slice(); },
    /* the sample of her voice, heard once; `tell` is called as it goes */
    async learn(s, tell) { X.setpos(0); for (let i = 0; i < s.length; i += BIT * 1024) { const c = s.subarray(i, i + BIT * 1024); F(box, c.length).set(c); X.feed(box, c.length / 1024); if (tell) await tell((i + c.length) / s.length); } X.keep_(); ready = X.where(); },
    /* put what she remembers of the sample on a shelf, or take another one down */
    store() { const n = X.bank(), p = X.grab(n); if (!p) throw Error('out of memory'); X.store(p); return { p, n: ready }; }, recall(s) { X.recall(s.p, s.n); ready = s.n; },
    *make(e, { temp = .4, steps = 2, after = 3, most = 300, rnd, end = -4 }) {
      X.setpos(ready); for (let i = 0; i < e.length; i += BIT * 1024) { const c = e.subarray(i, i + BIT * 1024); F(box, c.length).set(c); X.feed(box, c.length / 1024); } most = Math.min(most, room - X.where() - 2);
      let stop = -1; const s = Math.sqrt(temp); for (let k = 0; k < most; k++) { const z = X.step(k ? 0 : 1); if (stop < 0 && z > end) stop = k; if (stop >= 0 && k >= stop + after) return; const l = F(X.latp(), 32); for (let i = 0; i < 32; i++) l[i] = rnd() * s; X.flow(steps); yield F(X.latp(), 32).slice(); }
    },
  };
}
/* the throat: those numbers -> 1920 samples of sound each, 24,000 a second. which: 1 the front half, 2 the back half, 3 both */
export async function throat(wasm, part, files, which = 3) {
  const M = await start(wasm), { X, F } = M, p = await fill(M, part, files); if (!X.player(p, which)) throw Error('out of memory');
  return {
    hush: () => X.hush(), play(l) { const n = l.length / 32, y = new Float32Array(n * 1920); for (let i = 0; i < n; i++) { F(X.dlatp(), 32).set(l.subarray(i * 32, i * 32 + 32)); X.play(); y.set(F(X.pcmp(), 1920), i * 1920); } return y; },
    front(l) { F(X.dlatp(), 32).set(l); X.front(); return F(X.midp(), 8192).slice(); }, back(m, y, at) { F(X.midp(), 8192).set(m); X.back(); y.set(F(X.pcmp(), 1920), at); },
  };
}

/* the book: what each piece of a word means to her, and the sample she speaks from */
export async function book([words, sample], file) { const b = new Uint8Array(words + sample * 2); await pour([file], (v, at) => b.set(v, at)); const n = words / 1028, size = new Float32Array(b.slice(0, n * 4).buffer), num = new Int8Array(b.buffer, n * 4, n * 1024); return { sample: half(new Uint16Array(b.slice(words).buffer)), mean(ids) { const o = new Float32Array(ids.length * 1024); ids.forEach((id, k) => { const s = size[id], a = id * 1024; for (let i = 0; i < 1024; i++) o[k * 1024 + i] = num[a + i] * s; }); return o; } }; }
/* her moods: a sample of her own speech for each, all in one package */
export async function samples(file, raw) { const b = new Uint8Array(raw); await pour([file], (v, at) => b.set(v, at)); return (at, looks) => half(new Uint16Array(b.slice(at, at + looks * 2048).buffer)); }
/* the best way to split a text into the pieces she knows */
export function splitter(pieces) {
  const map = new Map(pieces.map(([p, s], i) => [p, [i, s]]));
  return text => { const t = [...('\u2581' + text.replace(/ /g, '\u2581'))], n = t.length, B = [[0, 0, -1]]; for (let i = 0; i < n; i++) { if (!B[i]) continue; let s = ''; for (let j = i; j < Math.min(n, i + 24); j++) { s += t[j]; const h = map.get(s); if (h && h[1] > -90 && (!B[j + 1] || B[i][0] + h[1] > B[j + 1][0])) B[j + 1] = [B[i][0] + h[1], i, h[0]]; } B[i + 1] ||= [B[i][0] - 20, i, 0]; } const o = []; for (let k = n; k > 0; k = B[k][1]) o.push(B[k][2]); return o.reverse(); };
}
/* chance, but the same chance every time for the same seed */
export const dice = seed => { let a = seed >>> 0 || 1, spare = null; const u = () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; return () => { if (spare !== null) { const s = spare; spare = null; return s; } const r = Math.sqrt(-2 * Math.log(1 - u())), q = 2 * Math.PI * u(); spare = r * Math.sin(q); return r * Math.cos(q); }; };
