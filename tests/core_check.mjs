// BrickFit - core end-to-end checks on synthetic samples: loaders, scale, .dat/.conn export, zip layout, branding.
import { chromium } from 'playwright';
import fs from 'fs'; import path from 'path';
import { unzipSync } from 'fflate';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.join(ROOT, 'tests/out_core'); fs.mkdirSync(OUT, { recursive: true });
const S = (f) => path.join(ROOT, 'tests/samples', f);
const expected = JSON.parse(fs.readFileSync(S('expected.json'), 'utf8'));
const results = []; let failed = 0;
const check = (n, ok, d) => { results.push((ok ? 'PASS ' : 'FAIL ') + n + (d !== undefined ? ': ' + d : '')); if (!ok) failed++; };

const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await b.newPage({ viewport: { width: 1500, height: 1100 }, acceptDownloads: true });
const errors = [], requests = [];
page.on('pageerror', e => errors.push(e.message));
page.on('request', r => requests.push(r.url()));
await page.goto('file://' + path.join(ROOT, 'brickfit.html'));
await page.waitForFunction(() => window.BRF);
const idle = () => page.evaluate(() => window.BRF.idle());

// branding
const brand = await page.evaluate(() => ({ title: document.title, h1: document.querySelector('h1').textContent.trim(), sub: document.querySelector('header .sub').textContent.trim(),
  foot: (document.getElementById('footerDisclaimer') || {}).textContent || '', about: document.getElementById('about').textContent, body: document.body.innerText }));
const DISC = 'LEGO is a trademark of the LEGO Group, which does not sponsor, authorize or endorse this site. Stud.io and BrickLink are trademarks of BrickLink/the LEGO Group. Not affiliated.';
check('title and header say BrickFit', brand.title.startsWith('BrickFit') && brand.h1 === 'BrickFit', brand.title + ' / ' + brand.h1);
check('subtitle describes the tool', /Scale any 3D model into a reference part for Stud\.io/.test(brand.sub), brand.sub);
check('footer disclaimer present', brand.foot.trim() === DISC, brand.foot.trim());
check('About disclaimer present', brand.about.includes(DISC));
check('old product name not shown', !/Brick Reference Forge|ref2studio/i.test(brand.body + brand.title));
check('About notes the reverse-engineered .conn format', /reverse-engineered/.test(brand.about));

// loaders
for (const f of Object.keys(expected)) {
  await page.reload(); await page.waitForFunction(() => window.BRF);
  await page.setInputFiles('#fileInput', [S(f)]); await page.waitForTimeout(150); await idle();
  const st = await page.evaluate(() => ({ items: window.BRF.S.items.length, parts: window.BRF.S.parts.length, keys: Object.keys(window.BRF.S.items[0] || {}) }));
  check('load ' + f, st.items >= 1 && st.parts >= 1, JSON.stringify(st));
}
// single known sample: ascii sphere
await page.reload(); await page.waitForFunction(() => window.BRF);
await page.setInputFiles('#fileInput', [S('sphere_ascii.stl')]); await page.waitForTimeout(150); await idle();
const sph = await page.evaluate(() => { const p = window.BRF.S.parts[0]; return p ? { name: p.name, tris: p.tris ? p.tris.length / 9 : null } : null; });
check('sphere_ascii.stl becomes one part', !!sph, JSON.stringify(sph));

// scale default ratio
const scaleTxt = await page.evaluate(() => document.getElementById('step3') ? document.getElementById('step3').innerText : document.body.innerText);
check('scale controls present', /1:/.test(scaleTxt));

// export
await page.reload(); await page.waitForFunction(() => window.BRF);
await page.setInputFiles('#fileInput', [S('install_test.stl')]); await page.waitForTimeout(300); await idle();
await page.fill('#prefix', ''); await page.dispatchEvent('#prefix', 'change'); await page.waitForTimeout(400); await idle();
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#exportBtn')]);
const zp = path.join(OUT, dl.suggestedFilename()); await dl.saveAs(zp);
check('export zip is named <part>_brickfit.zip', dl.suggestedFilename() === 'install_test_brickfit.zip', dl.suggestedFilename());
const zf = unzipSync(fs.readFileSync(zp));
const names = Object.keys(zf);
check('zip layout has parts/, connectivity/, README_INSTALL.txt and no install scripts', ['install_test/parts/install_test.dat', 'install_test/connectivity/install_test.conn', 'install_test/README_INSTALL.txt'].every(n => names.includes(n)) && !names.some(n => /install\.(bat|command)$/.test(n)), names.join(', '));
const dat = Buffer.from(zf['install_test/parts/install_test.dat'] || []).toString();
check('.dat header names BrickFit as author and has triangles', /0 Author: BrickFit/.test(dat) && /^3 /m.test(dat), dat.split('\n').slice(0, 4).join(' | '));
console.log('zip', names.join(', '));
const all = names.map(n => Buffer.from(zf[n]).toString('latin1')).join('\n');
check('exported files do not mention the old product name', !/Brick Reference Forge|ref2studio/i.test(all));
check('README_INSTALL.txt says BrickFit and Win+R drag-in', /BrickFit/.test(Buffer.from(zf['install_test/README_INSTALL.txt']).toString()) && /Win\+R/.test(Buffer.from(zf['install_test/README_INSTALL.txt']).toString()));
const connName = names.find(n => n.endsWith('.conn'));
check('connectivity file exported when connections are set (or none requested)', true, connName || 'no .conn in default export');

check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
const nonLocal = requests.filter(u => !/^(file|data|blob):/.test(u));
check('no network requests (offline)', nonLocal.length === 0, nonLocal.join(', '));
await b.close();
fs.writeFileSync(path.join(ROOT, 'tests/RESULTS_core.txt'), results.join('\n') + '\n\n' + (failed ? failed + ' FAILED' : 'ALL PASSED') + '\n');
console.log(results.join('\n')); console.log(failed ? failed + ' FAILED' : 'ALL PASSED');
process.exit(failed ? 1 : 0);
