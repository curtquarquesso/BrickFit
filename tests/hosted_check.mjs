// BrickFit - hosted site/ end-to-end tests + main-flow screenshots.
import { chromium } from 'playwright';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { unzipSync } from 'fflate';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SITE = path.join(ROOT, 'site');
const SHOTS = path.join(ROOT, 'tests/screens');
const OUT = path.join(ROOT, 'tests/out_hosted');
fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

if (!fs.existsSync(path.join(SITE, 'index.html')) || !fs.existsSync(path.join(SITE, 'library', 'latest.json'))) {
  console.error('site/ or site/library/latest.json missing. Run npm run build:site and scripts/build_library.py first.');
  process.exit(1);
}

const MIME = { '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.gz': 'application/octet-stream', '.txt': 'text/plain; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css' };
const srv = http.createServer((q, s) => {
  let u = decodeURIComponent(q.url.split('?')[0]);
  if (u === '/' || u === '') u = '/index.html';
  const f = path.join(SITE, u);
  if (!f.startsWith(SITE) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { s.writeHead(404); s.end('not found'); return; }
  const ext = path.extname(f).toLowerCase();
  s.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(s);
}); await new Promise(res => srv.listen(0, '127.0.0.1', res));

const port = srv.address().port;
const origin = 'http://127.0.0.1:' + port;
const results = [];
let failed = 0;
const check = (name, ok, detail = '') => { results.push((ok ? 'PASS ' : 'FAIL ') + name + (detail !== '' ? ': ' + detail : '')); if (!ok) failed++; };

const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, acceptDownloads: true });
const errors = [];
const reqs = [];
page.on('pageerror', e => errors.push(e.message));
page.on('request', r => reqs.push(r.url()));

await page.goto(origin + '/');
await page.waitForFunction(() => window.BRF && window.BRF.bricks && window.BRF.bricks.hostedActive, null, { timeout: 60000 });

const libState = await page.evaluate(() => ({
  n: window.BRF.bricks.lib.index.length,
  colors: window.BRF.bricks.lib.colors ? window.BRF.bricks.lib.colors.size : 0,
  info: document.getElementById('libInfo').textContent,
  unfChecked: document.getElementById('includeUnofficial').checked,
  unfHidden: document.getElementById('unofficialWrap').hidden,
}));
check('hosted official LDraw index loads automatically', libState.n > 20000 && libState.colors > 200, libState.n + ' parts, ' + libState.colors + ' colours');
check('library release shown in UI', /20\d\d-\d\d/.test(libState.info), libState.info.slice(0, 120));
check('unofficial toggle visible and off by default', !libState.unfHidden && !libState.unfChecked);

// Step 1: Upload synthetic model -> scale & orient
await page.setInputFiles('#fileInput', path.join(ROOT, 'tests/samples/synthetic_tube_zup.stl'));
await page.waitForTimeout(300);
await page.evaluate(() => window.BRF.idle());
await page.screenshot({ path: path.join(SHOTS, 'hosted_01_model_loaded.png') });

// Search & place hosted LDraw bricks (3001 + 25269)
await page.fill('#partSearch', '3001');
await page.waitForTimeout(250);
const searchCount = await page.evaluate(() => window.BRF.bricks.results.length);
check('search works on hosted index ("3001")', searchCount > 0, searchCount + ' matches');

const g3001 = await page.evaluate(async () => {
  await window.BRF.bricks.addBrick('3001.dat', { pos: [0, 0, 0] });
  const g = await window.BRF.bricks.getGeom('3001.dat');
  return g ? { tris: g.tris.length / 9, missing: g.missing } : null;
});
check('part loads from compressed bundles over HTTP (3001.dat)', g3001 && g3001.tris > 100 && g3001.missing.length === 0, JSON.stringify(g3001));

// Check Cache API has cached versioned bundle URLs
const cacheKeys = await page.evaluate(async () => {
  const c = await caches.open('brickfit-ldraw-v1');
  return (await c.keys()).map(k => new URL(k.url).pathname);
});
check('Cache API stores immutable versioned library URLs', cacheKeys.some(k => /\/library\/[^/]+\/bundles\//.test(k)), cacheKeys.length + ' cached URLs');

// Check Stud.io baseline warning: set baseline to 2018-01-01 and place 25269.dat (first released 2019-09-09)
await page.fill('#studioBaseline', '2018-01-01');
await page.dispatchEvent('#studioBaseline', 'change');
await page.evaluate(async () => { await window.BRF.bricks.addBrick('25269.dat', { pos: [40, 0, 0] }); });
await page.waitForTimeout(300);
const compatWarn = await page.evaluate(() => ({ hidden: document.getElementById('brickCompatWarn').hidden, text: document.getElementById('brickCompatWarn').textContent }));
check('Stud.io baseline warning flags newer LDraw part (25269.dat > 2018-01-01)', !compatWarn.hidden && /25269\.dat/.test(compatWarn.text) && /2018-01-01/.test(compatWarn.text), compatWarn.text);

await page.evaluate(() => document.getElementById('stepBricks').scrollIntoView({ block: 'start' }));
await page.waitForTimeout(200);
await page.screenshot({ path: path.join(SHOTS, 'hosted_02_bricks_and_warning.png') });

// Toggle unofficial Parts Tracker ON and verify unofficial parts appear
await page.check('#includeUnofficial');
await page.waitForFunction(() => window.BRF.bricks.lib.index.some(e => e.tag === 'unofficial'), null, { timeout: 60000 });
const unfCount = await page.evaluate(() => window.BRF.bricks.lib.index.filter(e => e.tag === 'unofficial').length);
check('unofficial Parts Tracker toggle loads unofficial parts', unfCount > 1000, unfCount + ' unofficial parts');

// Export ZIP & check drag-in layout
await page.evaluate(() => document.getElementById('step6').scrollIntoView({ block: 'start' }));
await page.waitForTimeout(200);
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#exportBtn')]);
const zp = path.join(OUT, dl.suggestedFilename());
await dl.saveAs(zp);
const zf = unzipSync(fs.readFileSync(zp));
const znames = Object.keys(zf);
check('export zip has parts/ + connectivity/ + README_INSTALL.txt and no .bat/.command',
  znames.some(n => /\/parts\/.*\.dat$/.test(n)) && znames.some(n => /\/connectivity\/.*\.conn$/.test(n)) && znames.some(n => n.endsWith('/README_INSTALL.txt')) && !znames.some(n => /install\.(bat|command)$/.test(n)),
  znames.join(', '));
await page.screenshot({ path: path.join(SHOTS, 'hosted_03_export_dragin.png') });

// Check no requests outside the site origin
const badReqs = reqs.filter(u => !u.startsWith(origin + '/') && !/^(data|blob):/.test(u));
check('no requests outside the site origin', badReqs.length === 0, badReqs.join(', ') || reqs.length + ' same-origin requests');
check('no page errors on index.html', errors.length === 0, errors.join(' | '));

// Credits page
const cpage = await browser.newPage({ viewport: { width: 1200, height: 900 } });
const cerrs = [], creqs = [];
cpage.on('pageerror', e => cerrs.push(e.message));
cpage.on('request', r => creqs.push(r.url()));
await cpage.goto(origin + '/credits.html');
await cpage.waitForFunction(() => /Official release/.test(document.getElementById('ldrawMeta').textContent), null, { timeout: 15000 });
const ctxt = await cpage.evaluate(() => document.body.innerText);
check('credits.html has LDraw CC BY attribution, privacy note, and disclaimer',
  /CC BY 4\.0/.test(ctxt) && /CC BY 2\.0/.test(ctxt) && /never leave your computer/.test(ctxt) && /LEGO is a trademark of the LEGO Group/.test(ctxt));
check('credits.html has no external requests or errors', cerrs.length === 0 && creqs.every(u => u.startsWith(origin + '/')));
await cpage.screenshot({ path: path.join(SHOTS, 'hosted_04_credits.png') });

await browser.close();
srv.close();
fs.writeFileSync(path.join(ROOT, 'tests/RESULTS_hosted.txt'), results.join('\n') + '\n\n' + (failed ? failed + ' FAILED' : 'ALL PASSED') + '\n');
console.log(results.join('\n'));
console.log(failed ? failed + ' FAILED' : 'ALL PASSED');
process.exit(failed ? 1 : 0);
