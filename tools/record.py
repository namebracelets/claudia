#!/usr/bin/env python3
"""Record lines for Claudia ahead of time, so a page can play them without her 67 MB voice.

    python3 tools/record.py lines.txt out/today        ->  out/today.json + out/today.wav   (about 48 KB for each second of speech)

lines.txt has one message per line, exactly as the page will pass it to claudia.say(). Moods may stand in it: [warm] Hello. [curious] What's new?
In the page:  Claudia.float({ light: true, lines: 'out/today.json', say: 'the same text' })      light = never fetch the big voice; anything not recorded is shown as captions
Needs Python with Playwright and Chrome or Chromium (CHROME=/path/to/chrome if it isn't found). It makes three takes of every sentence and keeps the clearest."""
import base64, functools, http.server, json, os, pathlib, shutil, sys, threading, wave
from playwright.sync_api import sync_playwright

if len(sys.argv) != 3: sys.exit(__doc__)
texts = [t.strip() for t in open(sys.argv[1], encoding='utf-8') if t.strip()]; out = pathlib.Path(sys.argv[2]); out.parent.mkdir(parents=True, exist_ok=True)
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(pathlib.Path(__file__).resolve().parent.parent))); threading.Thread(target=srv.serve_forever, daemon=True).start(); base = f'http://127.0.0.1:{srv.server_port}/'
JS = """async texts => {
  const V = Claudia.parts.Voice, O = V.Own, b64 = a => { const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); }, small = (a, m) => Int16Array.from(a, v => Math.max(-32767, Math.min(32767, Math.round(v * m)))), r3 = a => Array.from(a || [], v => Math.round(v * 1e3) / 1e3), done = new Set(), lines = [];
  await V.soon(); await O.load(); if (O.simple) throw Error('only her simpler voice runs here');
  for (const t of texts) for (const raw of V.chunk(t, true)) {
    const L = V.line(raw, t), text = V.spell(L.say || L.text).trim(); if (done.has(text)) continue; done.add(text); let best = null;
    for (let i = 0; i < 3; i++) { const r = await O.say(text, L.cues); if (r.fail) throw Error(r.fail); if (!best || (r.sure ?? 0) > (best.sure ?? 0)) best = r; }
    const { lips, aim, ...k } = best.k; lines.push({ text, sr: best.sr, gap: best.gap, k: { ...k, env: r3(k.env), tune: r3(k.tune) }, lips: b64(small(lips, 1000)), aim: aim ? b64(small(aim, 1000)) : undefined, pcm: b64(small(best.sound, 32767)) });
  }
  return lines;
}"""
with sync_playwright() as p:
    exe = os.environ.get('CHROME') or next((x for x in map(shutil.which, ('google-chrome', 'chromium', 'chromium-browser', 'chrome')) if x), None)
    b = p.chromium.launch(executable_path=exe, args=['--no-sandbox']) if exe else p.chromium.launch(args=['--no-sandbox']); g = b.new_page(); g.set_default_timeout(0)
    g.route('**/blank.html', lambda r: r.fulfill(content_type='text/html', body='<!doctype html><title>recording</title><script src="claudia.js"></script>')); g.goto(base + 'blank.html'); lines = g.evaluate(JS, texts); b.close()
pcm, at = [], 0
for l in lines: q = base64.b64decode(l.pop('pcm')); l['from'], l['n'] = at, len(q) // 2; at += l['n']; pcm.append(q)
if len({l['sr'] for l in lines}) != 1: sys.exit('mixed sample rates')
with wave.open(str(out.with_suffix('.wav')), 'wb') as f: f.setnchannels(1); f.setsampwidth(2); f.setframerate(lines[0]['sr']); f.writeframes(b''.join(pcm))
json.dump({'who': 'claudia', 'lines': lines}, open(out.with_suffix('.json'), 'w'), separators=(',', ':')); print(f"{len(lines)} recordings, {at / lines[0]['sr']:.1f} seconds, {out.with_suffix('.wav').stat().st_size // 1024} KB of sound")
