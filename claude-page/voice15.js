/* Claudia's voice. Three ways to be heard:
   "own"    her own voice, made on this device; her lips follow its actual sound
   "claude" Claude's own voices; timing is estimated and corrected while it plays
   "silent" lips and captions only
   Voice.read(el, text) speaks text into el, lights each word as it is said, and has Face act it out. */
const Voice = (() => {
  const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('claudia.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('claudia.' + k, JSON.stringify(v)); } catch { } } };
  const lerp = (a, b, t) => a + (b - a) * t, clamp = (v, a, b) => Math.min(b, Math.max(a, v)), wait = ms => new Promise(r => setTimeout(r, ms));
  const OWN = { claudia: 'Claudia' }, CLAUDE = { 'c-airy': 'Airy', 'c-glassy': 'Glassy', 'c-buttery': 'Buttery', 'c-rounded': 'Rounded' }, FIRST = 'claudia';
  const V = { store, OWN, CLAUDE, settled: false, job: null, speaking: false, drawn: false, onchange() { }, onnote() { } };
  let tts = null, platOn = false, ownOk = 'WebAssembly' in window && 'Worker' in window && !!(window.AudioContext || window.webkitAudioContext);
  let voice = store.get('voice3', ''), rate = store.get('rate', 1), pitch = store.get('pitch', 0), breath = store.get('breath', 1), pace = store.get('pace', {}), on = store.get('sound', null);
  const kind = () => voice in OWN ? (ownOk ? 'own' : 'none') : voice in CLAUDE && tts ? 'claude' : 'none', wants = () => on ?? (kind() === 'claude'), audible = () => kind() === 'claude' ? (V.drawn ? platOn : wants()) : kind() === 'own' && wants();
  const scaleFor = () => (pace[voice] || 1.06) / rate, learn = (est, ms) => { if (est < 900 || ms < 500) return; pace[voice] = lerp(pace[voice] || 1.06, clamp(ms * rate / est, .6, 1.8), .4); store.set('pace', pace); };

  /* ---- sound out, and a steady clock for what is being heard right now ---- */
  let ac = null, out = null, off = null;
  const wake = () => { if (!ownOk) return; if (!ac) { ac = new (window.AudioContext || window.webkitAudioContext)(); out = ac.createDynamicsCompressor(); out.threshold.value = -9; out.ratio.value = 3; out.attack.value = .003; out.release.value = .15; const g = ac.createGain(); g.gain.value = 1.12; out.connect(g).connect(ac.destination); } if (ac.state !== 'running') ac.resume().catch(() => { }); };
  addEventListener('click', () => { if (ac || kind() === 'own') wake(); }, true);
  const heard = () => { const p = performance.now() / 1000, o = ac.getOutputTimestamp?.(); let h = ac.currentTime - (ac.outputLatency || ac.baseLatency || .02); if (o?.contextTime > 0 && o.performanceTime > 0) { const x = o.contextTime + p - o.performanceTime / 1000; if (x <= ac.currentTime + .05 && x > ac.currentTime - .7) h = x; } h -= p; off = off === null || Math.abs(h - off) > .08 ? h : lerp(off, h, .08); return p + off; };

  /* ---- the built-in voice ---- */
  const Own = {
    w: null, pct: 0, wait: new Map(), n: 0, kept: null, speed: 0, simple: false,
    load() {
      if (this.w) return this.ready;
      const go = src => { const w = this.w = new Worker(src, { type: 'module' }); return new Promise((ok, no) => { w.onmessage = ({ data: d }) => { if (d.t === 'load') { this.pct = d.p; V.onchange(); } else if (d.t === 'ready') { this.pct = 100; V.onchange(); ok(); } else if (d.t === 'fail') no(Error(d.m)); else { if (d.took && d.k?.len) { const v = d.took / d.k.len, w = d.work; this.speed = this.speed ? lerp(this.speed, v, .4) : v; if (w?.frames) this.work = { mind: w.mind / w.frames, sound: w.sound / w.frames, rest: Math.max(0, d.took - w.mind) / w.frames, quick: w.quick, two: w.two }; V.onchange(true); } this.wait.get(d.id)?.(d); this.wait.delete(d.id); } }; w.onerror = e => { e.preventDefault?.(); no(Error(e.message || 'worker')); }; w.postMessage({ t: 'load' }); }); };
      // if this device can't run her voice (too little memory, or an older browser), her first, simpler voice steps in
      this.ready = go('voice/speak15.js').catch(e => { console.warn('her voice:', e.message); this.w.terminate(); this.simple = true; this.pct = 0; return go('voice/speak8.js'); });
      this.ready.catch(() => { ownOk = false; this.wait.forEach(f => f({ fail: 'load' })); this.wait.clear(); V.onchange(true); }); return this.ready;
    },
    /* a few lines come ready-made, so she can say hello before the voice has loaded */
    keep() { return this.kept ??= (async () => { const [i, b] = await Promise.all([fetch('voice/ready15.json').then(r => r.json()), fetch('voice/ready15.wav').then(r => r.arrayBuffer())]), pcm = new Int16Array(b, 44), m = new Map(); for (const l of i.lines) m.set(l.text, { sr: l.sr, gap: l.gap, k: { ...l.k, lips: Float32Array.from(new Int16Array(Uint8Array.from(atob(l.lips), c => c.charCodeAt(0)).buffer), v => v / 1000), aim: l.aim ? Float32Array.from(new Int16Array(Uint8Array.from(atob(l.aim), c => c.charCodeAt(0)).buffer), v => v / 1000) : undefined }, sound: Float32Array.from(pcm.subarray(l.from, l.from + l.n), x => x / 32768) }); return m; })().catch(() => new Map()); },
    async say(text, moods) {
      const who = voice; if (who === FIRST && rate === 1 && !pitch) { const r = (await this.keep()).get(text); if (r) { this.load().catch(() => { }); return r; } }
      try { await this.load(); } catch { return { fail: 'load' }; } if (voice !== who) return { fail: 'changed' };
      return new Promise(r => { const id = ++this.n; this.wait.set(id, r); this.w.postMessage({ t: 'say', id, text, rate, who, pitch: 2 ** (pitch / 12), breath: 1, moods }); });
    },
    drop() { this.w?.postMessage({ t: 'drop', id: this.n }); this.wait.forEach(f => f({ fail: 'dropped' })); this.wait.clear(); },
  };

  /* ---- estimated timing, for voices that don't report it: letters -> sounds -> mouth shapes ---- */
  const A = 'aa', E = 'eh', I = 'ih', EE = 'ee', OO = 'oo', W = 'w', OH = 'oh', P = 'press';
  const PH = { a: [[A, 125]], b: [[E, 125]], c: [[E, 88]], d: [[I, 58]], e: [[OH, 120]], f: [[A, 88], [OO, 66]], g: [[A, 95], [EE, 66]], h: [[E, 105]], i: [[OO, 58], [I, 56]], j: [[E, 72], [EE, 68]], k: [[I, 76]], l: [[EE, 104]], m: [[OH, 86], [OO, 60]], n: [[OH, 88], [EE, 66]], o: [[OO, 80]], p: [[W, 112]], q: [[P, 72]], r: [[P, 82]], s: [[P, 80]], t: [['fv', 92]], u: [['fv', 78]], v: [[I, 82]], w: [[I, 46]], x: [[I, 60]], y: [[I, 54]], z: [[I, 60]], A: [[I, 60]], B: [[EE, 94]], C: [[EE, 80]], D: [[OO, 98]], E: [[OO, 82]], F: [[OO, 96]], G: [[OO, 84]], H: [[I, 74]], I: [[I, 66]], J: [[I, 72]], K: [['=', 44]], L: [[OO, 58]], M: [[W, 66]], N: [[EE, 52]] };
  const RULE = [['tion', 'Ddz'], ['ought', 'ex'], ['igh', 'g'], ['eigh', 'j'], ['th', 'v'], ['sh', 'D'], ['ch', 'F'], ['ph', 't'], ['wh', 'M'], ['ck', 'H'], ['ng', 'J'], ['qu', 'HM'], ['oo', 'p'], ['ou', 'f'], ['ow', 'm'], ['oi', 'n'], ['oy', 'n'], ['ee', 'l'], ['ea', 'l'], ['ai', 'j'], ['ay', 'j'], ['au', 'e'], ['aw', 'e'], ['er', 'i'], ['ir', 'i'], ['ur', 'i'], ['ar', 'aL'], ['or', 'eL']], ONE = { a: 'b', b: 'q', c: 'H', d: 'y', e: 'h', f: 't', g: 'I', h: 'K', i: 'k', j: 'G', k: 'H', l: 'A', m: 's', n: 'z', o: 'a', p: 'r', q: 'H', r: 'L', s: 'B', t: 'x', u: 'c', v: 'u', w: 'M', x: 'HB', y: 'l', z: 'C' };
  const dict = new Map(); fetch('sounds.csv').then(r => r.text()).then(t => { for (const l of t.split('\n').slice(1)) { const c = l.indexOf(','); if (c > 0) dict.set(l.slice(0, c), l.slice(c + 1)); } }).catch(() => { });
  const guess = w => { let o = ''; if (w.length > 3) w = w.replace(/([^aeiou])e$/, '$1'); while (w) { const r = RULE.find(r => w.startsWith(r[0])); o += r ? r[1] : (ONE[w[0]] || ''); w = w.slice(r ? r[0].length : 1); } return o.replace(/(.)\1+/g, '$1'); };
  const sound = w => { w = w.toLowerCase().replace(/[\u2019\u2018]/g, "'").replace(/^'+|'+$/g, ''); if (!w) return ''; if (dict.has(w)) return dict.get(w); if (w.endsWith("'s") && dict.has(w.slice(0, -2))) return dict.get(w.slice(0, -2)) + 'C'; if (w.endsWith('s') && dict.has(w.slice(0, -1))) return dict.get(w.slice(0, -1)) + 'C'; return guess(w.replace(/'/g, '')); };
  const N1 = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' '), N2 = '  twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
  const num = n => n < 20 ? N1[n] : n < 100 ? N2[n / 10 | 0] + (n % 10 ? ' ' + N1[n % 10] : '') : n < 1e3 ? N1[n / 100 | 0] + ' hundred' + (n % 100 ? ' ' + num(n % 100) : '') : n < 1e6 ? (n % 1e3 === 0 || n >= 1e4 || n < 1100 || n >= 2100 || n < 2010 && n >= 2000 ? num(n / 1e3 | 0) + ' thousand' + (n % 1e3 ? ' ' + num(n % 1e3) : '') : num(n / 100 | 0) + ' ' + (n % 100 < 10 ? 'oh ' : '') + num(n % 100)) : n < 1e9 ? num(n / 1e6 | 0) + ' million' + (n % 1e6 ? ' ' + num(n % 1e6) : '') : 'a lot';
  /* New Orleans names, spelled so that her voice says them the way locals do, picked by ear (December 30, 2026; README). Only her voice and lips get these spellings: the words on screen stay as written. One name, one line; test a new one by ear first */
  const LOCAL = new Map(Object.entries({
    krewe: 'Crew', krewes: 'Crews', krewedelusion: 'Crew delusion',
    vieux: 'Voo',
    tchoupitoulas: 'Choppa-toolus', tchopitoulas: 'Choppa-toolus', /* the second is a common slip */
    chartres: 'Charters',
    marigny: 'Marrany',
    burgundy: 'Ber Gundy', /* the street. The color, with a small b, stays as it is (below) */
    bourbon: 'Burben', /* the street, and the drink */
    treme: 'Tremay', 'trem\u00e9': 'Tremay',
    monde: 'Mond', /* Cafe du Monde: one syllable */
    cigar: 'Suh Gar', cigars: 'Suh Gars', /* suh-GAR */
    guitar: 'Gatarre', guitars: 'Gatarres' /* guh-TAR */
  })), local = t => t.normalize('NFC').replace(/\bcaf\u00e9(?=\s+du\s+monde\b)/gi, w => w[0] + 'afe').replace(/[A-Za-z\u00C0-\u024F]+/g, w => { const s = w !== 'burgundy' && LOCAL.get(w.toLowerCase()); return !s ? w : /^[a-z]/.test(w) ? s[0].toLowerCase() + s.slice(1) : s; });
  /* "should, too": no pause before that "too", which means "also" (picked by ear, December 31, 2026; README). The other one keeps it: "it's six, too late to park" */
  const TOO = /,(?=\s+too(?:\s*(?:[.,;:!?\u2026()\u2013\u2014"'\u201d\u2019]|$)|\s+(?:and|but|or|nor|so|as|if|when|while|because|since|though|although|until|before|after|for|from|in|on|at|by|with|to|of|the|a|an|this|that|these|those|they|we|you|he|she|it|is|are|was|were|will|would|should|could|can|did|do|does|has|have|had)\b))/gim;
  const spell = t => local(t).replace(TOO, '').replace(/\$([\d,.]+\d)/g, '$1 dollars').replace(/%/g, ' percent').replace(/&/g, ' and ').replace(/(\d),(?=\d{3})/g, '$1').replace(/(\d+)\.(\d+)/g, (_, a, b) => num(+a) + ' point ' + [...b].map(d => N1[+d]).join(' ')).replace(/\d+/g, d => ' ' + num(+d) + ' ').replace(/ {2,}/g, ' ');
  function track(text) {
    const seg = [], stress = [], words = [], tok = spell(text).match(/[A-Za-z\u00C0-\u024F'\u2019\u2018]+|[.!?\u2026]+|[,;:\u2014\u2013()]|\n+/g) || []; let t = 30, open = true;
    for (const k of tok) {
      if (/^[.!?\u2026\n]/.test(k)) { seg.push(['rest', t, t += 330]); open = true; continue; } if (/^[,;:\u2014\u2013()]/.test(k)) { seg.push(['rest', t, t += 170]); continue; }
      const s = sound(k.normalize('NFD').replace(/[\u0300-\u036f]/g, '')); if (!s) continue; words.push({ w: k, t }); const small = /^(the|a|an|to|of|and|in|is|it|that|for|on|as|at|or|be|was|are|you|i|but|with|so)$/i.test(k); if (open || !small && s.length > 3) stress.push(t + 40); open = false;
      for (const c of s) for (const [v, d] of PH[c] || []) { const e = d * (small ? .8 : 1); seg.push([v, t, t += e]); } t += 12;
    }
    for (let i = 0; i < seg.length; i++) if (seg[i][0] === '=') seg[i][0] = seg[i + 1]?.[0] ?? 'ih'; return { seg, len: t, stress, words };
  }

  /* ---- text: moods in [brackets] steer her face and are never shown or spoken ---- */
  const LIKE = { happy: 'warm', smile: 'warm', smiling: 'warm', friendly: 'warm', gentle: 'warm', kind: 'warm', proud: 'warm', soft: 'warm', laugh: 'amused', laughing: 'amused', playful: 'amused', funny: 'amused', dry: 'wry', sly: 'wry', smirk: 'wry', skeptical: 'wry', teasing: 'wry', deadpan: 'wry', interested: 'curious', asking: 'curious', shocked: 'surprised', amazed: 'surprised', firm: 'serious', honest: 'serious', direct: 'serious', sad: 'concerned', worried: 'concerned', sorry: 'concerned', sympathetic: 'concerned', thinking: 'thoughtful', pensive: 'thoughtful', unsure: 'thoughtful', delighted: 'excited', enthusiastic: 'excited', calm: 'neutral' };
  const cueName = n => Face.MOODS.includes(n = n.toLowerCase()) ? n : LIKE[n], CUE = /\[([a-z]{3,14})\]\s*/gi, strip = s => s.replace(CUE, (m, n) => cueName(n) ? '' : m).replace(/\[[a-z]{0,14}$/i, '');
/* what a sentence feels like, when nobody says so. `around` is the text it stands in: nobody grins in the middle of sad news */
  const count = (s, r) => (s.match(r) || []).length;
  const GLAD = /\b(great|love[ds]?|glad|happy|happier|welcome|thanks?|congrat\w*|nice|good|better|best|wonderful|perfect|beautiful|lovely|fun|enjoy\w*|amazing|awesome|fantastic|delight\w*|won|win|success\w*|proud|celebrat\w*|birthday|sweet|yay|hooray|hope\w*|excited|exciting|finally|favorite|cute|cool|grateful|blessed|passed|promoted|engaged|worked)\b/gi, SAD = /\b(sorry|unfortunately|sadly|afraid|worr\w+|hurt\w*|pain\w*|loss|lost|losing|died|dies|dying|death|dead|passed away|killed|tough|difficult|grie\w+|cr(?:y|ied|ying)|sick|ill|cancer|hospital|injur\w+|accident|traged\w+|victims?|scared|lonely|alone|fail\w*|broke|divorce\w*|fired|laid off|miss(?:ed|ing)? (?:her|him|them|you|my)|depress\w*|anxious|exhausted|tired|awful|terrible|horrible|hate|sad|upset|stressed|overwhelmed|struggling)\b/gi;
  const GRAVE = /\b(warning|careful|important|must|never|serious\w*|risk\w*|danger\w*|urgent|deadline|legal|medical|emergency)\b/gi, FUNNY = /\b(joke\w*|funny|ridiculous|silly|weird|ha(?:ha)*|lol|hilarious|pun|kidding|absurd)\b|[\u{1F600}-\u{1F606}\u{1F923}]/giu, WOW = /\b(wow|whoa|no way|unbelievable|incredible|suddenly|guess what|can't believe|oh my)\b/gi, HMM = /\b(maybe|perhaps|wonder|guess|hmm+|suppose|think|consider|depends|probably|not sure|might)\b/gi;
  const feel = (s, around = '') => {
    const up = count(s, GLAD), down = count(s, SAD), near = count(around, GLAD) - 1.4 * count(around, SAD), not = /\b(not|isn't|wasn't|don't|didn't|never|no)\s+(\w+\s+)?(good|great|happy|fun|nice|glad|better|well)\b/i.test(s) ? 1.5 : 0;
    if (down + not > up) return 'concerned'; if (/\?["\u201d)\s]*$/.test(s)) return count(s, WOW) ? 'surprised' : 'curious'; if (count(s, WOW)) return up || /!/.test(s) ? 'excited' : 'surprised'; if (count(s, FUNNY)) return near < -1 ? 'warm' : 'amused';
    if (up) return near < -1.5 ? 'warm' : /!/.test(s) ? 'excited' : 'warm'; if (count(s, GRAVE)) return 'serious'; if (/!/.test(s)) return near < 0 ? 'serious' : 'excited'; if (/\b(honestly|apparently|technically|of course|obviously|allegedly|somehow|fine)\b/i.test(s)) return 'wry'; if (count(s, HMM)) return 'thoughtful';
    return near < 0 ? ['neutral', 'thoughtful', 'neutral'][s.length % 3] : near > 1 ? ['warm', 'neutral', 'warm'][s.length % 3] : ['neutral', 'warm', 'neutral', 'curious'][s.length % 4];
  };
  const plain = t => t.replace(/```[\s\S]*?```/g, ' code ').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/https?:\/\/\S+/g, ' a link ').replace(/[*_#`>|~]+/g, '').replace(/^\s*[-\u2022]\s+/gm, '').trim();
  const sentences = t => t.match(/[^.!?\u2026\n]*[.!?\u2026]+["'\u201d\u2019)]*\s*|[^.!?\u2026\n]+\n*|\n+/g) || [];
  /* group sentences so her speech flows, but start with a short one so she answers quickly. A very short one said on its own can sound
     as if somebody else had said it, so after the first line it goes along with the one before or after it */
  function chunk(raw, first) {
    const o = [], size = s => strip(s).trim().length; let b = '', max = first ? 70 : 165; const push = () => { if (b) { o.push(b); b = ''; max = 175; } };
    for (let x of sentences(raw)) {
      const scrap = size(b) + size(x) < 235 && (size(x) < 36 || size(b) < 36 && (o.length || !first));
      if (b && !scrap && (strip(b + x).length > max || /\n\s*$/.test(b) || strip(b).length > 46 && /^\s*\[/.test(x))) push();
      while (strip(x).length > 230) { const y = x.replace(TOO, ' '); let c = Math.max(y.lastIndexOf(', ', 200), y.lastIndexOf('; ', 200), y.lastIndexOf(': ', 200)) + 1; if (c < 50) c = x.lastIndexOf(' ', 200); if (c < 50) c = 200; push(); o.push(x.slice(0, c + 1)); x = x.slice(c + 1); } b += x;
    } push(); return o.filter(x => /[\p{L}\p{N}]/u.test(strip(x)));
  }
  // *word*: Claude marks the word she should lean on. It travels to her voice as an invisible sign and is never shown
  const LEAN = '\u2063', lean = t => t.replace(/(^|[\s("\u201c\u2018'])\*{1,2}([\p{L}\p{N}'\u2019-]+)\*{1,2}(?![\p{L}\p{N}])/gu, '$1' + LEAN + '$2'), bareText = t => t.split(LEAN).join('');
  const said = t => t.split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).length;
  function line(raw, all) {
    raw = lean(raw);
    const cues = []; let show = '', last = 0, prev; for (const m of raw.matchAll(CUE)) { const n = cueName(m[1]); if (!n) continue; show += raw.slice(last, m.index); cues.push({ name: n, i: show.length }); last = m.index + m[0].length; } show += raw.slice(last).replace(/\[[a-z]{0,14}$/i, '');
    if (!cues.length) { let i = 0; for (const s of sentences(show)) { const n = feel(s, all || show); if (n !== prev && /[\p{L}\p{N}]/u.test(s)) cues.push({ name: prev = n, i }); i += s.length; } }
    return { show: bareText(show), text: bareText(plain(show) || show.trim()), say: plain(show) || show.trim(), cues: cues.map(c => ({ name: c.name, at: c.i / Math.max(1, show.length), w: said(show.slice(0, c.i)) })), n: said(show) };
  }

  /* ---- one reading: lines go in with add(), end() closes it ---- */
  class Job {
    constructor(el, en) { Object.assign(this, { el, en, lines: [], at: -1, sent: 0, heard: 0, closed: false, dead: false, got: [], laid: 0, mode: audible() ? kind() : 'silent', id: 'j' + Math.random().toString(36).slice(2, 7) }); if (this.mode === 'own') wake(); }
    add(raw) {
      this.all = (this.all || '') + raw; for (const r of chunk(raw, !this.lines.length)) { const L = line(r, this.all); L.span = document.createElement('span'); L.dots = []; for (const w of L.show.split(/(\s+)/)) { if (!w) continue; if (/^\s+$/.test(w)) { L.span.append(w); continue; } const s = document.createElement('i'); s.textContent = w; L.span.append(s); L.dots.push(s); } this.el.append(L.span); this.lines.push(L); } this.pump();
    }
    end() { this.closed = true; this.pump(); }
    /* line i has just started to sound */
    mark(i) {
      const L = this.lines[i]; if (!L) return; this.at = i; L.k ??= track(L.text); { const W = L.k.words; if (W?.length && L.n) for (const c of L.cues) c.t = c.w ? W[Math.min(W.length - 1, Math.round(c.w / L.n * W.length))].t : 0; } V.speaking = true; this.t0 = performance.now(); this.scale = this.mode === 'silent' ? 1.06 / rate : scaleFor(); this.word = -1;
      this.clock = this.mode === 'own' ? () => (heard() - L.from) * 1000 : () => (performance.now() - this.t0) / this.scale; this.beat = this.t0;
      Face.play(L.k, L.text, L.cues, this.clock, () => this.mode === 'claude' && this.ms > 0 && performance.now() - this.beat < 190);
      this.lines.forEach((x, j) => { x.span.className = j < i ? 'was' : j === i ? 'on' : ''; }); V.online?.(L.span); V.onchange(); if (this.mode !== 'silent') this.pump();
    }
    pump() { if (this.dead) return; if (this.closed && this.heard >= this.lines.length) return this.over(); this[this.mode](); }
    claude() {
      const from = this.sent, due = !from || this.at >= from - 1 || this.closed && from < 40; if (from >= this.lines.length || !due) return;
      const L = this.lines.slice(from, from + 40).map((l, i) => ({ text: l.text.slice(0, 1990), voice: voice.slice(2), rate, id: this.id + '.' + (from + i), ...(this.en ? { language: 'en' } : {}) })); this.sent = from + L.length;
      tts[from ? 'add' : 'speak'](L, { voice: voice.slice(2), rate }).then(() => { this.heard = from + L.length; this.pump(); }, e => this.fail(e, from));
    }
    own() { while (this.sent < this.lines.length && this.sent - this.at < 4) { const i = this.sent++; if (!i) { const c = this.lines[0].cues[0]; if (c) Face.mood(c.name); V.onchange(); } /* the feeling comes before the words */ Own.say(spell(this.lines[i].say || this.lines[i].text).trim(), this.lines[i].cues).then(r => this.put(i, r)); } }
    /* a line that had to be said again can come in after the next one: they are always played in order */
    put(i, r) { this.got[i] = r; while (this.got[this.laid]) this.lay(this.laid, this.got[this.laid++]); }
    /* on a device that is slower than she talks, she waits a little before she starts, instead of stopping halfway */
    lead(i) { const v = Own.speed; return v > 1 ? Math.min(12, (v - 1) * this.lines.slice(i + 1).reduce((a, l) => a + l.text.length, 0) * .062) : 0; }
    lay(i, r) {
      if (this.dead) return; if (r.fail) { if (r.fail === 'load') { if (this.at < 0) V.onnote('Her built-in voice couldn\u2019t load here, so this one is captions only.'); return this.fail({ code: 'load' }, i); } this.heard++; return this.pump(); }
      const L = this.lines[i], b = ac.createBuffer(1, r.sound.length, r.sr), s = ac.createBufferSource(); b.copyToChannel(r.sound, 0); s.buffer = b; s.connect(out); L.from = Math.max(ac.currentTime + (this.free ? .09 : .34 + this.lead(i)), this.free || 0); /* before the first word she takes a moment, and her face gets there first */ s.start(L.from); this.free = L.from + b.duration + (/\n\s*$/.test(L.show) ? .5 : r.gap ?? .38) / rate ** .7; // comma < full stop < new paragraph
      L.k = r.k; L.src = s; s.onended = () => { this.heard++; this.pump(); };
    }
    silent() { if (this.busy) return; const i = this.at + 1, L = this.lines[i]; if (!L) return; this.busy = true; this.mark(i); this.tm = setTimeout(() => { this.busy = false; this.heard = i + 1; this.pump(); }, L.k.len * 1.06 / rate); }
    /* every frame: has the next line begun, and which word is she on? */
    tick() {
      if (this.mode === 'own') { const n = this.lines[this.at + 1], t = n?.from ? heard() : 0; if (n?.from && !n.felt && t >= n.from - .6) { n.felt = true; if (n.cues[0]) Face.mood(n.cues[0].name); } if (n?.from && !n.air && t >= n.from - .42) { n.air = true; if (this.at < 0 || n.k.len > 2300) Face.breathe(); } if (n?.from && !n.set && t >= n.from - .26) { n.set = true; Face.prepare(n.k, (n.from - t) * 1000); } if (n?.from && t >= n.from) this.mark(this.at + 1); }
      const L = this.lines[this.at]; if (!L?.k?.words) return; const t = this.clock() + 40, W = L.k.words; let j = this.word; while (j + 1 < W.length && t >= W[j + 1].t) j++; if (j === this.word) return; this.word = j;
      const D = L.dots.length, k = Math.min(D - 1, Math.floor(j * D / W.length)); L.dots.forEach((d, i) => { d.className = i < k ? 'said' : i === k ? 'now' : ''; });
    }
    stop() { if (this.dead) return; clearTimeout(this.tm); if (this.mode === 'claude') tts?.stop().catch(() => { }); if (this.mode === 'own') { this.dead = true; for (const l of this.lines) try { l.src?.stop(); } catch { } Own.drop(); } this.over(); }
    over() { this.dead = true; if (V.job === this) { V.job = null; V.speaking = false; Face.done(); } this.lines.forEach(l => l.span.className = 'was'); this.el.classList.remove('live'); V.onchange(); }
    fail(e, from) {
      if (this.dead) return; const c = e?.code; if (c === 'stopped' && !(V.drawn && !platOn)) return this.over(); if (c === 'not_granted' || c === 'unavailable') { tts = null; on = false; V.onchange(true); } if (c === 'rate_limited') V.onnote('Claude\u2019s voice needs a short break, so this one is captions only. Her built-in voice still works: it\u2019s in settings.');
      this.mode = 'silent'; this.busy = false; this.at = Math.max(this.at, from - 1); this.heard = this.at + 1; this.pump();
    }
  }
  let turning = false; const loop = () => { if (!V.job) { turning = false; return; } requestAnimationFrame(loop); V.job.tick(); }, spin = () => { if (!turning) { turning = true; requestAnimationFrame(loop); } }; // only while there is something to say

  const settle = () => { V.settled = true; if (!(voice in OWN && ownOk) && !(voice in CLAUDE && tts)) voice = ownOk ? FIRST : tts ? 'c-airy' : ''; V.onchange(true); if (kind() === 'own') Own.keep(); };
  const ready = (async () => {
    const t = await window.claude?.use('tts').catch(() => null) ?? null;
    if (t) {
      t.onLine(({ id }) => { const j = V.job; if (j?.mode !== 'claude' || !id?.startsWith(j.id + '.')) return; const p = j.lines[j.at]; if (p?.k && j.ms) learn(p.k.len, j.ms + 60); j.ms = 0; j.mark(+id.split('.')[1]); });
      t.onPosition(({ ms, id }) => { const j = V.job; if (j?.mode !== 'claude' || !id?.startsWith(j.id + '.') || +id.split('.')[1] !== j.at) return; j.ms = ms; j.beat = performance.now(); const w = j.beat - ms; j.t0 = Math.abs(w - j.t0) > 260 ? w : lerp(j.t0, w, .25); });
      t.onState(({ state: s }) => { const j = V.job; if (s === 'idle' && j?.mode === 'claude' && j.lines[j.at]?.k && j.ms) learn(j.lines[j.at].k.len, j.ms + 60); });
      tts = t; try { V.drawn = !!(await t.soundButton?.(voice in CLAUDE ? V.slot?.() : null, { tone: 'dark' })); } catch { }
      if (V.drawn) t.onSound?.(e => { const was = platOn; platOn = e.on; V.onchange(true); if (kind() !== 'claude') return; if (platOn && !was) V.onsound?.(); if (!platOn && was) V.job?.stop(); });
    } settle();
  })();

  return Object.defineProperties(V, Object.getOwnPropertyDescriptors({
    ready, wake, kind, audible, wants, strip, track, Own, feel: t => feel(t, t), get about() { const j = V.job; return !!j && j.sent > 0 && j.mode !== 'silent'; }, get voice() { return voice; }, get rate() { return rate; }, get pitch() { return pitch; }, get breath() { return breath; }, get tts() { return !!tts; }, get ownOk() { return ownOk; }, get loading() { return V.job?.mode === 'own' && !V.speaking && Own.pct < 100 ? Own.pct : null; },
    /* don't keep anyone waiting for an answer that may take a minute */
    async soon() { if (V.settled) return; await Promise.race([ready, wait(voice in OWN || !window.claude ? 700 : 2500)]); if (!V.settled) settle(); },
    turn(v) { on = v; store.set('sound', v); if (v) wake(); else V.job?.stop(); V.onchange(true); },
    async pick(k) { V.job?.stop(); voice = k; store.set('voice3', k); on = true; store.set('sound', true); if (k in OWN) wake(); try { V.drawn = !!(await tts?.soundButton?.(k in OWN ? null : V.slot?.(), { tone: 'dark' })); } catch { } V.onchange(true); },
    set(k, v) { store.set(k, v); if (k === 'rate') { rate = v; tts?.setRate?.(v); if (V.job) { V.job.ms = 0; } } if (k === 'pitch') pitch = v; if (k === 'breath') breath = v; V.onchange(true); },
    read(el, raw, open, en) { V.job?.stop(); const j = V.job = new Job(el, en); spin(); el.classList.add('live'); el.textContent = ''; if (raw) j.add(raw); if (!open) j.end(); V.onchange(); return j; },
    /* sound was just switched on: say what is on screen, aloud, from the line she is on */
    again() { const j = V.job; if (j?.mode !== 'silent' || !j.closed) return false; const rest = j.lines.slice(Math.max(0, j.at)), old = j.lines.slice(0, Math.max(0, j.at)).map(l => l.span), el = j.el; j.stop(); const n = V.job = new Job(el, j.en); spin(); el.classList.add('live'); el.replaceChildren(...old); for (const l of rest) { el.append(l.span); l.k = null; n.lines.push(l); } n.end(); return true; },
  }));
})();
