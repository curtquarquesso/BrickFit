// BrickFit - connection marker visibility (synthetic model, default anti-stud preset).
import { chromium } from 'playwright';
import fs from 'fs'; import path from 'path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SHOTS = path.join(ROOT, 'tests/screens'); fs.mkdirSync(SHOTS, { recursive: true });
const out = []; let failed = 0;
const check = (n, ok, d) => { console.log("CHK", n); out.push((ok ? 'PASS ' : 'FAIL ') + n + (d !== undefined ? ': ' + d : '')); if (!ok) failed++; };
const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 1400, height: 900 } });
const errs = []; p.on('pageerror', e => errs.push(e.message));
await p.goto('file://' + path.join(ROOT, 'brickfit.html')); await p.waitForFunction(() => window.BRF);
await p.setInputFiles('#fileInput', path.join(ROOT, 'tests/samples/synthetic_box.stl')); await p.waitForTimeout(1200);
await p.evaluate(() => window.BRF.idle());
// hide the reference 1x1 brick / 6x6 plate so colour counts only see markers and the model
await p.uncheck('#showRef'); await p.waitForTimeout(200);
// synthetic_box is 40x30x20 mm; use 1:1 so the model is brick-sized (default 1:100 makes it tiny)
await p.fill('#ratioN', '1'); await p.dispatchEvent('#ratioN', 'change'); await p.waitForTimeout(500); await p.evaluate(() => window.BRF.idle());
check('default connection preset is bottom anti-stud', (await p.inputValue('#connPreset')) === 'bottomAnti', await p.inputValue('#connPreset'));

// Grab the canvas and classify pixels. Marker pixels = noticeably blue (anti) or red (stud) compared with the model/background.
const stats = (mode) => p.evaluate((mode) => {
  const c = document.getElementById('c');
  const grab = () => { window.BRF.ctx.render(); const t = document.createElement('canvas'); t.width = c.width; t.height = c.height; const g = t.getContext('2d'); g.drawImage(c, 0, 0); return g.getImageData(0, 0, t.width, t.height).data; };
  const setM = (on) => { const m = document.getElementById('showMarkers'); if (m.checked !== on) { m.checked = on; m.dispatchEvent(new Event('change')); } };
  setM(false); const off = grab(); setM(true); const on = grab();
  let blue = 0, red = 0, model = 0, kept = 0;
  for (let i = 0; i < on.length; i += 4) {
    const r = on[i], g = on[i+1], bl = on[i+2];
    const changed = Math.abs(r - off[i]) + Math.abs(g - off[i+1]) + Math.abs(bl - off[i+2]) > 18;
    if (changed && bl > r + 25 && bl > g + 10) blue++;
    if (changed && r > bl + 40 && r > g + 40) red++;
    const isBg = Math.abs(off[i] - 0x2b) < 6 && Math.abs(off[i+1] - 0x30) < 6 && Math.abs(off[i+2] - 0x36) < 6;
    if (!isBg) { model++; if (!changed) kept++; }
  }
  return { blue, red, model, kept, ratio: model ? kept / model : 0 };
}, mode);
async function setMarkers(on) { if (on) await p.check('#showMarkers'); else await p.uncheck('#showMarkers'); await p.waitForTimeout(150); }
async function viewFrom(dir) {
  await p.evaluate((dir) => {
    const cam = window.BRF.ctx.camera, ctl = window.BRF.ctx.controls, L = window.BRF.S.ldAll;
    const c = [(L.min[0] + L.max[0]) / 2, -(L.min[1] + L.max[1]) / 2, -(L.min[2] + L.max[2]) / 2];
    const d = cam.position.distanceTo(ctl.target) || 300;
    ctl.target.set(c[0], c[1], c[2]);
    cam.position.set(c[0] + dir[0] * d, c[1] + dir[1] * d, c[2] + dir[2] * d);
    cam.lookAt(ctl.target); ctl.update(); window.BRF.ctx.render();
  }, dir);
  await p.waitForTimeout(150);
}
async function modelVisibility() { return stats(); }

// default camera (fit view from above/front): anti-stud is under the model, ghost pass should show it
await p.click('#fit'); await p.waitForTimeout(300);
let c = await stats();
check('default view from above: anti-stud marker visible through the model (ghost pass)', c.blue > 40, c.blue + ' blue marker pixels');
await p.screenshot({ path: path.join(SHOTS, 'markers_above_default.png') });
let mv = c;
check('default view: model pixels still >= 95% visible with markers on', mv.ratio >= 0.95, (mv.ratio * 100).toFixed(2) + '% of ' + mv.model + ' model pixels unchanged');

// from below: solid marker visible
await viewFrom([0.35, -1, 0.6]);
c = await stats();
check('view from below: anti-stud socket + arrow visible (solid pass)', c.blue > 150, c.blue + ' blue marker pixels');
await p.screenshot({ path: path.join(SHOTS, 'markers_below.png') });
mv = c;
check('view from below: model pixels still >= 95% visible with markers on', mv.ratio >= 0.95, (mv.ratio * 100).toFixed(2) + '% of ' + mv.model);

// marker structure
const struct = await p.evaluate(() => window.BRF_MARKERS.map(m => ({ type: m.type, passes: m.root.children.filter(c => c.isMesh).map(c => c.userData.markerPass + ':depthTest=' + c.material.depthTest + ':op=' + c.material.opacity), label: !!m.label, geoms: m.root.children.filter(c => c.isMesh).map(c => c.geometry.type) })));
check('anti-stud marker has socket ring + arrow, solid and ghost passes, label', struct.length === 1 && struct[0].type === 'anti' && struct[0].passes.filter(s => s.startsWith('solid:depthTest=true')).length === 2 && struct[0].passes.filter(s => s.startsWith('ghost:depthTest=false')).length === 2 && struct[0].label && struct[0].geoms.includes('LatheGeometry') && struct[0].geoms.includes('ConeGeometry'), JSON.stringify(struct));

// labels toggle
await p.uncheck('#showMarkerLabels'); await p.waitForTimeout(150);
const labOff = await p.evaluate(() => window.BRF_MARKERS.every(m => !m.label.visible));
await p.check('#showMarkerLabels'); await p.waitForTimeout(150);
const labOn = await p.evaluate(() => window.BRF_MARKERS.every(m => m.label.visible));
check('labels checkbox toggles marker labels', labOff && labOn);
await setMarkers(false); await p.waitForTimeout(100);
const hiddenAll = await p.evaluate(() => window.BRF_MARKERS.length === 0);
check('markers checkbox hides all connection markers', hiddenAll);
await setMarkers(true);

// studs with topStud preset, default view from above
await p.selectOption('#connPreset', 'topStud'); await p.waitForTimeout(400); await p.evaluate(() => window.BRF.idle());
await p.click('#fit'); await p.waitForTimeout(300);
c = await stats();
const studs = await p.evaluate(() => window.BRF_MARKERS.map(m => m.type));
check('topStud preset: stud marker visible from the default view', studs.includes('stud') && c.red > 60, studs.join(',') + ', ' + c.red + ' red marker pixels');
await p.screenshot({ path: path.join(SHOTS, 'markers_topstud.png') });

// both preset
await p.selectOption('#connPreset', 'both'); await p.waitForTimeout(400); await p.evaluate(() => window.BRF.idle());
await p.click('#fit'); await p.waitForTimeout(300);
await p.screenshot({ path: path.join(SHOTS, 'markers_both_above.png') });
const both = await p.evaluate(() => window.BRF_MARKERS.map(m => m.type).sort().join(','));
check('both preset shows stud and anti-stud markers', both === 'anti,stud', both);

// large model: minimum screen size keeps markers visible
await p.selectOption('#connPreset', 'bottomAnti'); await p.waitForTimeout(300);
await p.evaluate(() => { const cam = window.BRF.ctx.camera; const t = window.BRF.ctx.controls.target; cam.position.sub(t).multiplyScalar(12).add(t); window.BRF.ctx.controls.update(); window.BRF.ctx.render(); });
await p.waitForTimeout(200);
const sc = await p.evaluate(() => window.BRF_MARKERS.map(m => m.root.scale.x));
c = await stats();
check('zoomed far out: markers scale up to a minimum screen size and stay visible', sc.every(s => s > 1) && c.blue > 30, 'scale ' + sc.map(s => s.toFixed(2)).join(',') + ', ' + c.blue + ' blue pixels');

check('no page errors', errs.length === 0, errs.join(' | '));
await b.close();
fs.writeFileSync(path.join(ROOT, 'tests/RESULTS_markers.txt'), out.join('\n') + '\n\n' + (failed ? failed + ' FAILED' : 'ALL PASSED') + '\n');
console.log(out.join('\n')); console.log(failed ? failed + ' FAILED' : 'ALL PASSED');
process.exit(failed ? 1 : 0);
