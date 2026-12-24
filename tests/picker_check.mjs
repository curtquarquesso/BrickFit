import { chromium } from 'playwright';
import fs from 'fs'; import path from 'path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
fs.mkdirSync(path.join(ROOT, 'tests/screens'), { recursive: true });
const out = []; let failed = 0;
const check = (n, ok, d) => { out.push((ok ? 'PASS ' : 'FAIL ') + n + (d !== undefined ? ': ' + d : '')); if (!ok) failed++; };
const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1500, height: 1100 } });
const errs = [], net = []; p.on('pageerror', e => errs.push(e.message)); p.on('request', r => { if (!/^(file|data|blob):/.test(r.url())) net.push(r.url()); });
await p.goto('file://' + ROOT + '/brickfit.html'); await p.waitForFunction(() => window.BRF && window.BRF.bricks);
check('upload button is visible next to the library button', await p.evaluate(() => { const u = document.getElementById('uploadLib'); const r = u.getBoundingClientRect(); return !!u && r.width > 0 && r.height > 0 && u.textContent.trim() === 'Upload folder instead (works with Program Files)' && u.parentElement === document.getElementById('pickLib').parentElement; }));
// upload button opens the webkitdirectory input
await p.evaluate(() => { window.__opened = null; for (const id of ['libDirInput', 'customDirInput']) { const el = document.getElementById(id); el.click = () => { window.__opened = id; }; } });
await p.click('#uploadLib');
check('upload button opens the folder-upload input', (await p.evaluate(() => window.__opened)) === 'libDirInput');
await p.evaluate(() => { window.__opened = null; });
await p.click('#uploadCustomLib');
check('custom upload button opens the custom folder-upload input', (await p.evaluate(() => window.__opened)) === 'customDirInput');
// picker rejections
for (const [name, msg] of [['AbortError', 'The user aborted a request.'], ['SecurityError', 'blocked'], ['NotAllowedError', 'Permission denied']]) {
  await p.evaluate(([name, msg]) => { window.showDirectoryPicker = async () => { throw new DOMException(msg, name); }; document.getElementById('libPickNote').hidden = true; window.__opened = null; }, [name, msg]);
  await p.click('#pickLib'); await p.waitForTimeout(150);
  const st = await p.evaluate(() => ({ hidden: document.getElementById('libPickNote').hidden, text: document.getElementById('libPickNote').textContent, opened: window.__opened }));
  check('picker rejection ' + name + ' shows the Program Files note with both options', !st.hidden && /system files/.test(st.text) && /Upload folder instead/.test(st.text) && /Documents/.test(st.text) && /remember/.test(st.text) && st.opened === null, st.text.slice(0, 90));
}
await p.evaluate(() => { window.showDirectoryPicker = async () => { throw new DOMException('x', 'AbortError'); }; });
await p.click('#pickCustomLib'); await p.waitForTimeout(150);
check('custom folder picker rejection shows the note for custom parts', await p.evaluate(() => { const n = document.getElementById('libPickNote'); return !n.hidden && /custom parts folder was not opened/.test(n.textContent) && /upload custom parts folder instead/.test(n.textContent); }));
await p.screenshot({ path: ROOT + '/tests/screens/bricks_picker_note.png' });
// large library through the folder-upload (webkitdirectory) path
const LIB = ROOT + '/tests/.cache/big_lib/ldraw';
let t0 = Date.now();
await p.setInputFiles('#libDirInput', LIB);
await p.waitForFunction(() => window.BRF.bricks.lib.index.length > 0 && document.getElementById('libProgress').hidden, null, { timeout: 300000 });
const wall = Date.now() - t0;
const r = await p.evaluate(() => ({ n: window.BRF.bricks.lib.index.length, kind: window.BRF.bricks.lib.sources[0].src.kind, ms: window.BRF.bricks.indexMs, info: document.getElementById('libInfo').textContent, colors: window.BRF.bricks.lib.colors.size, note: document.getElementById('libPickNote').hidden }));
check('folder upload indexes the large library (49,001 top-level parts)', r.kind === 'files' && r.n === 49001, JSON.stringify({ n: r.n, kind: r.kind, indexMs: Math.round(r.ms), wallMs: wall, colors: r.colors }));
console.log('TIMING folder upload: index ' + Math.round(r.ms) + ' ms, wall incl. file selection ' + wall + ' ms');
// resolve a real part with subfiles/primitives from the path->File map, and search
const g = await p.evaluate(async () => { const t = performance.now(); const a = await window.BRF.bricks.getGeom('3062b.dat'); const c = await window.BRF.bricks.getGeom('3960.dat'); await window.BRF.bricks.addBrick('3960.dat'); return { a: a && a.tris.length / 9, c: c && c.tris.length / 9, ms: Math.round(performance.now() - t), bricks: window.BRF.bricks.bricks.length }; });
check('parts resolve and flatten from the uploaded folder (3062b 232 tris, 3960 1400 tris)', g.a === 232 && g.c === 1400 && g.bricks === 1, JSON.stringify(g));
await p.fill('#partSearch', 'dish'); await p.waitForTimeout(300);
const s = await p.evaluate(() => document.getElementById('resultInfo').textContent);
check('search works on the large index', /[1-9]/.test(s), s);
await p.evaluate(() => document.getElementById('stepBricks').scrollIntoView({ block: 'start' }));
await p.screenshot({ path: ROOT + '/tests/screens/bricks_big_upload.png' });
// small subset via upload still fine, and note hidden after upload
check('no page errors', errs.length === 0, errs.join(' | '));
check('no network requests', net.length === 0, net.length);
await b.close();
fs.writeFileSync(ROOT + '/tests/RESULTS_picker.txt', out.join('\n') + '\n\n' + (failed ? failed + ' FAILED' : 'ALL PASSED') + '\n');
console.log(out.join('\n')); console.log(failed ? failed + ' FAILED' : 'ALL PASSED');
process.exit(failed ? 1 : 0);