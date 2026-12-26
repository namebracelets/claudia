// Claudia's voice. Text goes in; sound, lip movement and the time of every word come out.
// Runs in a worker so her face never freezes while it thinks.
// Speech: Piper (LibriTTS-R voice, CC BY 4.0). Everything after that is shaped here, in tone.js and lips.js.
import * as ort from './ort.js';
import { phonemize } from './phonemizer.js';
import { finish, openness } from './tone8.js';
import { lips, openNet } from './lips8.js';

ort.env.wasm.numThreads = 1;
ort.env.logLevel = 'error';
let session = null, info = null, net = null, queue = Promise.resolve(), skip = 0;
const HOP = 256; // samples per step of the voice's own clock

/* the voice is kept as text (base64), so turn it back into numbers */
const CODE = new Uint8Array(128); [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'].forEach((c, i) => { CODE[c.charCodeAt(0)] = i; });
function unpack(t, size) { const o = new Uint8Array(t.length / 4 * 3); for (let i = 0, j = 0; i < t.length; i += 4) { const v = CODE[t[i]] << 18 | CODE[t[i + 1]] << 12 | CODE[t[i + 2]] << 6 | CODE[t[i + 3]]; o[j++] = v >> 16; o[j++] = v >> 8; o[j++] = v; } return o.slice(0, size); }

async function load() {
  info = await (await fetch('voice8.json')).json();
  const { files } = info, total = files.reduce((a, f) => a + f[1], 0), got = files.map(() => 0); let shown = -1;
  const tick = () => { const p = Math.min(99, Math.round(100 * got.reduce((a, b) => a + b, 0) / total)); if (p !== shown) postMessage({ t: 'load', p: shown = p }); };
  const [wasm, a, b, l] = await Promise.all(files.map(async ([url], i) => {
    const r = await fetch(url); if (!r.ok) throw new Error(`${url} ${r.status}`);
    const parts = [], reader = r.body.getReader(); for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got[i] += value.length; tick(); }
    const out = new Uint8Array(got[i]); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out;
  }));
  const j = JSON.parse(new TextDecoder().decode(l)); net = openNet(j, unpack(new TextEncoder().encode(j.data), j.data.length / 4 * 3 & ~1).buffer);
  const graph = unpack(a, info.bytes[0]), small = unpack(b, info.bytes[1]);
  // each number is stored in one byte; open it back up
  const { sizes, block } = info, full = new Float32Array(sizes.reduce((a, b) => a + b, 0)); let p = 0, o = 0;
  for (const n of sizes) {
    const blocks = Math.ceil(n / block), scale = new Float32Array(small.buffer, p, blocks); p += blocks * 4;
    const v = new Int8Array(small.buffer, p, n); p += (n + 3) & ~3;
    for (let k = 0, i = 0; k < blocks; k++) { const s = scale[k], end = Math.min(n, i + block); for (; i < end; i++) full[o + i] = v[i] * s; } o += n;
  }
  ort.env.wasm.wasmBinary = wasm.buffer;
  session = await ort.InferenceSession.create(graph, { executionProviders: ['wasm'], graphOptimizationLevel: 'all', externalData: [{ path: 'w', data: new Uint8Array(full.buffer) }] });
  await run('hˈaɪ.', 1.2, 0); // the first run is slow, so get it out of the way
}

/* ---- text -> phrases. She always pauses at punctuation: a comma, then a little longer for a full stop ---- */
const GAP = { ',': .25, ';': .30, ':': .30, '—': .28, '.': .36, '!': .38, '?': .40 };
export function phrases(text) {
  const out = [], t = text.replace(/[\p{Extended_Pictographic}\u200d\ufe0f\u{1f3fb}-\u{1f3ff}\u{1f1e6}-\u{1f1ff}]+/gu, ' ').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d"\[\]]/g, ' ').replace(/\u2026|\.{2,}/g, '.').replace(/\s*\u2014\s*|\s+[\u2013-]+\s+/g, ' — ').replace(/\s*[()]\s*/g, m => /\(/.test(m) ? ', ' : ' ').replace(/ ,/g, ',');
  let at = 0; for (const part of t.split(/(?<=[,.;:!?—]['\s])|\n+/)) {
    const i = t.indexOf(part, at); at = i + part.length; const say = part.replace(/[—\s]+$/, '').trim(); if (!/[\p{L}\p{N}]/u.test(say)) continue;
    const m = part.trim().match(/([,.;:!?—])['\s]*$/); const lean = say.match(/\u2063([\p{L}\p{N}'-]+)/u)?.[1]?.toLowerCase(), clean = say.replace(/\u2063/g, ''); out.push({ lean, say: /[,.;:!?]$/.test(clean) ? clean : clean + (m?.[1] === '—' ? ',' : '.'), gap: m ? GAP[m[1]] : .3, at: i / Math.max(1, t.length) });
  }
  // two scraps in a row ("Oh, no,") are said in one breath's worth of time, so shorten the pause between them a little
  out.forEach((p, i) => { const n = out[i + 1]; if (n && p.gap <= .25 && p.say.length < 5 && n.say.length < 5) p.gap = .16; });
  return out;
}

/* small words are often run together ("with the", "that's a") and numbers fall apart into several, so work out which written words each spoken one covers */
const bare = s => s.normalize('NFD').replace(/[ˈˌː\s_]/g, ''), solo = new Map();
const far = (a, b) => { const d = Array.from({ length: b.length + 1 }, (_, j) => j); for (let i = 1; i <= a.length; i++) { let p = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const q = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1)); p = q; } } return d[b.length] / Math.max(1, a.length, b.length); };
async function match(said, spelt) {
  const own = []; for (const w of spelt) { if (!solo.has(w)) solo.set(w, bare((await phonemize(w, 'en-us')).join(''))); own.push(solo.get(w)); } if (solo.size > 3000) solo.clear();
  const S = said.map(bare), n = S.length, m = own.length, best = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(1e9)), via = Array.from({ length: n + 1 }, () => []); best[0][0] = 0;
  for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) { const c = best[i][j]; if (c > 1e8) continue;
    const step = (di, dj, cost) => { if (i + di <= n && j + dj <= m && c + cost < best[i + di][j + dj]) { best[i + di][j + dj] = c + cost; via[i + di][j + dj] = [di, dj]; } };
    for (let k = 1; k <= 4; k++) { if (i < n && j + k <= m) step(1, k, far(S[i], own.slice(j, j + k).join('')) * k + (k > 1 ? .05 : 0)); if (k > 1 && j < m && i + k <= n) step(k, 1, far(S.slice(i, i + k).join(''), own[j]) * k + .05); } }
  const out = said.map(() => [0, 0]); let i = n, j = m; if (!via[n][m]) return said.map((_, q) => { const f = Math.floor(q * m / n); return [f, Math.max(f + 1, Math.floor((q + 1) * m / n))]; });
  while (i > 0) { const [di, dj] = via[i][j]; i -= di; j -= dj; out[i] = [j, j + dj]; for (let k = 1; k < di; k++) out[i + k] = [j + dj, j + dj]; } return out;
}

/* words -> sounds, noting where each word starts */
const NAMES = [[/klˈɔːdiə/g, 'klˈɑːdiə']]; // "Clod-ee-ah"
async function sounds(say) {
  const mark = say.match(/[,.;:!?]+$/)?.[0] || '.', body = say.slice(0, say.length - (say.match(/[,.;:!?]+$/)?.[0].length || 0)), spelt = body.split(/\s+/), words = []; let out = '';
  const said = (await phonemize(body, 'en-us')).join(' ').trim().normalize('NFD').split(/\s+/);
  const span = said.length === spelt.length ? said.map((_, i) => [i, i + 1]) : await match(said, spelt);
  said.forEach((s, i) => { for (const [a, b] of NAMES) s = s.replace(a, b); const [from, to] = span[i]; if (to > from) words.push({ w: spelt.slice(from, to).join(' '), i: out.length }); out += s + ' '; });
  return { ipa: out.trim() + (/\?/.test(mark) ? '?' : mark[0]), words };
}

/* stretch: one number, or a function giving the length of each letter of the ipa */
async function run(ipa, stretch, who) {
  const { ids, noise } = info, seq = [1, 0], said = [], from = [], len = typeof stretch === 'function' ? stretch : () => stretch, hold = [len(0), len(0)];
  for (let i = 0; i < ipa.length; i++) { from.push(said.length); if (ipa[i] in ids) { seq.push(ids[ipa[i]], 0); hold.push(len(i), len(i)); said.push(ipa[i]); } } seq.push(2); hold.push(len(ipa.length - 1));
  const r = await session.run({ input: new ort.Tensor('int64', BigInt64Array.from(seq, BigInt), [1, seq.length]), input_lengths: new ort.Tensor('int64', [BigInt(seq.length)], [1]), scales: new ort.Tensor('float32', [noise[0], 1, noise[1]], [3]), stretch: new ort.Tensor('float32', Float32Array.from(hold), [1, 1, seq.length]), sid: new ort.Tensor('int64', [BigInt(who)], [1]) });
  const [sound, steps] = session.outputNames.map(n => r[n].data); return { sound: new Float32Array(sound), steps: Array.from(steps), said, from };
}

/* cut the silence off both ends, so the pauses are exactly the ones we choose */
function trim(x, sr) {
  const w = Math.round(sr * .005), n = x.length; let e = 0, top = 0; const E = new Float32Array(n); for (let i = 0; i < n + (w >> 1); i++) { if (i < n) e += x[i] * x[i]; if (i >= w) e -= x[i - w] * x[i - w]; const k = i - (w >> 1); if (k >= 0) { E[k] = Math.max(0, e); if (e > top) top = e; } }
  const lim = top * .012 * .012; let a = 0, b = n - 1; while (a < n && E[a] < lim) a++; while (b > a && E[b] < lim) b--; a = Math.max(0, a - Math.round(sr * .012)); b = Math.min(n, b + Math.round(sr * .024));
  const y = x.slice(a, b), f = Math.min(y.length >> 1, Math.round(sr * .006)); for (let i = 0; i < f; i++) y[i] *= i / f; for (let i = 0; i < f * 2 && i < y.length; i++) y[y.length - 1 - i] *= i / (f * 2); return { y, a };
}
/* twice as many samples, for an airier top end */
const TAP = Float32Array.from({ length: 47 }, (_, i) => { const t = i - 23; return (t === 0 ? 1 : Math.sin(Math.PI * t / 2) / (Math.PI * t / 2)) * (.42 + .5 * Math.cos(Math.PI * t / 24) + .08 * Math.cos(2 * Math.PI * t / 24)); });
function double(x) { const n = x.length * 2, y = new Float32Array(n); for (let i = 0; i < n; i++) { if (!(i & 1)) { y[i] = x[i >> 1]; continue; } let v = 0; for (let j = 0; j < 47; j += 2) { const q = (i + j - 23) >> 1; if (q >= 0 && q < x.length) v += x[q] * TAP[j]; } y[i] = v; } return y; }

const dice = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return (h >>> 0) / 4294967296; }; // the same words always fall the same way

/* ---- the director: how she would say it. These habits were measured, word by word, in her own recordings:
   phrases start high and step down; small words are quick and half-whispered; the words that matter are held ---- */
const SMALL = new Set("a an the to of and in on at it it's its that's there's here's what's let's is are was were be been am as or but for from with that than this these those i i'm i'd i'll i've you you're you'll your we we're we'll our he she his her they they're their them me my us so if then there what who how when which had has have do does did can could would should will just by up into about after before until since because between during against among without within you've we've they've they'll he'll she'll it'll that'll he's she's he'd she'd you'd we'd they'd who's where's how's when's why's who'll it'd that'd".split(' ')), LIGHT = new Set("today tonight tomorrow yesterday now then here there again already yet too anymore first though anyway anyways together lately please later instead away next one ones part thing things stuff way kind sort bit version everyone everybody somebody someone something anything sometimes others".split(' ')), KEY = new Set("so really very too never nothing honestly wow actually no not best exactly always every love huge".split(' ')), WH = /^(what|who|whose|why|how|when|where|which|what's|who's|how's|where's)\b/i, DAYS = new Set("monday tuesday wednesday thursday friday saturday sunday january february march april june july august september october november december morning afternoon evening night week weekend month year".split(' ')), NUM = /^(\d.*|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\w+teen|(twen|thir|for|fif|six|seven|eigh|nine)ty(-\w+)?|hundred|thousand|million|billion|dozen|half)$/;
function direct(words, ipa, p, fresh, mood) {
  const H = info.habit, end = p.say.match(/[,.;:!?]$/)?.[0] || '.', comma = /[,;:]/.test(end) ? 1 : 0, choice = end === '?' && /^or\b|\bor\b/i.test(p.say) ? 1 : 0, ask = end === '?' && !WH.test(p.say) && !choice ? 1 : 0, W = words.map((w, k) => { const to = words[k + 1]?.i ?? ipa.length, s = ipa.slice(w.i, to), t = (q => q.filter(z => !SMALL.has(z)).pop() || q.pop() || '')(w.w.toLowerCase().split(/\s+/).map(z => z.replace(/^[^\w']+|[^\w']+$/g, ''))), v = s.replace(/ː/g, '').match(/[aɑɒæɛeʌɪəɐᵻiuʊɔoɚɜ]+/g) || []; return { w: t, a: w.i, b: to, syl: Math.max(1, v.length + (s.match(/i[əɐ]/g) || []).length), small: SMALL.has(t) && words.length > 1 && !(t === 'so' && k && k < words.length - 1) }; });
  const of = k => words[k].w.toLowerCase().split(/\s+/).map(z => z.replace(/^[^\w']+|[^\w']+$/g, '')), these = /^(this|that|these|those)$/, aux = /^(is|are|was|were|am|be|do|does|did|can|could|will|would|should|has|have|had)$/;
  // "send it like THAT": here "like" is a little word. In "I like that" it is not
  W.forEach((w, k) => { const n = W[k + 1]; if (w.w === 'like' && k && !/^(i|you|we|they|who|people|really|still|also|to|might|may|don't|didn't|won't|\w+'(d|ll)|do|did|would)$/.test(of(k - 1).pop())) { w.small = true; if (n && k + 1 === W.length - 1 && these.test(n.w)) n.small = false; } });
  // nothing but little words: "you DID it", "how ARE you", "who is THIS for", "that's IT"
  if (W.every(w => w.small)) { let j = WH.test(p.say) ? W.findIndex((w, k) => of(k).some(z => these.test(z))) : -1; if (j < 0 && !WH.test(p.say) && W.length > 2 && /^(me|you|him|her|us|them)$/.test(W[W.length - 1].w) && (of(W.length - 2).some(z => /^(is|are|was|were|be|it's|that's|\w+'s)$/.test(z)) || /^(is|are|was|were)$/.test(of(0)[0]))) j = W.length - 1; if (j < 0) W.forEach((w, k) => { if (of(k).some(z => aux.test(z)) && !(these.test(of(0)[0]) && k === W.length - 2 && W[k + 1].w === 'it')) j = k; }); if (j < 0) j = W.length > 2 && /^(it|me|you|us|them|him|her)$/.test(W[W.length - 1].w) ? W.length - 2 : W.length - 1; W[j].small = false; }
  if (p.lean) { const j = W.findIndex((w, k) => of(k).includes(p.lean)); if (j >= 0) { W[j].small = false; W[j].w = p.pair = p.lean; } } // Claude said which word to lean on
  // "I NEVER said that": with nothing new after it, the never is the point
  else if (!p.pair && W.length > 2 && /^(that|it|this|him|her|them|you|me)$/.test(W[W.length - 1].w)) { const j = W.findIndex(w => /^(never|nobody|nothing|always)$/.test(w.w)); if (j >= 0) p.pick = W[j].w; }
  const total = W.reduce((n, w) => n + w.syl, 0), asks = end === '?' && !choice, open = WH.test(p.say) && asks, before = k => W.slice(0, k).filter(w => !w.small).length, be = k => k > 0 && /(^|\s)(is|are|was|were|be|\w+['\u2019](s|re))$/.test(words[k - 1].w.toLowerCase());
  // time words and fillers are said in passing ("twelve on Monday", "working on today"), unless they are the news ("the meeting's tomorrow")
  const light = W.map((w, k) => p.plain ? false : w.w === 'all' && k < W.length - 1 && (DAYS.has(W[k + 1].w) || LIGHT.has(W[k + 1].w)) ? true : LIGHT.has(w.w) || w.w === 'right' && /^(away|now|here|there|back)$/.test(W[k + 1]?.w || '') ? !(!asks && be(k) && before(k) < 2) : DAYS.has(w.w) && k > 0 && (before(k) > 1 || W.slice(0, k).some(q => NUM.test(q.w)))), pick = f => W.reduce((n, w, k) => !w.small && f(w, k) ? k : n, -1);
  let run = 0, peak = p.pair ? pick(w => w.w === p.pair) : -1; const heavy = peak >= 0; if (peak < 0) peak = pick(w => w.w === 'else' || w.w === p.pick); if (peak < 0) peak = pick((w, k) => !light[k] && !p.again?.has(w.w)); if (peak < 0) peak = pick((w, k) => !light[k]); if (peak < 0) peak = pick(() => 1);
  const lead = W.findIndex(w => !w.small), high = .7 + 1.1 * dice(p.say) ** 1.5; // the first word that matters starts high, some lines higher than others
  const top0 = k => k === peak; if (p.also) W.forEach((w, k) => { if (of(k).includes(p.also)) w.small = false; });
  W.forEach((w, k) => {
    const first = k === 0 && w.small && W.length > 1 ? 1 : 0, last = k === W.length - 1 ? 1 : 0, fn = w.small ? 1 : 0, also = !top0(k) && p.also && of(k).includes(p.also) ? 1 : 0, key = !fn && (KEY.has(w.w) || NUM.test(w.w)) || also ? 1 : 0, x = (run + w.syl / 2) / total, one = W.length === 1 ? 1 : 0; run += w.syl; const L = H.len, N = H.note;
    w.len = Math.exp(H.much * (L[0] + first * L[1] * (W[1]?.small ? 0 : 1) + fn * L[2] + (!fn && w.syl === 1 ? L[3] : 0) + key * L[4] + last * L[5] + last * fn * L[6] + comma * L[7] + (w.syl > 2 ? L[8] : 0)));
    // a gentle slope down the phrase; a lift where a sentence opens; the peak on the word that matters most; whatever little words follow it drop away
    const slope = fresh ? 1.2 - 2.4 * x + 1.1 * (1 - x) ** 3 : .7 - 1.9 * x, tail = k > peak && peak >= 0, close = last && !comma && !asks, top = k === peak, told = top && k < W.length - 1 && light.some((q, j) => q && j > k), force = p.half ? 2.4 : told && NUM.test(w.w) ? Math.min(2.3, mood.accent) : Math.max(mood.accent, asks ? 4 : p.contrast ? 4.2 : 0);
    w.low = tail && last && !comma && !asks && !light[k] ? 1 : 0; w.note = p.call ? -.4 : tail ? (comma ? (light[k] ? -1.4 : -2.2) : asks ? -.7 : w.low ? (w.syl > 1 ? -1.6 : -3.7) : -2.3) : top && heavy ? 4.9 + .4 * (force - 2) : Math.max(top && !asks ? H.top[0] + H.top[1] * (force - 2) - (close ? H.top[2] : 0) : -9, slope + (k === lead ? 1.5 * fresh * high * (top ? .4 : 1) : 0) + (top ? force : 0) + (also ? 2.8 : key ? .35 * mood.accent : 0) + (open && k === 0 ? 2 : 0) - (fn ? .5 : 0) - (k === peak - 1 && k !== lead ? .9 : 0)) * mood.range;
    w.own = top ? .15 : w.low || tail && comma && !light[k] ? .06 : tail || close ? .2 : k === lead ? .25 : .4; w.lid = !(open && k === 0) ? 1 : 0; w.main = top ? (heavy ? 2 : 1) : 0; w.top = top ? 2 : tail ? -1 : 0; if (heavy && !tail && !top) w.note = Math.min(w.note, 1 + .5 * (k === lead)); w.hold = last && fn && k ? (/ɪ[tdznsŋ]?[ˈˌ.!,;:]*\s*$/.test(ipa.slice(w.a, w.b)) ? H.hold[2] : H.hold[3]) : fn && /^[ɐə]\s*$/.test(ipa.slice(w.a, w.b)) && /[sʃfθptk]\s*$/.test(ipa.slice(0, w.a)) && /^[ˈˌ]?[sʃfθ]/.test(ipa.slice(w.b)) ? 2.6 : 1; /* the "a" in "it's a small" must not vanish between two hisses */ w.len *= top && (p.half || told && NUM.test(w.w)) ? H.hold[0] : 1;
    { const q = ipa.slice(w.a, w.b); let i = q.indexOf('ˈ'); if (i < 0) i = q.search(VOWEL); let e = Math.max(0, i); while (e < q.length && !VOWEL.test(q[e])) e++; while (e < q.length && (VOWEL.test(q[e]) || q[e] === 'ː')) e++; w.va = w.a + Math.max(0, i); w.vb = w.a + e; w.draw = 1;
      // which words are held: a word of one syllable that carries a short question ("Can I ASK you something?") or closes a statement ("the first PAGE"), and the two sides of a contrast. Everything else is stressed without being stretched
      if (top && w.syl === 1 && !p.call && !p.half && !(told && NUM.test(w.w)) && (heavy || W.length > 2 && (asks || close) && !/^(and|or)\b/i.test(p.say))) {
        // how much of the word its vowel takes up (learned from 120 words), so that stretching the vowel makes the whole word exactly a fifth longer
        const z = q.replace(/tʃ/g, 'T').replace(/dʒ/g, 'J').replace(/[ˈˌ\s.,!?;:]/g, ''), at = z.search(VOWEL), v = z.slice(at).match(/^[aɑɒæɛeʌɪəɐᵻiuʊɔoɚɜː]+/)?.[0] || '', on = z.slice(0, at), co = z.slice(at + v.length);
        const share = .673 - .063 * on.length + (/[sʃfθhzT]/.test(on) ? .01 : 0) - (co ? .12 : 0) - .074 * Math.max(0, co.length - 1) - (/[ptkT]/.test(co) ? .041 : 0) + (/[sʃfθhzvJʒð]/.test(co) ? .021 : 0) - (/^[æʊɪʌɛəɐ]$/.test(v) ? .08 : 0) + (last ? .082 : 0);
        w.draw = 1 + (heavy ? H.draw[0] : H.draw[1]) / Math.max(.27, share);
      } }
    // how strongly it is said, in dB below the word that matters most
    w.loud = also ? -.5 : p.call ? H.loud[2] : top ? (heavy ? H.loud[0] : 0) : heavy && !fn && !tail ? H.loud[3] : tail ? (fn ? (last && !comma ? H.loud[4] + 1.2 : H.loud[4]) : H.loud[3]) : fn ? H.loud[4] : key || k === lead ? H.loud[1] : H.loud[2];
    w.glide = mood.glide * (w.low ? .1 : tail && asks ? .2 : tail ? .45 : one || key ? 1.2 : 1); w.hush = fn && !last ? H.hush * (first ? .5 : 1) : last && !fn && !top && !comma && W.length > 1 && dice(w.w + W.length) < (/^[ptkfsθʃhˈˌ]*[ptkfsθʃh]/.test(ipa.slice(w.a)) ? .85 : .5) ? H.trail : 0; w.gain = H.gain[first ? 0 : last ? 3 : fn ? 1 : 2]; w.kind = first ? 0 : last ? 3 : fn ? 1 : 2; });
  return { W, ask: p.half ? H.ask[2] : ask * (W.length === 1 ? 1.6 : peak < W.length - 1 ? H.ask[1] : H.ask[0]), drop: ask || p.half ? 0 : /^(oh|wow|hey|yes|yeah|no|nope|right|okay|ok|great|sure|well|hmm?)$/.test(W[W.length - 1].w) ? .8 : comma ? .3 : asks ? (peak === W.length - 1 ? .25 : .12) : W[W.length - 1].low ? 0 : 1 };
}

/* two American habits. Fry: the voice drops to slow, separate beats as it starts on a vowel ("actual", "off") and just before a clipped p, t or k ("not the").
   Pops: where each p, t, k, b, d, g opens, so it can be made as crisp as hers. Times are in samples of the finished sound */
const VOWEL = /[aɑɒæɛeʌɪəɐᵻiuʊɔoɚɜ]/, CONS = ['s', 'ʃʒ', 'z', 'fθ', 'h', 'vð'];
function habits(said, when, end, W, r, sr) {
  const fry = [], pops = [], cons = [], at = k => 2 * (k < when.length ? when[k] : end), ms = t => t * sr / 1000;
  W.forEach((w, k) => {
    const s = r.from[w.a]; let v = s; while (said[v] === 'ˈ' || said[v] === 'ˌ') v++; if (!VOWEL.test(said[v] || '')) return;
    const strong = !w.small, odds = k === W.length - 1 && w.small ? 0 : k === 0 ? 1 : strong ? .95 : .5; if (dice(w.w + k + W.length) > odds) return;
    let e = v; while (e < said.length && (VOWEL.test(said[e]) || said[e] === 'ː')) e++; const a = at(s), len = Math.min(ms(w.main ? 36 : strong ? 78 : k ? 42 : 24), (at(e) - a) * (w.main || !strong && !k ? .3 : .6)); if (len > ms(14)) fry.push({ a: k ? a - ms(20) : a, b: a + len, on: 1 });
  });
  for (let k = 0; k < said.length; k++) {
    const c = CONS.findIndex(q => q.includes(said[k])); if (c >= 0) cons.push({ a: at(k), b: at(k + 1), c });
    if (/[ptkbdɡ]/.test(said[k])) pops.push({ a: at(k) - ms(12), b: at(k + 1) + ms(22), v: /[bdɡ]/.test(said[k]) ? 1 : 0 });
    if (/[ptk]/.test(said[k]) && k && (VOWEL.test(said[k - 1]) || said[k - 1] === 'ː')) { let n = k + 1; while (said[n] === ' ' || said[n] === 'ˈ' || said[n] === 'ˌ') n++; if (n < said.length && VOWEL.test(said[n])) continue; let s = k - 1; while (s > 0 && (VOWEL.test(said[s - 1]) || said[s - 1] === 'ː')) s--; let of = W.length - 1; while (of > 0 && r.from[W[of].a] > k) of--; const b = at(k) + ms(6), tame = W[of]?.main || of === W.length - 1, len = Math.min(ms(tame ? 24 : 44), (b - at(s)) * (tame ? .25 : .5)); if (len > ms(14) && dice(said.slice(Math.max(0, k - 4), k + 2).join('') + k) < .8) fry.push({ a: b - len, b, on: 0 }); }
  }
  // where the stressed vowel of each word sits, and whether there is anything before or after it
  const beat = W.map(w => { const a = r.from[w.a], b = w.b < r.from.length ? r.from[w.b] : said.length, V = []; for (let k = a; k < b; k++) if (VOWEL.test(said[k]) && !VOWEL.test(said[k - 1] || '')) V.push(k); if (!V.length) return null; let s = -1; for (let k = a; k < b; k++) if (said[k] === 'ˈ') { s = k; break; } const v = V.find(k => k > s) ?? V[0]; let e = v; while (e < b && (VOWEL.test(said[e]) || said[e] === 'ː')) e++; return { vs: at(/[ˈˌ]/.test(said[v - 1] || '') && v - 1 >= a ? v - 1 : v), ve: at(e), pre: V[0] < v, post: V[V.length - 1] > v, by: /[ɑæaʌɔɒ]/.test(said[v]) ? 1.2 : /[iɪuʊəɐᵻ]/.test(said[v]) ? -1.5 : 0 }; });
  return { fry, pops, cons, beat };
}

function context(P) {
  const low = p => p.say.toLowerCase().replace(/[^\w' ]/g, ' ').split(/\s+/).filter(Boolean), seen = new Map(); P.forEach(p => new Set(low(p)).forEach(w => { if (!SMALL.has(w) && !LIGHT.has(w)) seen.set(w, (seen.get(w) || 0) + 1); }));
  const again = new Set([...seen].filter(([, n]) => n > 1).map(([w]) => w));
  // "good news ... bad news": the same word twice, so the word that differs in front of it is the point
  P.forEach((p, i) => { const n = P[i + 1]; if (!n) return; const A = low(p), B = low(n), big = w => w && !SMALL.has(w) && !LIGHT.has(w); for (let a = 1; a < A.length; a++) { const b = B.indexOf(A[a]); if (big(A[a]) && b > 0 && A[a - 1] !== B[b - 1] && big(A[a - 1]) && big(B[b - 1])) { p.pair = A[a - 1]; n.pair = B[b - 1]; } } });
  P.forEach((p, i) => { const n = P[i + 1]; if (n && /\bthis\b/i.test(p.say) && /\bthat\b/i.test(n.say) && /\bthis (one|\w+)/i.test(p.say) && /\bthat (one|\w+)/i.test(n.say)) { p.also = 'this'; n.also = 'that'; } });
  P.forEach((p, i) => { const n = P[i + 1], b = P[i - 1]; p.again = again; p.call = i > 0 && /^\p{Lu}[\p{L}'\u2019-]*[.!?]$/u.test(p.say.trim()) && /,$/.test(b.say) && b.say.trim().split(/\s+/).length < 4 && !SMALL.has(low(p)[0]) && !/^\p{Lu}[\p{L}'\u2019-]*,$/u.test(b.say.trim()); p.contrast = /^not\b/i.test(p.say) && i > 0 || !!n && /^not\b/i.test(n.say) && /,$/.test(p.say); p.half = /,$/.test(p.say) && !!n && /^or\b/i.test(n.say) && /\?$/.test(n.say) && !WH.test(p.say); if (p.half && low(n).length < 4) p.plain = n.plain = true; }); return P;
}

/* ---- lips. The sound tells how her mouth moves; the sounds she is saying tell what it must do: open for AH, round for OH and W,
   shut for P B M, lip to teeth for F V. Each sound pulls on its neighbours, as in real speech. [jaw, round, lip up], how hard it insists ---- */
const ASK = { ɑ: [1.1, 0, 0, 1], a: [1.05, 0, 0, 1], æ: [.85, 0, 0, 1], ɛ: [.5, 0, 0, .8], e: [.35, 0, 0, .8], ʌ: [.6, 0, 0, .8], ə: [.25, 0, 0, .4], ɐ: [.3, 0, 0, .4], ɪ: [.15, 0, 0, .5], ᵻ: [.12, 0, 0, .4], i: [.05, 0, 0, .7], ɔ: [.8, .5, 0, 1], o: [.5, .9, 0, 1.1], ʊ: [.15, .85, 0, .9], u: [.08, 1.15, 0, 1.1], ɜ: [.2, .45, 0, .8], ɚ: [.18, .4, 0, .6],
  w: [0, 1.25, 0, 1.4], ɹ: [.06, .45, 0, .7], ʃ: [.05, .6, 0, 1], ʒ: [.05, .6, 0, 1], j: [.05, 0, 0, .5], l: [.2, 0, 0, .4], ɾ: [.15, 0, 0, .3], t: [.03, 0, 0, .5], d: [.05, 0, 0, .5], n: [.08, 0, 0, .5], s: [0, 0, 0, .8], z: [0, 0, 0, .8], θ: [.12, 0, 0, .7], ð: [.1, 0, 0, .5], k: [.15, 0, 0, .3], ɡ: [.15, 0, 0, .3], ŋ: [.12, 0, 0, .4], h: [.2, 0, 0, .1], p: [0, .1, 0, .5], b: [0, .1, 0, .5], m: [0, .1, 0, .5], f: [.05, 0, .85, .7], v: [.05, 0, .75, .6] };
const SHUT = [.01, -.42, -.94, .43, .35, -.48], TEETH = [.47, .32, -.13, -.15, .33, -.09], ease = v => (v = Math.min(1, Math.max(0, v)), v * v * (3 - 2 * v));
function mouthing(L, parts, open) {
  const n = L.length / 6, o = new Float32Array(n * 9), G = info.lips || [1, 1, 1], seg = [], quiet = (a, b) => { let v = 0, c = 0; for (let i = Math.max(0, Math.round(a / 10)); i * 10 <= b && i < open.length; i++) { v += open[i]; c++; } return c ? v / c : 0; };
  for (const { said, from, to } of parts) { let last = null, stress = .6, start = null; const first = seg.length + 1; seg.push({ a: from[0] - 200, b: from[0] - 20, v: [0, 0, 0, .6] });
    said.forEach((c, k) => { if (c === 'ˈ' || c === 'ˌ') { stress = c === 'ˈ' ? 1 : .8; start ??= from[k]; return; } if (c === 'ː') { if (last) last.b = to[k]; return; } const q = ASK[c]; if (!q) { stress = .6; start = null; return; } const vowel = VOWEL.test(c), size = vowel ? stress : 1; last = { a: start ?? from[k], b: to[k], c, v: [q[0] * size, q[1] * (vowel ? .5 + .5 * size : 1), q[2], q[3]] }; seg.push(last); start = null; if (vowel && !VOWEL.test(said[k + 1] || '')) stress = .6; });
    // lips and sound must agree to the hundredth of a second on P B M F V: slide each one to where the voice really dips
    let done = -1e9; for (let k = first; k < seg.length; k++) {
      const s = seg[k]; if (!/[pbmfv]/.test(s.c)) continue; const d = Math.min(110, Math.max(35, s.b - s.a)), hold = /[pb]/.test(s.c) ? d * .62 : d, p = k > first ? seg[k - 1] : null, q = seg[k + 1], voiced = z => z?.c && (VOWEL.test(z.c) || /[lɹwjɾ]/.test(z.c));
      // the edge where a vowel's sound drops away into it, and the edge where the next vowel bursts out
      const edge = (mid, way, from, to) => { let best = 4, at = null; for (let z = -90; z <= (way < 0 ? 10 : 20); z += 10) { const i = Math.round((mid + z) / 10); if (i < 2 || i + 2 >= open.length || i * 10 < from || i * 10 > to) continue; const v = way * (open[i + 1] + open[i + 2] - open[i - 1] - open[i - 2]) / 2 - .04 * Math.abs(z + 10); if (v > best) { best = v; at = i * 10; } } return at; };
      let a = voiced(p) ? edge(s.a, -1, Math.max(p.a - 60, done + 30), 1e9) : null, b = voiced(q) ? edge(s.b, 1, (a ?? s.a - 90) + 30, q.b - 15) : null; if (a !== null && b !== null && b - a > 170) { if (Math.abs(a - s.a) > Math.abs(b - s.b)) a = null; else b = null; }
      if (a !== null || b !== null) {
        // only one edge is clear: follow the hush from there for as long as it lasts
        const low = i => open[i] < floor + 9; let i, floor = 1e9; for (let t = (a ?? b - d); t <= (b ?? a + d); t += 10) floor = Math.min(floor, open[Math.round(t / 10)] ?? 0);
        if (a === null) { i = Math.round(b / 10) - 2; const stop = Math.max(b - 120, p ? p.a + (p.b - p.a) * .4 : b - 120) / 10; while (i > stop && low(i - 1)) i--; a = Math.min(b - d, Math.max(i * 10, b - 120)); }
        if (b === null) { i = Math.round(a / 10) + 2; const stop = Math.min(a + 110, q ? q.b - (q.b - q.a) * .4 : a + 110) / 10; while (i < stop && low(i + 1)) i++; b = Math.max(a + d, Math.min(i * 10, a + 110)); }
        s.a = a; s.b = b;
      }
      else { let best = 1e9, by = 0; for (let z = p ? -80 : -10; z <= (q ? 40 : 10); z += 10) { if (p && s.a + z < p.a + 25) continue; const v = quiet(s.a + z, s.a + z + hold) + .07 * Math.abs(z + 10); if (v < best) { best = v; by = z; } } s.a += by; s.b = s.a + d; }
      done = s.b; if (p) { p.b = s.a; p.a = Math.min(p.a, s.a - 30); } if (q) q.a = Math.min(s.b, q.b - 10);
    }
    const e = to[to.length - 1]; seg.push({ a: e + 30, b: e + 260, v: [0, 0, 0, .6] }); }
  // how quickly she closes and opens again depends on how long the sounds beside it are
  seg.forEach((s, k) => { const near = z => z?.c ? z.b - z.a : 200; s.in = Math.min(50, Math.max(26, near(seg[k - 1]) * .45)); s.out = Math.min(40, Math.max(22, near(seg[k + 1]) * .4)); });
  for (let i = 0, lo = 0; i < n; i++) {
    const t = i * 10; while (lo < seg.length && seg[lo].b < t - 320) lo++; let w = 1e-6, J = 0, R = 0, U = 0, shut = 0, bite = 0;
    for (let k = lo; k < seg.length && seg[k].a < t + 320; k++) { const s = seg[k], m = Math.min((s.b - s.a) * .2, 14), d = t < s.a + m ? (s.a + m - t) / 62 : t > s.b - m ? (t - s.b + m) / 44 : 0, g = s.v[3] * Math.exp(-d * d * .5 - d * .6); w += g; J += g * s.v[0]; R += g * s.v[1]; U += g * s.v[2];
      if (s.c === 'p' || s.c === 'b' || s.c === 'm') { const e = s.c === 'm' ? s.b - 8 : Math.max(s.a + (s.b - s.a) * .5, s.b - (s.c === 'b' ? 16 : 46)); /* the lips part at the pop, a breath before the vowel */ shut = Math.max(shut, t < s.a + 4 ? ease(1 - (s.a + 4 - t) / s.in) : t > e ? ease(1 - (t - e) / s.out) : 1); } else if (s.c === 'f' || s.c === 'v') bite = Math.max(bite, t < s.a + 8 ? ease(1 - (s.a + 8 - t) / s.in) : t > s.b - 10 ? ease(1 - (t - s.b + 10) / (s.out + 6)) : 1); }
    for (let k = 0; k < 6; k++) { let c = L[i * 6 + k]; c += (TEETH[k] - c) * bite * .8; c += (SHUT[k] - c) * shut; o[i * 9 + k] = c; }
    o[i * 9 + 6] = J / w * (1 - shut) * (1 - .8 * bite) * G[0]; o[i * 9 + 7] = R / w * (1 - .5 * shut) * (1 - .6 * bite) * G[1]; o[i * 9 + 8] = .85 * bite * (1 - shut) * G[2];
  }
  return o;
}

async function say({ id, text, rate = 1, who, pitch = 1, breath = 1, moods = [] }) {
  if (id <= skip) return;
  const V = info.who[who] || info.who.claudia, t0 = performance.now(), sr = info.sr * 2, bits = [], marks = []; let fresh = 1;
  for (const p of context(phrases(text))) {
    if (id <= skip) return; let name = 'neutral'; for (const m of moods) if (m.at <= p.at + .02) name = m.name;
    const [lift = 0, pace = 1, range = 1, fall = 0, glide = 1, accent = 1.2] = info.mood[name] || [], { ipa, words } = await sounds(p.say), D = direct(words, ipa, p, fresh, { range, glide, accent: accent + (/!$/.test(p.say) ? .8 : 0) }), base = V.stretch / pace / rate; fresh = /[,;:]$/.test(p.say) ? 0 : 1;
    const soft = D.W.length > 1 && D.W[D.W.length - 1].small && /\.\s*$/.test(ipa) ? ipa.replace(/\.(\s*)$/, ',$1') : ipa; // a little last word keeps its voice if the voice thinks there is more to come
    const r = await run(soft, i => { for (const w of D.W) if (i >= w.a && i < w.b) return base * w.len * (w.hold !== 1 && VOWEL.test(ipa[i]) ? w.hold : 1) * (i >= w.va && i < w.vb ? w.draw : 1); return base; }, V.i), { y, a } = trim(r.sound, info.sr);
    const when = []; let t = r.steps[0] + r.steps[1]; r.said.forEach((c, k) => { when.push(t * HOP - a); t += r.steps[2 + 2 * k] + r.steps[3 + 2 * k]; });
    for (const w of words) marks.push({ b: bits.length, w: w.w, at: when[r.from[w.i]] ?? 0 });
    const when2 = i => 2 * (when[r.from[i]] ?? y.length), notes = D.W.map((w, k) => ({ a: when2(w.a), b: k + 1 < D.W.length ? when2(w.b) : y.length * 2, note: w.note, own: w.own, w: w.w, top: w.top, lid: w.lid, main: w.main, low: w.low, loud: w.loud, small: w.small, glide: w.glide, hush: w.hush, gain: w.gain, kind: w.kind }));
    const { fry, pops, cons, beat } = habits(r.said, when, t * HOP - a, D.W, r, sr); notes.forEach((q, k) => Object.assign(q, beat[k])); const full = r.said.map((_, q) => 2 * when[q]); bits.push({ said: r.said, from: full, x: double(y), gap: p.gap / rate ** .7, text: p.say, notes, fry, pops, cons, ask: D.ask, drop: D.drop, mood: { lift, range, fall } });
  }
  if (!bits.length) return postMessage({ t: 'line', id, fail: 'nothing to say' });
  const { sound, clean, at } = finish(bits, sr, V.tone, { pitch, air: breath }), L = mouthing(lips(clean, sr, net), bits.map((b, i) => { const f = q => (at[i] + q) / sr * 1000; return { said: b.said, from: b.from.map(f), to: b.from.map((_, q) => f(q + 1 < b.from.length ? b.from[q + 1] : b.x.length)) }; }), openness(clean, sr)), ms = (b, s) => Math.max(0, Math.round((at[b] + s * 2) / sr * 1000));
  const k = { len: sound.length / sr * 1000, lips: L, words: marks.filter(m => 'w' in m).map(m => ({ w: m.w.replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, ''), t: ms(m.b, m.at) })), stress: bits.flatMap((b, i) => b.notes.filter(w => w.main && w.vs !== undefined).map(w => Math.round((at[i] + w.vs) / sr * 1000))), rests: at.slice(1).map((p, i) => [Math.round((at[i] + bits[i].x.length) / sr * 1000), Math.round(p / sr * 1000)]) };
  postMessage({ t: 'line', id, sound, sr, k, gap: bits[bits.length - 1].gap, took: performance.now() - t0 }, [sound.buffer]);
}

onmessage = ({ data }) => {
  if (data.t === 'load') load().then(() => postMessage({ t: 'ready' }), e => postMessage({ t: 'fail', m: String(e?.message || e) }));
  else if (data.t === 'drop') skip = data.id;
  else queue = queue.then(() => say(data)).catch(e => postMessage({ t: 'line', id: data.id, fail: String(e?.message || e) }));
};
