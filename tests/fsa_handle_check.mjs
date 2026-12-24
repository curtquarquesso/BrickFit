// Exercise the showDirectoryPicker code path: navigator.storage.getDirectory() returns a real FileSystemDirectoryHandle
// (OPFS). Copy the test library into OPFS, stub showDirectoryPicker to return it, click the button.
import { chromium } from 'playwright';
import http from 'http'; import fs from 'fs'; import path from 'path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
fs.mkdirSync(path.join(ROOT, 'tests/screens'), { recursive: true });
const srv = http.createServer((q, s) => { s.writeHead(200, { 'content-type': 'text/html' }); s.end(fs.readFileSync(ROOT + '/brickfit.html')); }).listen(0);
const files = [];
(function walk(d, rel) { for (const f of fs.readdirSync(d)) { const p = path.join(d, f), r = rel ? rel + '/' + f : f; if (fs.statSync(p).isDirectory()) walk(p, r); else files.push([r, fs.readFileSync(p).toString('base64')]); } })(ROOT + '/tests/.cache/ldraw_lib', '');
const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
await p.goto('http://127.0.0.1:' + srv.address().port + '/'); await p.waitForFunction(() => window.BRF && window.BRF.bricks);
await p.evaluate(async (files) => {
  const root = await navigator.storage.getDirectory();
  const lib = await root.getDirectoryHandle('ldraw', { create: true });
  for (const [rel, b64] of files) {
    const segs = rel.split('/'); let d = lib;
    for (const s of segs.slice(0, -1)) d = await d.getDirectoryHandle(s, { create: true });
    const fh = await d.getFileHandle(segs.at(-1), { create: true }); const w = await fh.createWritable();
    await w.write(Uint8Array.from(atob(b64), c => c.charCodeAt(0))); await w.close();
  }
  window.showDirectoryPicker = async () => lib;
}, files);
await p.click('#pickLib');
await p.waitForFunction(() => window.BRF.bricks.lib.index.length > 0, null, { timeout: 60000 });
const r1 = await p.evaluate(() => ({ n: window.BRF.bricks.lib.index.length, kind: window.BRF.bricks.lib.sources[0].src.kind, info: document.getElementById('libInfo').textContent }));
const g = await p.evaluate(async () => { const g = await window.BRF.bricks.getGeom('3062b.dat'); await window.BRF.bricks.addBrick('3960.dat'); return g && g.tris.length / 9; });
let fsaFail = 0;
console.log(((r1.kind === 'handle' && r1.n === 38 && g === 232 && errs.length === 0) ? 'PASS' : (fsaFail++, 'FAIL')) + ' File System Access path (directory handle): ' + JSON.stringify(r1) + ' 3062b tris ' + g + ' errors ' + errs.length);
// remembered handle in IndexedDB
const stored = await p.evaluate(() => new Promise(res => { const r = indexedDB.open('brf', 1); r.onsuccess = () => { const q = r.result.transaction('kv').objectStore('kv').get('library'); q.onsuccess = () => res(q.result ? q.result.kind + ':' + q.result.name : null); }; }));
await p.reload(); await p.waitForFunction(() => window.BRF && window.BRF.bricks); await p.waitForTimeout(300);
const btn = await p.evaluate(() => [document.getElementById('reopenLib').hidden, document.getElementById('reopenLib').textContent]);
if (!btn[0]) { await p.click('#reopenLib'); await p.waitForTimeout(1500); }
const n2 = await p.evaluate(() => window.BRF.bricks.lib.index.length);
console.log(((stored && !btn[0] && n2 === 38) ? 'PASS' : (fsaFail++, 'FAIL')) + ' remembered folder handle in IndexedDB: stored=' + stored + ' button=' + JSON.stringify(btn) + ' reindexed=' + n2);
await p.screenshot({ path: ROOT + '/tests/screens/bricks_fsa.png' });
await b.close(); srv.close();
process.exit(fsaFail ? 1 : 0);
