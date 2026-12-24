import { chromium } from 'playwright';
import fs from 'fs'; import http from 'http'; import path from 'path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = []; let failed = 0;
const check = (n, ok, d) => { out.push((ok ? 'PASS ' : 'FAIL ') + n + (d !== undefined ? ': ' + d : '')); if (!ok) failed++; };
const srv = http.createServer((q, s) => { s.writeHead(200, { 'content-type': 'text/html' }); s.end(fs.readFileSync(ROOT + '/brickfit.html')); }).listen(0);
const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1500, height: 1100 } });
const errs = []; p.on('pageerror', e => errs.push(e.message));
await p.goto('http://127.0.0.1:' + srv.address().port + '/'); await p.waitForFunction(() => window.BRF);
await p.setInputFiles('#fileInput', path.join(ROOT, 'tests/samples/install_test.stl')); await p.waitForTimeout(1200);
const r = await p.evaluate(async () => {
  const root = await navigator.storage.getDirectory();
  const cp = await root.getDirectoryHandle('CustomParts', { create: true });
  await window.BRF.installDirect(cp);
  const read = async (d, n) => new Uint8Array(await (await (await d.getFileHandle(n)).getFile()).arrayBuffer());
  const parts = await cp.getDirectoryHandle('parts'); const conn = await cp.getDirectoryHandle('connectivity');
  const dat = await read(parts, 'install_test.dat'); const cn = await read(conn, 'install_test.conn');
  const packed = window.BRF.lastPacked || null;
  // second install backs up
  await window.BRF.installDirect(cp);
  const names = []; for await (const [n] of cp.entries()) names.push(n);
  let backups = []; if (names.includes('backup')) { const bk = await cp.getDirectoryHandle('backup'); for await (const [n] of bk.entries()) { const t = await bk.getDirectoryHandle(n); for await (const [s2, h2] of t.entries()) for await (const [f] of h2.entries()) backups.push(n + '/' + s2 + '/' + f); } }
  return { datLen: dat.length, connLen: cn.length, names, backups, info: document.getElementById('installDirectInfo').textContent };
});
check('Install directly writes .dat into parts/ and .conn into connectivity/ of the chosen folder', r.datLen > 0 && r.connLen > 0, JSON.stringify({ datLen: r.datLen, connLen: r.connLen }));
check('Install directly backs up existing files to backup/<timestamp>/', r.backups.some(x => x.endsWith('parts/install_test.dat')) && r.backups.some(x => x.endsWith('connectivity/install_test.conn')), JSON.stringify(r.backups));
// content equals exported files
const same = await p.evaluate(async () => { const root = await navigator.storage.getDirectory(); const cp = await root.getDirectoryHandle('CustomParts'); const f = await (await (await cp.getDirectoryHandle('parts')).getFileHandle('install_test.dat')).getFile(); const txt = await f.text(); const flat = window.BRF.buildFiles(); const exp = new TextDecoder().decode(flat['install_test.dat']); return txt === exp && txt.startsWith('0 '); });
check('installed .dat is identical to the exported .dat', same);
// blocked / rejected picker shows note
await p.evaluate(() => { window.showDirectoryPicker = async () => { throw new DOMException('The user aborted a request.', 'AbortError'); }; });
await p.evaluate(() => { const d = document.getElementById('manualInstall'); if (d) d.open = true; });
await p.click('#installDirect'); await p.waitForTimeout(300);
const note = await p.evaluate(() => document.getElementById('installDirectInfo').textContent);
check('rejected folder picker shows the AppData note and points to Win+R drag-in', /LOCALAPPDATA/.test(note) && /Win\+R/.test(note), note.slice(0, 100));
// copy path buttons exist
check('manual install section with copy-path buttons present', await p.evaluate(() => !!document.getElementById('copyWinPath') && !!document.getElementById('copyMacPath') && !!document.getElementById('manualInstall')));
check('no page errors', errs.length === 0, errs.join(' | '));
await b.close(); srv.close();
fs.writeFileSync(ROOT + '/tests/RESULTS_install_direct.txt', out.join('\n') + '\n\n' + (failed ? failed + ' FAILED' : 'ALL PASSED') + '\n');
console.log(out.join('\n')); console.log(failed ? failed + ' FAILED' : 'ALL PASSED');process.exit(failed ? 1 : 0);
