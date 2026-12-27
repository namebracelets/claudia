// Her resting mouths, drawn by the full version of her face: the finished mouth (before sharpening) for each smile in AT.
// node tools/rest/cells.js <out folder> -.35 0 .3 .55 .8 1.05 1.3 1.6 1.9     writes <n>.rgba (480 x 400, straight from the graphics card)
// python3 tools/rest/make_rest.py <out folder> img                              makes rest.webp and rest.json from them
// Needs Node with Playwright, and Python with numpy and Pillow
const http = require("http"), path = require("path"), { chromium } = require("playwright"), fs = require("fs"), HER = path.resolve(__dirname, "../..");
const TYPES = { js: "text/javascript", webp: "image/webp", txt: "text/plain", json: "application/json", csv: "text/csv", wasm: "application/wasm" }, PAGE = '<!doctype html><meta charset="utf-8"><div id="h" style="position:fixed;left:0;top:0;width:480px;height:600px"></div><script src="claudia.js"></script>';
const serve = () => new Promise((ok) => { const s = http.createServer((q, r) => { const u = decodeURIComponent(q.url.split("?")[0]), p = path.join(HER, path.normalize(u)); if (u === "/") { r.writeHead(200, { "Content-Type": "text/html" }); return r.end(PAGE); } if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) { r.writeHead(404); return r.end(); } r.writeHead(200, { "Content-Type": TYPES[p.split(".").pop()] || "application/octet-stream" }); fs.createReadStream(p).pipe(r); }).listen(0, "localhost", () => ok(s)); });
const [dir, ...at] = process.argv.slice(2);
(async () => {
  const s = await serve(), b = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] }), p = await (await b.newContext({ viewport: { width: 500, height: 640 } })).newPage();
  await p.goto(`http://localhost:${s.address().port}/`);
  await p.evaluate(() => { window.her = Claudia.show("#h"); }); await p.waitForFunction(() => Claudia.parts.Face.gl); await p.waitForTimeout(500);
  fs.mkdirSync(dir, { recursive: true });
  const px = await p.evaluate((at) => {
    const F = Claudia.parts.Face, gl = F.cv.getContext("webgl"), SHUT = [.01, -.38, -.82, .37, .3, -.42, 0, 0, 0]; F.size({ off: true }); F._.slow();
    gl.activeTexture(gl.TEXTURE5); const tex = gl.getParameter(gl.TEXTURE_BINDING_2D), fb = gl.createFramebuffer(); const out = [];
    for (const s of at) { F._.draw((s - .14) / .91, SHUT); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0); const a = new Uint8Array(480 * 400 * 4); gl.readPixels(0, 0, 480, 400, gl.RGBA, gl.UNSIGNED_BYTE, a); gl.bindFramebuffer(gl.FRAMEBUFFER, null); let t = ""; for (let i = 0; i < a.length; i += 32768) t += String.fromCharCode(...a.subarray(i, i + 32768)); out.push(btoa(t)); }
    return out; }, at.map(Number));
  px.forEach((t, i) => fs.writeFileSync(`${dir}/${i}.rgba`, Buffer.from(t, "base64"))); console.log("drawn:", at.join(", ")); await b.close(); s.close();
})().catch((e) => { console.log("FAILED", e.stack.slice(0, 500)); process.exit(1); });
