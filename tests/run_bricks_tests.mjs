// BrickFit - tests for "Add reference bricks" (synthetic mesh + LDraw parts from a small library subset).
import { chromium } from 'playwright';
import fs from 'fs'; import path from 'path'; import { execSync } from 'child_process';
import { unzipSync } from 'fflate';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const LIB = path.join(ROOT, 'tests/.cache/ldraw_lib');
const SHOTS = path.join(ROOT, 'tests/screens'); fs.mkdirSync(SHOTS, { recursive: true });
const OUT = path.join(ROOT, 'tests/out_bricks'); fs.mkdirSync(OUT, { recursive: true });
const PY = process.env.PYTHON || 'python3';
const results = []; let failed = 0;
const check = (name, ok, detail = '') => { results.push((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  -- ' + detail : '')); if (!ok) failed++; console.log(results.at(-1)); };

const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true, offline: true });
const requests = [];
ctx.on('request', r => requests.push(r.url()));
await ctx.route('**/*', route => route.request().url().startsWith('file:') ? route.continue() : route.abort());
const page = await ctx.newPage();
const errors = []; page.on('pageerror', e => errors.push(String(e)));
await page.goto('file://' + path.join(ROOT, 'brickfit.html'));
await page.waitForFunction(() => window.BRF && window.BRF.bricks);
const idle = () => page.evaluate(() => window.BRF.idle());
const shot = (n, sel) => sel ? page.locator(sel).screenshot({ path: path.join(SHOTS, n + '.png') }) : page.screenshot({ path: path.join(SHOTS, n + '.png') });

// ---------- library indexing (webkitdirectory fallback path) ----------
let t0 = Date.now();
await page.setInputFiles('#libDirInput', LIB);
await page.waitForFunction(() => window.BRF.bricks.lib.index.length > 0, null, { timeout: 60000 });
const idx = await page.evaluate(() => window.BRF.bricks.lib.index.map(e => [e.file, e.desc, e.tag]));
const topCount = ['parts', 'UnOfficial/parts', 'LEGO'].reduce((a, d) => a + (fs.existsSync(path.join(LIB, d)) ? fs.readdirSync(path.join(LIB, d)).filter(f => f.endsWith('.dat')).length : 0), 0);
check('index: top-level parts of parts/, UnOfficial/parts/ and LEGO/ indexed', idx.length === topCount, idx.length + ' indexed vs ' + topCount + ' files, ' + (Date.now() - t0) + ' ms');
const d3062 = idx.find(e => e[0] === '3062b.dat');
check('index: description read from the first line', d3062 && d3062[1] === 'Brick  1 x  1 Round with Hollow Stud', d3062 && d3062[1]);
check('index: unofficial and LEGO folders tagged', idx.some(e => e[2] === 'unofficial') && idx.some(e => e[2] === 'lego'), JSON.stringify(idx.filter(e => e[2] !== 'official')));
const ncol = await page.evaluate(() => window.BRF.bricks.lib.colors.size);
check('LDConfig.ldr colours loaded', ncol > 200, ncol + ' colours');

// search + chips
await page.fill('#partSearch', 'dish');
await page.waitForTimeout(200);
let res = await page.evaluate(() => window.BRF.bricks.results.map(e => e.file));
check('search "dish" finds dishes', res.includes('3960.dat') && res.includes('4740.dat'), res.join(','));
await page.fill('#partSearch', '');
const chipCounts = {};
for (const c of ['round', 'dish', 'cone', 'cylinder', 'quarter', 'curvedslope', 'wedge', 'bracket']) {
  await page.click('.chip[data-cat="' + c + '"]'); await page.waitForTimeout(100);
  chipCounts[c] = await page.evaluate(() => window.BRF.bricks.results.map(e => e.file + ' ' + e.desc));
  await page.click('.chip[data-cat="' + c + '"]'); await page.waitForTimeout(50);
}
check('chip "dishes"', chipCounts.dish.some(s => s.startsWith('3960.dat')) && chipCounts.dish.every(s => /dish/i.test(s)), chipCounts.dish.length + ' parts');
check('chip "round plates/bricks/tiles"', chipCounts.round.some(s => s.startsWith('3062b.dat')) && chipCounts.round.some(s => s.startsWith('98138.dat')), chipCounts.round.length + ' parts');
check('chip "curved slopes"', chipCounts.curvedslope.some(s => s.startsWith('50950.dat')), chipCounts.curvedslope.length + ' parts');
check('chip "quarter-circle / macaroni"', chipCounts.quarter.length > 0 && chipCounts.quarter.some(s => s.startsWith('3063b.dat')), chipCounts.quarter.join(' | '));
console.log('chip counts:', Object.entries(chipCounts).map(([k, v]) => k + '=' + v.length).join(' '));

// ---------- parsing ----------
const geom = await page.evaluate(async () => {
  const B = window.BRF.bricks, out = {};
  for (const f of ['3062b.dat', '4740.dat', '3960.dat', '50950.dat', '4032.dat', '98138.dat', '4589.dat', '6141.dat', '85984.dat', '32062.dat']) {
    const g = await B.getGeom(f); const t = g.tris; const mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9];
    for (let i = 0; i < t.length; i += 3) for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], t[i+a]); mx[a] = Math.max(mx[a], t[i+a]); }
    out[f] = { tris: t.length / 9, missing: g.missing, mn, mx };
  }
  return out;
});
check('parser: all subfiles resolved for 10 parts', Object.values(geom).every(g => g.missing.length === 0), Object.entries(geom).map(([k, g]) => k + ':' + g.tris + (g.missing.length ? ' missing ' + g.missing : '')).join(', '));
// flattened output for LeoCAD comparison
const partsCmp = ['3062b.dat', '4740.dat', '3960.dat', '50950.dat', '4032.dat', '98138.dat'];
for (const f of partsCmp) {
  const r = await page.evaluate(async (f) => { const g = await window.BRF.bricks.getGeom(f); return Array.from(g.tris); }, f);
  let s = '0 flattened ' + f + '\n0 BFC NOCERTIFY\n';
  for (let i = 0; i < r.length; i += 9) s += '3 16 ' + r.slice(i, i+9).map(v => +v.toFixed(4)).join(' ') + '\n';
  fs.writeFileSync(path.join(OUT, 'flat_' + f), s);
}
const ev = execSync(PY + ' tests/flat_eval.py ' + partsCmp.join(' ')).toString();
const minIou = +(/MIN_IOU ([0-9.]+)/.exec(ev) || [0, 0])[1];
check('parser: flattened parts match LeoCAD renders (silhouette IoU >= 0.97)', minIou >= 0.97, ev.trim().split('\n').join('; '));
// hi-res vs low-res primitives
const lo = await page.evaluate(async () => (await window.BRF.bricks.getGeom('3960.dat')).tris.length / 9);
await page.check('#hires'); await page.waitForTimeout(300);
const hi = await page.evaluate(async () => (await window.BRF.bricks.getGeom('3960.dat')).tris.length / 9);
await page.uncheck('#hires'); await page.waitForTimeout(300);
check('primitive resolution toggle: hi-res (p/48) has more triangles than low-res (p/8)', hi > lo, lo + ' -> ' + hi);

// ---------- synthetic reference mesh ----------
await page.setInputFiles('#fileInput', path.join(ROOT, 'tests/samples/synthetic_tube_zup.stl')); await page.waitForTimeout(100); await idle();
await page.selectOption('#upAxis', 'z'); await page.selectOption('#scaleMode', 'percent'); await page.fill('#percent', '100'); await page.dispatchEvent('#percent', 'change'); await idle();
// 40 % of mm -> LDU: 1 source mm = 1 LDU (26 mm radius -> 26 LDU)... use 100 % of 'mm' = 2.5 LDU/mm
const tube = await page.evaluate(() => window.BRF.S.ldAll);
// 26 mm radius -> 65 LDU; height 60 mm -> 150 LDU
check('synthetic tube loaded at 100 % (radius 65 LDU, height 150 LDU)', Math.abs(tube.max[0] - 65) < 0.1 && Math.abs(tube.max[1] - tube.min[1] - 150) < 0.1, JSON.stringify(tube));

// ---------- placement ----------
const clickAdd = async (file) => {
  await page.fill('#partSearch', file.replace('.dat', '')); await page.waitForTimeout(200);
  await page.click('.part[title="add ' + file + '"]'); await page.waitForTimeout(200);
};
await page.evaluate(() => { window.BRF.bricks.bricks.length = 0; });
await clickAdd('3062b.dat');
let st = await page.evaluate(() => ({ n: window.BRF.bricks.bricks.length, b: window.BRF.bricks.bricks[0], sel: window.BRF.bricks.sel }));
check('clicking a search result adds the part at the origin and selects it', st.n === 1 && st.b.pos.every(v => v === 0) && st.sel === 0, JSON.stringify(st.b && st.b.pos));

// numeric panel
const setNum = async (vals) => { for (const [id, v] of Object.entries(vals)) { await page.fill('#' + id, String(v)); await page.dispatchEvent('#' + id, 'change'); } };
await setNum({ px: 13, py: -8, pz: -27, ry: 45 });
st = await page.evaluate(() => { const b = window.BRF.bricks.bricks[0]; return { pos: b.pos, rot: b.rot.map(v => +v.toFixed(4)), m: b.obj.matrix.elements.map(v => +v.toFixed(4)) }; });
check('numeric panel sets position and rotation (Y 45 deg)', st.pos.join() === '13,-8,-27' && Math.abs(st.rot[0] - 0.7071) < 1e-3 && Math.abs(st.rot[2] - 0.7071) < 1e-3, JSON.stringify(st));
// world matrix check: world = C * LDraw
const wOK = Math.abs(st.m[12] - 13) < 1e-6 && Math.abs(st.m[13] - 8) < 1e-6 && Math.abs(st.m[14] - 27) < 1e-6;
check('scene transform matches LDraw frame (world = (x, -y, -z))', wOK, 'world pos ' + [st.m[12], st.m[13], st.m[14]]);
await setNum({ px: 0, py: 0, pz: 0, ry: 0 });

// ---------- gizmo drag + snapping ----------
async function axisPixels(axis) {
  return page.evaluate((axis) => {
    const B = window.BRF.bricks, tc = B.tc; const c = document.getElementById('c'); const r = c.getBoundingClientRect();
    const out = [];
    for (let y = 0; y < r.height; y += 2) for (let x = 0; x < r.width; x += 2) {
      tc.pointerHover({ x: (x / r.width) * 2 - 1, y: -(y / r.height) * 2 + 1, button: 0 });
      if (tc.axis === axis) out.push([x + r.left, y + r.top]);
    }
    tc.axis = null; return out;
  }, axis);
}
async function dragAxis(axis, len) {
  const px = await axisPixels(axis);
  if (!px.length) return null;
  // direction of the axis on screen: PCA of the handle pixels
  const mx = px.reduce((a, p) => a + p[0], 0) / px.length, my = px.reduce((a, p) => a + p[1], 0) / px.length;
  let sxx = 0, syy = 0, sxy = 0; for (const [x, y] of px) { sxx += (x - mx) ** 2; syy += (y - my) ** 2; sxy += (x - mx) * (y - my); }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy); const ux = Math.cos(th), uy = Math.sin(th);
  // start near the far end of the handle
  const sorted = px.slice().sort((a, b) => (a[0] - mx) * ux + (a[1] - my) * uy - ((b[0] - mx) * ux + (b[1] - my) * uy));
  const [sx, sy] = sorted[Math.floor(sorted.length * 0.85)];
  await page.mouse.move(sx, sy); await page.mouse.down();
  for (let k = 1; k <= 10; k++) await page.mouse.move(sx + ux * len * k / 10, sy + uy * len * k / 10);
  const during = await page.evaluate(() => window.BRF.bricks.bricks[window.BRF.bricks.sel].pos.slice());
  await page.mouse.up();
  let after = await page.evaluate(() => window.BRF.bricks.bricks[window.BRF.bricks.sel].pos.slice());
  if (after.every(v => v === 0)) { // try the other direction
    await page.mouse.move(sx, sy); await page.mouse.down();
    for (let k = 1; k <= 10; k++) await page.mouse.move(sx - ux * len * k / 10, sy - uy * len * k / 10);
    await page.mouse.up();
    after = await page.evaluate(() => window.BRF.bricks.bricks[window.BRF.bricks.sel].pos.slice());
  }
  return { during, after };
}
async function drag(axis, dx, dy) {
  const px = await axisPixels(axis);
  if (!px.length) return null;
  // pick a pixel far from the centre of the handle cloud's start? use median
  const [sx, sy] = px[Math.floor(px.length / 2)];
  await page.mouse.move(sx, sy); await page.mouse.down();
  await page.mouse.move(sx + dx / 2, sy + dy / 2, { steps: 6 }); await page.mouse.move(sx + dx, sy + dy, { steps: 6 });
  const during = await page.evaluate(() => window.BRF.bricks.bricks[window.BRF.bricks.sel].pos.slice());
  await page.mouse.up();
  return { during, after: await page.evaluate(() => window.BRF.bricks.bricks[window.BRF.bricks.sel].pos.slice()) };
}
const setSnap = (xz, y, r) => page.evaluate(([a, b, c]) => window.BRF.bricks.setSnap(a, b, c), [xz, y, r]);
const setPos = (p) => page.evaluate((p) => { const B = window.BRF.bricks; const b = B.bricks[B.sel]; b.pos = p; b.rot = [1, 0, 0, 0, 1, 0, 0, 0, 1]; B.select(B.sel); }, p);
const curPos = () => page.evaluate(() => window.BRF.bricks.bricks[window.BRF.bricks.sel].pos.slice());
await setSnap(10, 8, 90);
let d = await drag('X', 47, 0);
check('gizmo drag along X moves the brick and snaps to 10 LDU', d && d.after[0] !== 0 && d.after[0] % 10 === 0 && d.after[1] === 0 && d.after[2] === 0, JSON.stringify(d));
await setPos([0, 0, 0]); await setSnap(20, 8, 90);
console.log('before Z', await page.evaluate(() => [window.BRF.bricks.sel, window.BRF.bricks.bricks.map(b=>b.pos)]));
d = await dragAxis('Z', 90);
check('gizmo drag along Z snaps to 20 LDU', d && d.after[2] !== 0 && d.after[2] % 20 === 0 && d.after[0] === 0, JSON.stringify(d));
await setPos([0, 0, 0]); await setSnap(10, 8, 90);
d = await drag('Y', 0, -50);
check('gizmo drag along Y snaps to 8 LDU (plate)', d && d.after[1] !== 0 && d.after[1] % 8 === 0 && d.after[0] === 0 && d.after[2] === 0, JSON.stringify(d));
await setPos([0, 0, 0]); await setSnap(0, 2, 90);
d = await drag('Y', 0, -37);
check('gizmo drag along Y snaps to 2 LDU', d && d.after[1] !== 0 && d.after[1] % 2 === 0, JSON.stringify(d));
await setPos([0, 0, 0]); await setSnap(0, 0, 0);
d = await drag('X', 33, 0);
check('snap off: free movement (not on a 10-LDU step)', d && d.after[0] !== 0 && Math.abs(d.after[0] % 10) > 0.01, JSON.stringify(d));
await setPos([0, 0, 0]); await setSnap(10, 8, 90);

// rotation gizmo
await page.click('#gizmoRotate');
async function rotateDrag(axisLetter, dx, dy) {
  const px = await axisPixels(axisLetter);
  if (!px.length) return null;
  const [sx, sy] = px[Math.floor(px.length * 0.1)];
  await page.mouse.move(sx, sy); await page.mouse.down();
  for (let k = 1; k <= 10; k++) await page.mouse.move(sx + dx * k / 10, sy + dy * k / 10);
  await page.mouse.up();
  return page.evaluate(() => { const b = window.BRF.bricks.bricks[window.BRF.bricks.sel]; return { rot: b.rot.map(v => +v.toFixed(4)), pos: b.pos }; });
}
const isMultiple = (rot, step) => rot.every(v => Math.abs(v) < 1e-3 || Math.abs(Math.abs(v) - 1) < 1e-3 || (step === 45 && Math.abs(Math.abs(v) - Math.SQRT1_2) < 1e-3));
const isIdentity = (rot) => rot.every((v, i) => Math.abs(v - (i % 4 === 0 ? 1 : 0)) < 1e-6);
let rr = await rotateDrag('Y', 80, 30);
check('rotation gizmo (Y ring) rotates in 90 deg steps', rr && !isIdentity(rr.rot) && isMultiple(rr.rot, 90), JSON.stringify(rr));
await setNum({ rx: 0, ry: 0, rz: 0 });
await page.selectOption('#snapRot', '45'); await page.evaluate(() => window.BRF.bricks.setSnap(10, 8, 45));
rr = await rotateDrag('X', 60, 60);
check('rotation gizmo (X ring, SNOT axis) rotates in 45 deg steps', rr && !isIdentity(rr.rot) && isMultiple(rr.rot, 45), JSON.stringify(rr));
await setNum({ rx: 0, ry: 0, rz: 0 });
await page.evaluate(() => window.BRF.bricks.setSnap(10, 8, 90)); await page.selectOption('#snapRot', '90');
await page.click('#gizmoMove');

// turn buttons, duplicate, delete
await page.selectOption('#gizmoSpace', 'world');
await page.click('[data-turn="z+"]');
let rot = await page.evaluate(() => window.BRF.bricks.bricks[0].rot.map(v => +v.toFixed(3)));
check('turn +Z by 90 deg', JSON.stringify(rot) === JSON.stringify([0, -1, 0, 1, 0, 0, 0, 0, 1]), JSON.stringify(rot));
await page.click('[data-turn="z-"]');
await page.click('#dupBrick'); await page.waitForTimeout(200);
st = await page.evaluate(() => window.BRF.bricks.bricks.map(b => b.pos));
check('duplicate adds a copy offset by one snap step', st.length === 2 && st[1][0] === 10, JSON.stringify(st));
await page.click('#delBrick');
st = await page.evaluate(() => window.BRF.bricks.bricks.length);
check('delete removes the selected brick', st === 1, String(st));

// colour
await page.selectOption('#brickColor', '4'); await page.waitForTimeout(100);
st = await page.evaluate(() => window.BRF.bricks.bricks[0].color);
check('colour picker changes the selected brick colour', st === 4, String(st));
await page.selectOption('#brickColor', '71');

// ---------- gap / overlap on the synthetic tube ----------
// studs of 3062b reach y=-4; put the brick so its wall is outside/inside the tube wall.
await page.evaluate(() => window.BRF.bricks.select(0));
// brick at origin: 1x1 round brick radius 10 LDU; tube inner radius 55, outer 65 (LDU)
const gapAt = async (pos) => page.evaluate((pos) => { const B = window.BRF.bricks; const b = B.bricks[B.sel]; b.pos = pos; B.select(B.sel); return B.gap; }, pos);
console.log('scale state', await page.evaluate(() => [window.BRF.S.ldAll, window.BRF.S.f, document.getElementById('scaleMode').value, document.getElementById('percent').value, window.BRF.bricks.refGrid && window.BRF.bricks.refGrid.max, window.BRF.bricks.refKey]));
let g1 = await gapAt([0, -40, 0]);
check('gap readout: 1x1 round brick on the axis inside the tube -> gap to inner wall 45 LDU', g1 && Math.abs(g1.signed - 45) < 1.0, JSON.stringify(g1));
console.log('gap state', await page.evaluate(() => [window.BRF.bricks.sel, window.BRF.bricks.bricks.map(b => [b.file, b.pos]), !!window.BRF.bricks.refGrid, window.BRF.S.parts.length]));
let g2 = await gapAt([45, -20, 0]);
check('gap readout: brick touching the inner wall -> ~0', g2 && Math.abs(g2.signed) < 1.0, JSON.stringify(g2));
let g3 = await gapAt([50, -20, 0]);
check('gap readout: brick overlapping the wall -> negative signed distance ~-5', g3 && g3.signed < -3.5 && g3.signed > -6.5, JSON.stringify(g3));
let g4 = await gapAt([80, -20, 0]);
check('gap readout: brick outside the tube -> gap ~5 LDU', g4 && Math.abs(g4.signed - 5) < 0.8, JSON.stringify(g4));
let g5 = await gapAt([60, -180, 0]);
check('gap readout: brick above the tube top rim (x=60) -> gap ~6 LDU', g5 && Math.abs(g5.signed - 6) < 0.6, JSON.stringify(g5));
await page.evaluate(() => window.BRF.fit());
await shot('bricks_gap_view');

// ---------- export ----------
// layout: bricks with known transforms
await page.evaluate(() => { window.BRF.bricks.bricks.length = 0; window.BRF.bricks.rebuildAll(); });
const layout = [
  ['3062b.dat', 71, [0, 0, 0], [1, 0, 0, 0, 1, 0, 0, 0, 1]],
  ['3960.dat', 4, [40, -24, 0], [0.7071, 0, 0.7071, 0, 1, 0, -0.7071, 0, 0.7071]],
  ['50950.dat', 1, [-30, -8, 20], [1, 0, 0, 0, 0, -1, 0, 1, 0]],
  ['4032.dat', 2, [0, -150, 0], [1, 0, 0, 0, 1, 0, 0, 0, 1]],
  ['4740.dat', 15, [60, 0, -40], [-1, 0, 0, 0, 1, 0, 0, 0, -1]],
];
await page.evaluate(async (layout) => { const B = window.BRF.bricks; for (const [f, c, p, r] of layout) await B.addBrick(f, { color: c, pos: p, rot: r, select: false }); }, layout);
async function downloadClick(sel) {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click(sel)]);
  const p = path.join(OUT, dl.suggestedFilename()); await dl.saveAs(p); return p;
}
const ldrPath = await downloadClick('#exportLdr');
const ldrTxt = fs.readFileSync(ldrPath, 'utf8');
fs.writeFileSync(path.join(OUT, 'reference_bricks.ldr'), ldrTxt);
const lines1 = ldrTxt.split(/\r?\n/).filter(l => l.startsWith('1 '));
const expLines = layout.map(([f, c, p, r]) => '1 ' + c + ' ' + p.join(' ') + ' ' + r.join(' ') + ' ' + f);
check('.ldr export: one type-1 line per brick with file name, colour, position, rotation', JSON.stringify(lines1) === JSON.stringify(expLines), lines1.join(' | '));
const ldrRefPath = await downloadClick('#exportLdrRef');
const ldrRef = fs.readFileSync(ldrRefPath, 'utf8');
const partName = await page.evaluate(() => window.BRF.S.parts[0].name);
check('.ldr export with custom part: references <part>.dat at origin and embeds it', ldrRef.includes('1 16 0 0 0 1 0 0 0 1 0 0 0 1 ' + partName + '.dat') && ldrRef.includes('0 FILE ' + partName + '.dat'), ldrRef.split(/\r?\n/).slice(0, 9).join(' | '));
// zip contains brick files, .dat unchanged by bricks
const [dlz] = await Promise.all([page.waitForEvent('download'), page.click('#exportBtn')]);
const zp = path.join(OUT, dlz.suggestedFilename()); await dlz.saveAs(zp);
const zfRaw = unzipSync(fs.readFileSync(zp)); const zf = {}; for (const [k, v] of Object.entries(zfRaw)) zf[k.split('/').slice(1).join('/')] = v;
const datTxt = Buffer.from(zf['parts/' + partName + '.dat']).toString();
check('ZIP export adds reference_bricks.ldr and keeps reference bricks out of the custom part .dat', !!zf['reference_bricks.ldr'] && !!zf['reference_bricks_with_part.ldr'] && !/3062b|3960|50950/.test(datTxt), Object.keys(zf).join(', '));

// ---------- LeoCAD: open exported .ldr ----------
function renderLeo(src, png, lib) { try { execSync('QT_QPA_PLATFORM=offscreen leocad -l ' + (lib || LIB) + ' -i ' + png + ' -w 800 -h 800 --camera-angles 30 35 --shading full ' + src, { stdio: 'pipe' }); } catch (e) {} }
renderLeo(path.join(OUT, 'reference_bricks.ldr'), path.join(SHOTS, 'leocad_bricks_export.png'));
const cov = (p) => fs.existsSync(p) ? +execSync(PY + ' ' + path.join(ROOT, 'tests/coverage.py') + ' ' + p).toString() : 0;
check('LeoCAD opens exported reference_bricks.ldr', cov(path.join(SHOTS, 'leocad_bricks_export.png')) > 0.03, 'non-background ' + (cov(path.join(SHOTS, 'leocad_bricks_export.png')) * 100).toFixed(1) + '%');
renderLeo(ldrRefPath, path.join(SHOTS, 'leocad_bricks_with_part.png'));
check('LeoCAD opens exported .ldr with embedded custom part', cov(path.join(SHOTS, 'leocad_bricks_with_part.png')) > 0.05, 'non-background ' + (cov(path.join(SHOTS, 'leocad_bricks_with_part.png')) * 100).toFixed(1) + '%');
// round trip: LeoCAD re-save? Instead compare LeoCAD render of export vs LeoCAD render of the same lines written independently
fs.writeFileSync(path.join(OUT, 'independent.ldr'), '0 independent\n' + expLines.join('\n') + '\n');
renderLeo(path.join(OUT, 'independent.ldr'), path.join(OUT, 'indep.png'));
const same = fs.existsSync(path.join(OUT, 'indep.png')) && fs.readFileSync(path.join(OUT, 'indep.png')).equals(fs.readFileSync(path.join(SHOTS, 'leocad_bricks_export.png')));
check('.ldr round trip: LeoCAD render of export identical to independently written model', same);

// ---------- import ----------
await page.evaluate(() => { window.BRF.bricks.bricks.length = 0; window.BRF.bricks.rebuildAll(); });
const mpd = '0 FILE main.ldr\n1 16 0 0 0 1 0 0 0 1 0 0 0 1 sub.ldr\n1 4 10 0 0 1 0 0 0 1 0 0 0 1 3024.dat\n0 NOFILE\n0 FILE sub.ldr\n1 2 0 -24 0 0 0 1 0 1 0 -1 0 0 3960.dat\n0 NOFILE\n';
fs.writeFileSync(path.join(OUT, 'import_test.mpd'), mpd);
await page.setInputFiles('#importLdr', path.join(OUT, 'reference_bricks.ldr')); await page.waitForTimeout(500);
let imp = await page.evaluate(() => window.BRF.bricks.bricks.map(b => [b.file, b.color, b.pos.map(v => +v.toFixed(3)), b.rot.map(v => +(+v).toFixed(4))]));
const norm = (l) => l.map(([f, c, p, r]) => [f, c, p.join(), r.map(v => +(+v).toFixed(3)).join()]);
check('.ldr import restores exported bricks (file, colour, position, rotation)', JSON.stringify(norm(imp)) === JSON.stringify(norm(layout)), JSON.stringify(imp));
await page.setInputFiles('#importLdr', path.join(OUT, 'import_test.mpd')); await page.waitForTimeout(500);
imp = await page.evaluate(() => window.BRF.bricks.bricks.slice(5).map(b => [b.file, b.color, b.pos.map(v => +v.toFixed(3)), b.rot.map(v => +(+v).toFixed(3))]));
check('.mpd import expands submodels and inherits colour 16', imp.length === 2 && imp.some(b => b[0] === '3960.dat' && b[1] === 2 && b[2].join() === '0,-24,0' && b[3].join() === '0,0,1,0,1,0,-1,0,0') && imp.some(b => b[0] === '3024.dat' && b[1] === 4), JSON.stringify(imp) + ' | ' + await page.textContent('#importInfo'));

// ---------- session persistence ----------
await page.reload(); await page.waitForFunction(() => window.BRF && window.BRF.bricks);
await page.waitForTimeout(300);
const persisted = await page.evaluate(() => window.BRF.bricks.bricks.length);
check('brick scene persists across reload in the same session', persisted === 7, persisted + ' bricks');
await page.setInputFiles('#libDirInput', LIB);
await page.waitForFunction(() => window.BRF.bricks.lib.index.length > 0, null, { timeout: 60000 });
await page.waitForTimeout(500);
const shown = await page.evaluate(() => window.BRF.bricks.bricks.filter(b => b.obj).length);
check('restored bricks are rebuilt once the library is picked again', shown === 7, shown + ' drawn');

// ---------- File System Access path (showDirectoryPicker stubbed to the test library served... use OPFS) ----------
const fsa = await page.evaluate(async () => {
  try {
    const root = await navigator.storage.getDirectory();
    // copy nothing: just verify HandleSource works on a directory handle by using OPFS is not possible without files; report availability
    return { opfs: !!root, picker: typeof window.showDirectoryPicker };
  } catch (e) { return { err: String(e) }; }
});
console.log('FSA availability:', JSON.stringify(fsa));

// ---------- panel screenshot ----------
await page.evaluate(async () => { const B = window.BRF.bricks; B.select(1); });
await page.evaluate(() => window.BRF.fit());
await page.locator('#stepBricks').scrollIntoViewIfNeeded();
await shot('bricks_panel');
await shot('bricks_panel_only', '#stepBricks');

check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
const nonFile = requests.filter(u => !u.startsWith('file:') && !u.startsWith('data:') && !u.startsWith('blob:'));
check('no network requests (offline)', nonFile.length === 0, requests.length + ' requests, non-file ' + nonFile.length);
await browser.close();
fs.writeFileSync(path.join(ROOT, 'tests', 'RESULTS_bricks.txt'), results.join('\n') + '\n\n' + (failed ? failed + ' FAILED' : 'ALL PASSED') + '\n');
console.log(failed ? failed + ' FAILED' : 'ALL PASSED');
process.exit(failed ? 1 : 0);
