// A second pair of hands: turns numbers into sound while speak.js is already thinking about what comes next.
// On a device with enough processor cores there are two of these: the first does the front half and hands it on to the second.
import { throat } from './engine12.js';
let T = null, port = null, line = Promise.resolve(), box = null; const clock = () => performance.now();
/* the back half, one slice at a time; when the last slice of a batch is in, the sound goes out */
function take({ data: d }) { try { if (d.t === 'hush') { T.hush(); box = null; return; } const t0 = clock(); box ??= { y: new Float32Array(d.n * 1920), k: 0, ms: 0 }; T.back(d.m, box.y, box.k++ * 1920); box.ms += clock() - t0; if (box.k === d.n) { const { y, ms } = box; box = null; postMessage({ t: 'pcm', id: d.id, y, ms, two: true }, [y.buffer]); } } catch (e) { postMessage({ t: 'fail', m: String(e?.message || e) }); } }
onmessage = ({ data: d }) => { line = line.then(async () => {
  if (d.t === 'load') { T = await throat(d.wasm, d.part, d.files, d.which); port = d.port || null; if (d.which === 2) port.onmessage = take; postMessage({ t: 'ready' }); }
  else if (d.t === 'hush') { T.hush(); port?.postMessage({ t: 'hush' }); }
  else if (d.two && port) { const n = d.l.length / 32; let ms = 0; for (let i = 0; i < n; i++) { const t0 = clock(), m = T.front(d.l.subarray(i * 32, i * 32 + 32)); ms += clock() - t0; port.postMessage({ t: 'mid', id: d.id, m, n }, [m.buffer]); } postMessage({ t: 'front', id: d.id, ms }); }
  else { const t0 = clock(), y = T.play(d.l); postMessage({ t: 'pcm', id: d.id, y, ms: clock() - t0 }, [y.buffer]); }
}).catch(e => postMessage({ t: 'fail', m: String(e?.message || e) })); };
