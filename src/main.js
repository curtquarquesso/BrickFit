// BrickFit - UI
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { ThreeMFLoader } from 'three/examples/jsm/loaders/3MFLoader.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';
import { zipSync, strToU8 } from 'fflate';
import * as C from './core.js';
import { packageExport } from './installpkg.js';
import { initBricks } from './bricks.js';
import { strToU8 as _s8 } from 'fflate';

const $ = (id) => document.getElementById(id);
const S = {
  items: [],               // {file, object, pos: Float32Array (source units/frame), bbMin, bbMax}
  rot: [1,0,0, 0,1,0, 0,0,1],
  pickedOrigin: null,      // work-frame point
  pickPts: [],             // for measure (world points)
  pickMode: null,          // 'origin' | 'measure' | 'custom'
  joints: [], customs: [],
  reduceCache: new Map(),
  parts: [], f: NaN, k: NaN, origin: [0,0,0],
};
window.BRF = { S, C };

// ---------------- loading ----------------
function geomToPositions(g, matrix) {
  if (g.index) g = g.toNonIndexed();
  const a = g.getAttribute('position'); if (!a) return null;
  const n = a.count, out = new Float32Array(n * 3), v = new THREE.Vector3();
  for (let i = 0; i < n; i++) { v.fromBufferAttribute(a, i); if (matrix) v.applyMatrix4(matrix); out[3*i] = v.x; out[3*i+1] = v.y; out[3*i+2] = v.z; }
  return out;
}
function meshesFrom(root) {
  const res = []; root.updateMatrixWorld(true);
  root.traverse((o) => { if (o.isMesh && o.geometry && o.geometry.getAttribute('position')) {
    const p = geomToPositions(o.geometry, o.matrixWorld);
    if (p && p.length >= 9 && (o.geometry.index || p.length % 9 === 0)) res.push({ object: o.name || ('mesh' + res.length), pos: p });
  } });
  return res;
}
async function parseFile(file) {
  const ext = file.name.toLowerCase().split('.').pop();
  const buf = await file.arrayBuffer();
  if (ext === 'stl') return [{ object: '', pos: geomToPositions(new STLLoader().parse(buf)) }];
  if (ext === 'obj') return meshesFrom(new OBJLoader().parse(new TextDecoder().decode(buf)));
  if (ext === 'ply') { const g = new PLYLoader().parse(buf); if (!g.index && g.getAttribute('position').count % 3) throw new Error('PLY has no faces (point cloud?)'); return [{ object: '', pos: geomToPositions(g) }]; }
  if (ext === '3mf') return meshesFrom(new ThreeMFLoader().parse(buf));
  if (ext === 'glb' || ext === 'gltf') {
    const gl = await new Promise((res, rej) => new GLTFLoader().parse(buf, '', res, rej));
    return meshesFrom(gl.scene);
  }
  throw new Error('unsupported file type .' + ext);
}
function bboxOf(p) {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) for (let a = 0; a < 3; a++) { const v = p[i+a]; if (v < mn[a]) mn[a] = v; if (v > mx[a]) mx[a] = v; }
  return [mn, mx];
}
async function loadFiles(files) {
  S.loading = (S.loading || 0) + 1;
  try { await loadFilesInner(files); } finally { S.loading--; }
}
async function loadFilesInner(files) {
  status('Loading ' + files.length + ' file(s)...');
  let firstGl = S.items.length === 0;
  for (const f of files) {
    try {
      const ms = await parseFile(f);
      if (!ms.length) throw new Error('no triangle meshes found');
      for (const m of ms) { const [mn, mx] = bboxOf(m.pos); S.items.push({ file: f.name, object: m.object, pos: m.pos, bbMin: mn, bbMax: mx }); }
      if (firstGl && /\.(glb|gltf)$/i.test(f.name)) { $('units').value = 'm'; toast('glTF files are in metres; units set to m.'); }
      firstGl = false;
    } catch (e) { toast('Could not load ' + f.name + ': ' + e.message, true); }
  }
  S.joints = []; S.pickedOrigin = null; S._jointsTouched = false; setInfo('exportInfo', '');
  needFit = true;
  await update();
}
window.BRF.loadFiles = loadFiles;

// ---------------- transforms ----------------
const mul3 = (A, B) => { const R = new Array(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) R[3*i+j] = A[3*i]*B[j] + A[3*i+1]*B[3+j] + A[3*i+2]*B[6+j]; return R; };
const ROT90 = { x: [1,0,0, 0,0,-1, 0,1,0], y: [0,0,1, 0,1,0, -1,0,0], z: [0,-1,0, 1,0,0, 0,0,1] };
const UP = { y: [1,0,0, 0,1,0, 0,0,1], z: [1,0,0, 0,0,1, 0,-1,0] };   // Z-up (x,y,z) -> Y-up (x, z, -y)
function frameMatrix() { return mul3(S.rot, UP[$('upAxis').value]); }
function xf(A, p) { return [A[0]*p[0]+A[1]*p[1]+A[2]*p[2], A[3]*p[0]+A[4]*p[1]+A[5]*p[2], A[6]*p[0]+A[7]*p[1]+A[8]*p[2]]; }
function workBBox(A, items) {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const it of items) for (let c = 0; c < 8; c++) {
    const p = xf(A, [(c & 1 ? it.bbMax : it.bbMin)[0], (c & 2 ? it.bbMax : it.bbMin)[1], (c & 4 ? it.bbMax : it.bbMin)[2]]);
    for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], p[a]); mx[a] = Math.max(mx[a], p[a]); }
  }
  return [mn, mx];
}

// ---------------- parts ----------------
function stem(n) { return n.replace(/\.[^.]+$/, ''); }
function buildParts() {
  const mode = $('partsMode').value, prefix = $('prefix').value.trim() ? C.sanitizeName($('prefix').value) : '';
  const groups = new Map();
  for (const it of S.items) {
    const key = mode === 'merge' ? '__all' : mode === 'perFile' ? it.file : it.file + '::' + it.object;
    let label = mode === 'merge' ? (prefix || stem(S.items[0].file)) : mode === 'perFile' ? stem(it.file) : stem(it.file) + (it.object ? '_' + it.object : '');
    if (!groups.has(key)) groups.set(key, { key, label, items: [] });
    groups.get(key).items.push(it);
  }
  const used = new Set(), parts = [];
  for (const g of groups.values()) {
    let name = C.sanitizeName(g.label);
    if (prefix && mode !== 'merge' && !name.startsWith(prefix)) name = prefix + '_' + name;
    if (mode === 'merge') name = prefix || C.sanitizeName(g.label);
    let n = name, i = 2; while (used.has(n)) n = name + '_' + (i++); used.add(n);
    const tot = g.items.reduce((a, b) => a + b.pos.length, 0), pos = new Float32Array(tot);
    let o = 0; for (const it of g.items) { pos.set(it.pos, o); o += it.pos.length; }
    parts.push({ name: n, key: g.key + '#' + g.items.length + '#' + tot, items: g.items, src: pos, srcTris: tot / 9 });
  }
  return parts;
}
function reduce(part) {
  const on = $('reduceOn').checked, target = Math.max(100, +$('reduceTarget').value || 15000);
  if (!on || part.srcTris <= target) return { pos: part.src, tris: part.srcTris, err: 0, reduced: false };
  const ck = part.key + '|' + target;
  if (S.reduceCache.has(ck)) return S.reduceCache.get(ck);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(part.src, 3));
  const w = mergeVertices(g, 1e-5);
  const vp = new Float32Array(w.getAttribute('position').array), idx = new Uint32Array(w.index.array);
  let [out, err] = MeshoptSimplifier.simplify(idx, vp, 3, target * 3, 1.0, []);
  let sloppy = false;
  if (out.length / 3 > target * 1.15) { const r = MeshoptSimplifier.simplifySloppy(idx, vp, 3, null, target * 3, 1.0); out = r[0]; err = r[1]; sloppy = true; }
  const pos = new Float32Array(out.length * 3);
  for (let i = 0; i < out.length; i++) { const v = out[i]; pos[3*i] = vp[3*v]; pos[3*i+1] = vp[3*v+1]; pos[3*i+2] = vp[3*v+2]; }
  const r = { pos, tris: out.length / 3, err, reduced: true, sloppy };
  S.reduceCache.set(ck, r); return r;
}

// ---------------- scale ----------------
function scaleSettings(wbb) {
  const units = $('units').value, mode = $('scaleMode').value;
  const ax = $('measureAxis').value;
  if (mode === 'measured' && wbb && 'xyz'.includes(ax)) { const a = 'xyz'.indexOf(ax); $('measureSrc').value = +(wbb[1][a] - wbb[0][a]).toFixed(5); }
  return { mode, units, ratioN: $('ratioN').value, sourceM: $('sourceM').value, measureSrc: $('measureSrc').value, measureTarget: $('measureTarget').value, measureTargetUnit: $('measureTargetUnit').value, percent: $('percent').value };
}

// ---------------- main update ----------------
let updating = null, again = false, needFit = false;
async function update() {
  if (updating) { again = true; return updating; }
  updating = (async () => { do { again = false; await doUpdate(); } while (again); })();
  try { await updating; } finally { updating = null; }
}
window.BRF.update = update;
window.BRF.idle = async () => { for (;;) { if (updating) { await updating; continue; } if (S.loading) { await new Promise(r => setTimeout(r, 30)); continue; } break; } };

async function doUpdate() {
  await MeshoptSimplifier.ready;
  $('empty').hidden = S.items.length > 0 || !!(window.BRF.bricks && window.BRF.bricks.bricks.length);
  $('measureSrcUnit').textContent = $('units').value;
  renderFileList();
  if (!S.items.length) { S.parts = []; clearScene(); setInfo('loadInfo', ''); if (window.BRF.ensureGrid) window.BRF.ensureGrid(); if (window.BRF.bricks) window.BRF.bricks.afterSceneBuild(); return; }
  const A = frameMatrix();
  const wbb = workBBox(A, S.items);
  // origin
  const om = $('originMode').value; let o;
  if (om === 'bboxBottom') o = [(wbb[0][0] + wbb[1][0]) / 2, wbb[0][1], (wbb[0][2] + wbb[1][2]) / 2];
  else if (om === 'bboxCenter') o = [0, 1, 2].map(a => (wbb[0][a] + wbb[1][a]) / 2);
  else if (om === 'picked' && S.pickedOrigin) o = S.pickedOrigin.slice();
  else o = [0, 0, 0];
  S.origin = o;
  const ss = scaleSettings(wbb);
  const f = C.scaleFactor(ss), unitMM = C.UNIT_MM[ss.units];
  S.f = f; const k = unitMM * f / C.LDU_MM; S.k = k;
  // parts + reduction
  const parts = buildParts();
  const t0 = performance.now();
  let srcTot = 0, outTot = 0;
  for (const p of parts) {
    const r = reduce(p); p.red = r; srcTot += p.srcTris; outTot += r.tris;
    // LDraw coords
    const n = r.pos.length, ld = new Float32Array(n), wd = new Float32Array(n);
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < n; i += 3) {
      const x = r.pos[i], y = r.pos[i+1], z = r.pos[i+2];
      const wx = (A[0]*x + A[1]*y + A[2]*z - o[0]) * k, wy = (A[3]*x + A[4]*y + A[5]*z - o[1]) * k, wz = (A[6]*x + A[7]*y + A[8]*z - o[2]) * k;
      wd[i] = wx; wd[i+1] = wy; wd[i+2] = wz;
      ld[i] = wx; ld[i+1] = -wy; ld[i+2] = -wz;
      if (ld[i] < mn[0]) mn[0] = ld[i]; if (ld[i] > mx[0]) mx[0] = ld[i];
      if (ld[i+1] < mn[1]) mn[1] = ld[i+1]; if (ld[i+1] > mx[1]) mx[1] = ld[i+1];
      if (ld[i+2] < mn[2]) mn[2] = ld[i+2]; if (ld[i+2] > mx[2]) mx[2] = ld[i+2];
    }
    p.ld = ld; p.world = wd; p.bbox = { min: mn, max: mx };
  }
  S.parts = parts; S.reduceMs = performance.now() - t0;
  // keep joints / customs valid
  const names = new Set(parts.map(p => p.name));
  S.joints = S.joints.filter(j => names.has(j.lower) && names.has(j.upper));
  S.customs = S.customs.filter(c => names.has(c.part));
  if (!S._jointsTouched) S.joints = parts.length < 2 ? [] : S.joints; if (parts.length > 1 && !S._jointsTouched) S.joints = C.autoJoints(parts, $('jointRule').value);
  // info panels
  const bbDims = [0, 1, 2].map(a => wbb[1][a] - wbb[0][a]);
  setInfo('loadInfo', S.items.length + ' mesh(es) in ' + new Set(S.items.map(i => i.file)).size + ' file(s) -> ' + parts.length + ' part(s)\n' +
    'triangles: <b>' + srcTot.toLocaleString() + '</b>\n' +
    'bounding box (file, ' + ss.units + ', after orient): ' + bbDims.map(v => v.toFixed(2)).join(' x '));
  setInfo('orientInfo', 'origin (file units, oriented frame): ' + o.map(v => v.toFixed(3)).join(', ') + (om === 'picked' && !S.pickedOrigin ? '\n<span class="w">no point picked yet; using file origin</span>' : ''));
  const ldAll = { min: [0, 1, 2].map(a => Math.min(...parts.map(p => p.bbox.min[a]))), max: [0, 1, 2].map(a => Math.max(...parts.map(p => p.bbox.max[a]))) };
  S.ldAll = ldAll;
  const ext = [0, 1, 2].map(a => ldAll.max[a] - ldAll.min[a]), sr = C.sizeReport(ext);
  const M = +ss.sourceM || 1;
  let ratioTxt = isFinite(f) ? '1:' + fmtN(C.ratioOf(f, M)) + (M !== 1 ? ' (file is 1:' + fmtN(M) + ')' : '') : '-';
  if (ss.mode !== 'ratio' && +$('realSize').value > 0 && isFinite(f)) {
    const realMM = +$('realSize').value * ({ m: 1000, mm: 1, inch: 25.4 })[$('realUnit').value];
    const outMM = (+ss.measureSrc) * unitMM * f; ratioTxt = '1:' + fmtN(realMM / outMM) + ' vs real';
  } else if (ss.mode !== 'ratio' && M === 1) ratioTxt = '1:' + fmtN(1 / f) + ' of the file (set "File is already 1:" or a real size for a true ratio)';
  S.ratioText = ratioTxt; S.factorPct = f * 100;
  setInfo('scaleInfo', isFinite(f) ? 'factor <b id="factorPct">' + (f * 100).toFixed(2) + ' %</b>   ratio <b id="ratioTxt">' + ratioTxt + '</b>\n' +
    'size: <b>' + sr.studsX.toFixed(2) + ' x ' + sr.studsZ.toFixed(2) + ' studs</b>, height <b>' + sr.bricks.toFixed(2) + ' bricks</b> (' + sr.plates.toFixed(1) + ' plates)\n' +
    'LDU: ' + ext.map(v => v.toFixed(1)).join(' x ') + '   mm: ' + sr.mm.map(v => v.toFixed(1)).join(' x ') : '<span class="w">enter a valid scale</span>');
  const warn = parts.filter(p => p.red.tris > 30000);
  setInfo('reduceInfo', parts.map(p => p.name + ': ' + p.srcTris.toLocaleString() + ' -> <b>' + p.red.tris.toLocaleString() + '</b>' + (p.red.reduced ? ' (error ' + (p.red.err * 100).toFixed(2) + '%' + (p.red.sloppy ? ', sloppy' : '') + ')' : '')).join('\n') +
    '\ntotal: <b id="outTris">' + outTot.toLocaleString() + '</b> triangles' + (warn.length ? '\n<span class="w">over 30k triangles: ' + warn.map(p => p.name).join(', ') + ' - Stud.io may get slow</span>' : ''));
  updateConn();
  renderJoints(); renderCustoms();
  buildScene();
  status(parts.length + ' part(s), ' + outTot.toLocaleString() + ' triangles, factor ' + (f * 100).toFixed(2) + ' %');
}
function fmtN(v) { return !isFinite(v) ? '-' : Math.abs(v - Math.round(v)) < 0.005 ? String(Math.round(v)) : v.toFixed(2); }
function setInfo(id, h) { $(id).innerHTML = h; }
function status(t) { $('status').textContent = t; }
let toastT; function toast(t, bad) { status((bad ? 'Error: ' : '') + t); }

// ---------------- connections ----------------
function connConfig() {
  const p = $('connPreset').value;
  $('gridRow').hidden = p !== 'grid';
  const g = { topStud: p === 'topStud' || p === 'both', bottomAnti: p === 'bottomAnti' || p === 'both', baseGrid: null };
  if (p === 'grid') { let N = Math.round(+$('gridN').value), M = Math.round(+$('gridM').value); if (M === 1 && N > 1) { [N, M] = [M, N]; } g.baseGrid = { N, M }; }
  return { global: g, joints: S.joints, custom: S.customs, snap10: $('snap10').checked };
}
function updateConn() {
  const cfg = connConfig();
  if (cfg.global.baseGrid && !C.gridSupported(cfg.global.baseGrid.N, cfg.global.baseGrid.M)) { setInfo('connInfo', '<span class="w">grid size not supported (1..32)</span>'); S.conn = {}; return; }
  S.conn = C.planConnections(S.parts, cfg);
  const lines = [];
  for (const p of S.parts) {
    const e = S.conn[p.name];
    lines.push('<b>' + p.name + '</b>: ' + (e.length ? e.map(x => (x.type === 'stud' ? 'stud' : 'anti') + (x.N > 1 || x.M > 1 ? ' ' + x.N + 'x' + x.M : '') + ' @(' + C.fmt(x.x) + ', ' + C.fmt(x.y) + ', ' + C.fmt(x.z) + ')').join('; ') : 'no connections'));
  }
  setInfo('connInfo', lines.join('\n'));
}
function partOptions(sel) { return S.parts.map(p => '<option' + (p.name === sel ? ' selected' : '') + '>' + p.name + '</option>').join(''); }
function renderJoints() {
  const el = $('joints');
  el.innerHTML = S.joints.map((j, i) => '<div class="item" data-i="' + i + '">lower <select data-k="lower">' + partOptions(j.lower) + '</select> upper <select data-k="upper">' + partOptions(j.upper) + '</select> Y <input type="number" step="any" data-k="y" value="' + j.y + '"><button data-del="1" class="ghost">x</button></div>').join('') || '<span class="hint">' + (S.parts.length > 1 ? 'no joints' : 'needs two or more parts') + '</span>';
}
function renderCustoms() {
  const el = $('customs');
  el.innerHTML = S.customs.map((c, i) => '<div class="item" data-i="' + i + '"><select data-k="part">' + partOptions(c.part) + '</select><select data-k="type"><option value="stud"' + (c.type === 'stud' ? ' selected' : '') + '>stud</option><option value="anti"' + (c.type === 'anti' ? ' selected' : '') + '>anti-stud</option></select> x<input type="number" step="any" data-k="x" value="' + c.x + '"> y<input type="number" step="any" data-k="y" value="' + c.y + '"> z<input type="number" step="any" data-k="z" value="' + c.z + '"><button data-del="1" class="ghost">x</button></div>').join('');
}
function listEdit(container, arr, touched) {
  container.addEventListener('change', (ev) => {
    const it = ev.target.closest('.item'); if (!it) return; const i = +it.dataset.i, k = ev.target.dataset.k; if (!k) return;
    arr()[i][k] = ev.target.type === 'number' ? +ev.target.value : ev.target.value; if (touched) S._jointsTouched = true; update();
  });
  container.addEventListener('click', (ev) => {
    if (!ev.target.dataset.del) return; const i = +ev.target.closest('.item').dataset.i; arr().splice(i, 1); if (touched) S._jointsTouched = true; update();
  });
}
listEdit($('joints'), () => S.joints, true);
listEdit($('customs'), () => S.customs, false);
$('autoJoints').onclick = () => { S.joints = C.autoJoints(S.parts, $('jointRule').value); S._jointsTouched = true; update(); };
$('jointRule').onchange = () => $('autoJoints').onclick();
$('addJoint').onclick = () => { if (S.parts.length < 2) return; S.joints.push({ lower: S.parts[0].name, upper: S.parts[1].name, y: +S.parts[1].bbox.max[1].toFixed(4), x: 0, z: 0 }); S._jointsTouched = true; update(); };
$('addCustom').onclick = () => { if (!S.parts.length) return; S.customs.push({ part: S.parts[0].name, type: 'stud', x: 0, y: +S.parts[0].bbox.min[1].toFixed(4), z: 0 }); update(); };
window.BRF.setJoints = (j) => { S.joints = j; S._jointsTouched = true; return update(); };
window.BRF.setCustoms = (c) => { S.customs = c; return update(); };

function renderFileList() {
  const files = [...new Set(S.items.map(i => i.file))];
  $('fileList').innerHTML = files.map(f => '<div class="item">' + f.replace(/</g, '&lt;') + ' <span class="hint">' + S.items.filter(i => i.file === f).reduce((a, b) => a + b.pos.length / 9, 0).toLocaleString() + ' tris</span> <button class="ghost" data-rm="' + encodeURIComponent(f) + '">remove</button></div>').join('') + (files.length ? '<div class="item"><button class="ghost" id="clearAll">clear all</button></div>' : '');
}
$('fileList').addEventListener('click', (e) => {
  if (e.target.id === 'clearAll') { S.items = []; S.reduceCache.clear(); update(); return; }
  const f = e.target.dataset.rm; if (f === undefined) return; S.items = S.items.filter(i => i.file !== decodeURIComponent(f)); needFit = true; update();
});

// ---------------- export ----------------
function buildFiles() {
  const files = {}, names = [];
  const ss = scaleSettings(null);
  const title0 = $('title').value.trim();
  for (const p of S.parts) {
    const srcs = [...new Set(p.items.map(i => i.file))].join(', ');
    const comments = [
      'Source: ' + srcs + ' (units ' + ss.units + ', ' + $('upAxis').value.toUpperCase() + '-up, origin ' + $('originMode').value + ')',
      'Scale: factor ' + (S.f * 100).toFixed(3) + ' %, ' + S.ratioText + ', ' + C.fmt(S.k) + ' LDU per file unit',
      'Triangles: ' + p.red.tris + (p.red.reduced ? ' (simplified from ' + p.srcTris + ')' : ''),
      'Generated by BrickFit (reference helper part, not an official LDraw part)'
    ];
    const rt = S.ratioText.split(' ')[0], trueRatio = !/of the file/.test(S.ratioText);
    const title = (title0 ? title0 + ' ' : 'Reference ') + p.name + (trueRatio ? ' ' + rt : ' ' + (S.f * 100).toFixed(2) + '%');
    files[p.name + '.dat'] = strToU8(C.buildDat({ name: p.name, title, author: $('author').value.trim() || 'BrickFit', comments, tris: p.ld }));
    const els = (S.conn && S.conn[p.name]) || [];
    if (els.length) files[p.name + '.conn'] = C.buildConn(els);
    if ($('withObj').checked) files[p.name + '_partdesigner.obj'] = strToU8(C.buildObj({ name: p.name, tris: p.ld }));
    names.push(p.name + '.dat' + (els.length ? ' + .conn' : ''));
  }
  files['INSTALL.txt'] = strToU8(C.installText(names));
  if (window.BRF.addExportFiles) window.BRF.addExportFiles(files, strToU8);
  return files;
}
window.BRF.buildFiles = buildFiles;
function zipName() { return ($('prefix').value.trim() ? C.sanitizeName($('prefix').value) : S.parts.length === 1 ? S.parts[0].name : C.sanitizeName(stem(S.items[0].file))) + '_brickfit.zip'; }
$('exportBtn').onclick = async () => {
  await window.BRF.idle();
  if (!S.parts.length) { toast('nothing loaded', true); return; }
  const files = buildFiles(); const folder = zipName().replace(/_brickfit\.zip$/, ''); const packed = packageExport(files, folder); const zip = zipSync(packed, { level: 6 }); window.BRF.lastPacked = packed;
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([zip], { type: 'application/zip' })); a.download = zipName();
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  setInfo('exportInfo', 'Saved <b>' + a.download + '</b> (' + (zip.length / 1024).toFixed(0) + ' KB): ' + Object.keys(packed).map(k => k.slice(folder.length + 1)).join(', ') + '. Unzip it, then drag parts/ and connectivity/ into %LOCALAPPDATA%\\Stud.io\\CustomParts (see Install in Stud.io below).');
};

// ---------------- 3D view ----------------
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x2b3036);
const camera = new THREE.PerspectiveCamera(40, 1, 1, 200000);
camera.position.set(300, 250, 300);
const controls = new OrbitControls(camera, canvas); controls.addEventListener('change', render);
scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.8); sun.position.set(1, 2, 1.5); scene.add(sun);
const dyn = new THREE.Group(); scene.add(dyn);
const PAL = [0xd8dde3, 0xe3a21a, 0x6aa9e9, 0x8fd18f, 0xd77fa1, 0xb59cf0, 0x7fd6cf, 0xe58b5a];
let partMeshes = [];
function resize() { const r = canvas.parentElement.getBoundingClientRect(); renderer.setSize(r.width, r.height, false); camera.aspect = r.width / Math.max(1, r.height); camera.updateProjectionMatrix(); render(); }
window.addEventListener('resize', resize);
function render() { updateMarkerScales(); renderer.render(scene, camera); }
function clearScene() { for (const c of [...dyn.children]) { dyn.remove(c); c.traverse(o => { if (o.geometry) o.geometry.dispose(); }); } partMeshes = []; render(); }
function studMesh(mat) { return new THREE.Mesh(new THREE.CylinderGeometry(6, 6, 4, 20), mat); }
// ---- connection markers: true-size stud cylinders and anti-stud socket rings, each drawn twice
// (solid depth-tested pass + faint depth-ignoring "x-ray" ghost pass), with optional screen-space labels.
const markerRoots = [];          // [{ root, label }]
let markerGeoms = null;
function markerGeometry() {
  if (markerGeoms) return markerGeoms;
  const stud = new THREE.CylinderGeometry(6, 6, 4, 28);
  // hollow socket ring: outer radius 8, inner radius 6, height 4 (open ends)
  const ring = new THREE.LatheGeometry([new THREE.Vector2(6, 0), new THREE.Vector2(8, 0), new THREE.Vector2(8, 4), new THREE.Vector2(6, 4), new THREE.Vector2(6, 0)], 32);
  const cone = new THREE.ConeGeometry(3.2, 6, 20);
  markerGeoms = { stud, ring, cone };
  return markerGeoms;
}
const labelTextures = {};
function labelTexture(text, color) {
  const key = text + color;
  if (labelTextures[key]) return labelTextures[key];
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.font = 'bold 34px system-ui, sans-serif'; g.textBaseline = 'middle';
  g.lineWidth = 6; g.strokeStyle = 'rgba(20,22,26,0.9)'; g.strokeText(text, 8, 34);
  g.fillStyle = color; g.fillText(text, 8, 34);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  labelTextures[key] = t; return t;
}
function makeLabel(text, color) {
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTexture(text, color), depthTest: false, depthWrite: false, transparent: true }));
  sp.center.set(0, 0.5);
  sp.userData.markerLabel = true;
  sp.renderOrder = 30;
  return sp;
}
function addConnectionMarker(type, x, y, z, showLabels) {
  const G = markerGeometry();
  const root = new THREE.Group();
  root.position.set(x, y, z);
  root.userData.connMarker = type;
  const solid = [], ghost = [];
  const mk = (geo, color, solidOpacity) => {
    const a = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: solidOpacity < 1, opacity: solidOpacity, depthTest: true }));
    const b = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.25, depthTest: false, depthWrite: false }));
    a.userData.markerPass = 'solid'; b.userData.markerPass = 'ghost';
    a.renderOrder = 5; b.renderOrder = 20;
    solid.push(a); ghost.push(b);
  };
  if (type === 'stud') {
    mk(G.stud, 0xff3030, 0.95);
    for (const m of [...solid, ...ghost]) m.position.y = 2;          // stud stands on the connection point, up = +Y world
  } else {
    mk(G.ring, 0x3399ff, 0.95);
    mk(G.cone, 0x3399ff, 0.95);
    for (const m of [...solid, ...ghost]) {
      if (m.geometry === G.ring) m.position.y = -4;                  // socket hangs just below the bottom face
      else { m.rotation.x = Math.PI; m.position.y = -4 - 1 - 3; }    // arrow points down, below the socket
    }
  }
  for (const m of solid) root.add(m);
  for (const m of ghost) root.add(m);
  let label = null;
  if (showLabels) {
    label = makeLabel(type === 'stud' ? 'stud' : 'anti-stud', type === 'stud' ? '#ff6b6b' : '#66b3ff');
    root.add(label);
  }
  dyn.add(root);
  markerRoots.push({ root, label, type });
}
const _mv = new THREE.Vector3();
function updateMarkerScales() {
  if (!markerRoots.length) return;
  const h = renderer.domElement.height || 1;   // drawing-buffer pixels
  const tanHalf = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const showLabels = !$('showMarkerLabels') || $('showMarkerLabels').checked;
  const diag = S.ldAll ? Math.hypot(S.ldAll.max[0] - S.ldAll.min[0], S.ldAll.max[1] - S.ldAll.min[1], S.ldAll.max[2] - S.ldAll.min[2]) : 0;
  for (const m of markerRoots) {
    m.root.getWorldPosition(_mv);
    const dist = Math.max(1e-3, camera.position.distanceTo(_mv));
    const pxPerLdu = h / (2 * dist * tanHalf);
    // true size, but never smaller than ~22 px tall on screen, and not larger than ~35% of the model diagonal
    let s = 1;
    // small models: shrink markers so they stay in proportion (down to 15% of true size)
    if (diag > 0) s = Math.min(1, Math.max(0.15, 0.6 * diag / 16));
    // never smaller than ~22 px on screen
    const minScale = 22 / (14 * pxPerLdu);
    if (minScale > s) s = minScale;
    m.root.scale.setScalar(s);
    if (m.label) {
      m.label.visible = showLabels;
      // constant screen size: sprite scale is in world units, so divide by root scale
      const worldPerPx = 1 / pxPerLdu;
      m.label.scale.set(96 * worldPerPx / s, 24 * worldPerPx / s, 1);
      const off = (m.type === 'stud' ? 9 : 11) * s;
      m.label.position.set(off / s * 1.0, (m.type === 'stud' ? 2 : -6) , 0);
      // offset in root-local units: convert pixel gap
      m.label.position.x = (off + 6 / pxPerLdu) / s;
    }
  }
}
window.BRF_MARKERS = markerRoots;
function buildScene() {
  clearScene();
  if (!S.parts.length) return;
  const tr = $('translucent').checked, wf = $('wire').checked;
  S.parts.forEach((p, i) => {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p.world, 3)); g.computeVertexNormals();
    const m = new THREE.MeshStandardMaterial({ color: PAL[i % PAL.length], roughness: 0.7, metalness: 0.05, side: THREE.DoubleSide, flatShading: true, transparent: tr, opacity: tr ? 0.4 : 1, wireframe: wf, depthWrite: !tr });
    const mesh = new THREE.Mesh(g, m); mesh.userData.part = p.name; dyn.add(mesh); partMeshes.push(mesh);
  });
  const L = S.ldAll, span = Math.max(L.max[0], -L.min[0], L.max[2], -L.min[2], 60);
  const gsize = Math.min(8000, Math.ceil((2 * span + 360) / 200) * 200);
  const grid = new THREE.GridHelper(gsize, gsize / 20, 0x5d6670, 0x3c434b); grid.position.y = 0.01; dyn.add(grid);
  const ax = new THREE.AxesHelper(40); dyn.add(ax);
  if ($('showRef').checked) {
    const refMat = new THREE.MeshStandardMaterial({ color: 0xc91a09, roughness: 0.5 });
    const bx = L.max[0] + 50;
    const brick = new THREE.Mesh(new THREE.BoxGeometry(20, 24, 20), refMat); brick.position.set(bx + 10, 12, 0); dyn.add(brick);
    const s1 = studMesh(refMat); s1.position.set(bx + 10, 26, 0); dyn.add(s1);
    const pm = new THREE.MeshStandardMaterial({ color: 0x237841, roughness: 0.5 });
    const px = bx + 50 + 60;
    const plate = new THREE.Mesh(new THREE.BoxGeometry(120, 8, 120), pm); plate.position.set(px, 4, 0); dyn.add(plate);
    const inst = new THREE.InstancedMesh(new THREE.CylinderGeometry(6, 6, 4, 16), pm, 36); const mm = new THREE.Matrix4(); let n = 0;
    for (let a = 0; a < 6; a++) for (let b = 0; b < 6; b++) { mm.makeTranslation(px - 50 + 20 * a, 10, -50 + 20 * b); inst.setMatrixAt(n++, mm); }
    dyn.add(inst);
  }
  markerRoots.length = 0;
  if ($('showMarkers').checked && S.conn) {
    const showLabels = true;
    for (const p of S.parts) for (const e of (S.conn[p.name] || [])) {
      const cx = e.x, cy = -e.y, cz = -e.z;
      const pts = [];
      for (let a = 0; a < e.N; a++) for (let b = 0; b < e.M; b++) pts.push([cx - e.M * 10 + 10 + 20 * b, cz - e.N * 10 + 10 + 20 * a]);
      for (const [x, z] of pts) addConnectionMarker(e.type === 'stud' ? 'stud' : 'anti', x, cy, z, showLabels);
      if (e.N > 1 || e.M > 1) {
        const w = e.M * 20, d = e.N * 20, g = new THREE.BufferGeometry().setFromPoints([[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([a, b]) => new THREE.Vector3(cx + a * w / 2, cy, cz + b * d / 2)));
        const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0x3399ff, depthTest: false, transparent: true, opacity: 0.6 })); l.renderOrder = 21; dyn.add(l);
      }
    }
  }
  for (const w of S.pickPts) { const s = new THREE.Mesh(new THREE.SphereGeometry(3, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffee00, depthTest: false })); s.position.set(...w); s.renderOrder = 11; dyn.add(s); }
  if (needFit) { fit(); needFit = false; }
  if (window.BRF.bricks) window.BRF.bricks.afterSceneBuild();
  render();
}
function fit() {
  if (!S.ldAll) return; const L = S.ldAll;
  const c = new THREE.Vector3((L.min[0] + L.max[0]) / 2, -(L.min[1] + L.max[1]) / 2, -(L.min[2] + L.max[2]) / 2);
  const r = Math.max(40, 0.5 * Math.hypot(L.max[0] - L.min[0], L.max[1] - L.min[1], L.max[2] - L.min[2]));
  const d = r / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.05;
  camera.position.copy(c).add(new THREE.Vector3(0.75, 0.45, 1).normalize().multiplyScalar(d));
  camera.near = d / 200; camera.far = d * 20; camera.updateProjectionMatrix();
  controls.target.copy(c); controls.update(); render();
}
window.BRF.fit = fit;
window.BRF.focusLD = (x, y, z, d) => { const c = new THREE.Vector3(x, -y, -z); camera.position.copy(c).add(new THREE.Vector3(0.8, 0.5, 1).normalize().multiplyScalar(d)); camera.near = d / 100; camera.far = d * 50; camera.updateProjectionMatrix(); controls.target.copy(c); controls.update(); render(); };
$('fit').onclick = fit;
for (const id of ['translucent', 'wire', 'showRef', 'showMarkers']) $(id).onchange = buildScene;
if ($('showMarkerLabels')) $('showMarkerLabels').onchange = render;

// picking
let downXY = null;
canvas.addEventListener('pointerdown', (e) => { downXY = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', (e) => {
  if (!downXY || !S.pickMode) return; if (Math.hypot(e.clientX - downXY[0], e.clientY - downXY[1]) > 4) return;
  const r = canvas.getBoundingClientRect(), ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  const rc = new THREE.Raycaster(); rc.setFromCamera(ndc, camera);
  const hit = rc.intersectObjects(partMeshes, false)[0]; if (!hit) return;
  pickAt(hit.point.toArray(), hit.object.userData.part, hit.face ? hit.face.normal.y : 0);
});
function pickAt(w, part, ny) {
  if (S.pickMode === 'origin') {
    S.pickedOrigin = [w[0] / S.k + S.origin[0], w[1] / S.k + S.origin[1], w[2] / S.k + S.origin[2]];
    $('originMode').value = 'picked'; setPick(null); needFit = true;
  } else if (S.pickMode === 'measure') {
    S.pickPts.push(w);
    if (S.pickPts.length === 2) {
      const [a, b] = S.pickPts; const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / S.k;
      $('measureAxis').value = 'points'; $('measureSrc').value = +d.toFixed(5); setPick(null);
    }
  } else if (S.pickMode === 'custom') {
    S.customs.push({ part, type: ny < -0.5 ? 'anti' : 'stud', x: +w[0].toFixed(3), y: +(-w[1]).toFixed(3), z: +(-w[2]).toFixed(3) });
  }
  update();
}
window.BRF.pickAt = (w, part, ny) => pickAt(w, part, ny);
function setPick(m) {
  S.pickMode = m; if (m === 'measure') S.pickPts = [];
  for (const [id, mm] of [['pickOrigin', 'origin'], ['pickMeasure', 'measure'], ['pickCustom', 'custom']]) $(id).classList.toggle('active', m === mm);
  status(m ? 'Click on the model to pick ' + (m === 'measure' ? 'two points' : m === 'origin' ? 'the origin' : 'connection points (click the button again to stop)') : '');
}
window.BRF.setPick = setPick;
$('pickOrigin').onclick = () => setPick(S.pickMode === 'origin' ? null : 'origin');
$('pickMeasure').onclick = () => { $('scaleMode').value = 'measured'; showMode(); setPick(S.pickMode === 'measure' ? null : 'measure'); };
$('pickCustom').onclick = () => setPick(S.pickMode === 'custom' ? null : 'custom');

// ---------------- wiring ----------------
function showMode() { const m = $('scaleMode').value; document.querySelectorAll('.mode').forEach(d => d.hidden = d.dataset.mode !== m); }
$('scaleMode').addEventListener('change', showMode);
$('fileInput').addEventListener('change', (e) => { loadFiles([...e.target.files]); e.target.value = ''; });
document.querySelectorAll('[data-rot]').forEach(b => b.onclick = () => { S.rot = mul3(ROT90[b.dataset.rot], S.rot); S.pickedOrigin = null; needFit = true; update(); });
$('rotReset').onclick = () => { S.rot = [1,0,0, 0,1,0, 0,0,1]; needFit = true; update(); };
for (const id of ['units', 'partsMode', 'upAxis', 'originMode', 'scaleMode', 'ratioN', 'sourceM', 'measureAxis', 'measureSrc', 'measureTarget', 'measureTargetUnit', 'realSize', 'realUnit', 'percent', 'reduceOn', 'reduceTarget', 'connPreset', 'gridN', 'gridM', 'snap10', 'prefix']) {
  const el = $(id); el.addEventListener('change', () => { if (['upAxis', 'partsMode', 'units'].includes(id)) needFit = true; if (id === 'measureSrc') $('measureAxis').value = $('measureAxis').value === 'points' ? 'points' : 'manual'; update(); });
}
const view = $('view');
view.addEventListener('dragover', (e) => { e.preventDefault(); $('drop').hidden = false; });
view.addEventListener('dragleave', () => { $('drop').hidden = true; });
view.addEventListener('drop', (e) => { e.preventDefault(); $('drop').hidden = true; loadFiles([...e.dataTransfer.files]); });
// a plain stud grid so bricks can be placed before any mesh is loaded
let baseGrid = null;
window.BRF.ensureGrid = () => { if (!baseGrid) { baseGrid = new THREE.GridHelper(800, 40, 0x5d6670, 0x3c434b); scene.add(baseGrid); } baseGrid.visible = !S.parts.length; if (!S.parts.length) { camera.lookAt(0, 0, 0); } render(); };
window.BRF.ctx = { $, S, scene, camera, renderer, controls, render, status, core: C, partMeshes: () => partMeshes };
window.BRF.bricks = initBricks(window.BRF.ctx);
resize(); update();

// ---------------- install helpers (Export step) ----------------
{
  const info = (html) => { $('installDirectInfo').innerHTML = html; };
  const copyText = async (text, btn) => {
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch (e) {}
    if (!ok) { try { const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); ok = document.execCommand('copy'); t.remove(); } catch (e) {} }
    const old = btn.textContent; btn.textContent = ok ? 'copied' : 'select and copy the path'; setTimeout(() => { btn.textContent = old; }, 1500);
  };
  $('copyWinPath').onclick = (e) => copyText($('winPath').textContent, e.currentTarget);
  $('copyMacPath').onclick = (e) => copyText($('macPath').textContent, e.currentTarget);

  const blockedNote = 'The folder was not opened or could not be written. Chrome and Edge do not allow web pages to open <code>%LOCALAPPDATA%</code> (AppData) or its subfolders, or folders inside Program Files. ' +
    'Unzip the exported ZIP, press <b>Win+R</b>, paste <code>%LOCALAPPDATA%\\Stud.io\\CustomParts</code>, press Enter, and drag both <code>parts/</code> and <code>connectivity/</code> folders in.';

  async function ensureDir(root, segs) { let d = root; for (const s of segs) d = await d.getDirectoryHandle(s, { create: true }); return d; }
  async function exists(dir, name) { try { await dir.getFileHandle(name); return true; } catch (e) { return false; } }
  async function writeFileTo(dir, name, data) { const fh = await dir.getFileHandle(name, { create: true }); const w = await fh.createWritable(); await w.write(data); await w.close(); }
  async function backupFile(dir, name, backupRoot, sub) {
    const f = await (await dir.getFileHandle(name)).getFile();
    const b = await ensureDir(backupRoot, [sub]);
    await writeFileTo(b, name, new Uint8Array(await f.arrayBuffer()));
  }

  async function installDirect(dirOverride) {
    await window.BRF.idle();
    if (!S.parts.length) { toast('nothing loaded', true); return; }
    if (!dirOverride && !window.showDirectoryPicker) { info('This browser cannot write into a chosen folder. Unzip the exported ZIP and drag <code>parts/</code> and <code>connectivity/</code> into Stud.io CustomParts.'); return; }
    let dir = dirOverride;
    if (!dir) {
      try { dir = await window.showDirectoryPicker({ id: 'brf-customparts', mode: 'readwrite' }); }
      catch (e) { info(blockedNote); return; }
    }
    try {
      if (dir.requestPermission && (await dir.requestPermission({ mode: 'readwrite' })) !== 'granted') { info('Write permission for that folder was not granted.'); return; }
      const names = []; for await (const [n, h] of dir.entries()) if (h.kind === 'directory') names.push(n.toLowerCase());
      const dn = dir.name.toLowerCase();
      let partsDir, connDir = null, backupRoot;
      if (names.includes('ldraw')) { const ld = await dir.getDirectoryHandle('ldraw'); partsDir = await ensureDir(ld, ['Custom Parts', 'parts']); connDir = await ensureDir(ld, ['connectivity']); backupRoot = ld; }
      else if (dn === 'ldraw') { partsDir = await ensureDir(dir, ['Custom Parts', 'parts']); connDir = await ensureDir(dir, ['connectivity']); backupRoot = dir; }
      else if (dn === 'parts') { partsDir = dir; backupRoot = dir; }
      else { partsDir = await ensureDir(dir, ['parts']); connDir = await ensureDir(dir, ['connectivity']); backupRoot = dir; }
      const files = buildFiles();
      const ts = new Date().toISOString().replace(/[-:]/g, '').replace('T', '_').slice(0, 15);
      let nDat = 0, nConn = 0, nBak = 0, skippedConn = 0;
      for (const [name, data] of Object.entries(files)) {
        if (name.includes('/')) continue;
        if (/\.dat$/i.test(name)) {
          if (await exists(partsDir, name)) { await backupFile(partsDir, name, await ensureDir(backupRoot, ['backup', ts]), 'parts'); nBak++; }
          await writeFileTo(partsDir, name, data); nDat++;
        } else if (/\.conn$/i.test(name)) {
          if (!connDir) { skippedConn++; continue; }
          if (await exists(connDir, name)) { await backupFile(connDir, name, await ensureDir(backupRoot, ['backup', ts]), 'connectivity'); nBak++; }
          await writeFileTo(connDir, name, data); nConn++;
        }
      }
      info('<span class="ok">Installed ' + nDat + ' part file(s) and ' + nConn + ' connectivity file(s) into <b>' + dir.name + '</b>.' + (nBak ? ' ' + nBak + ' existing file(s) backed up to backup/' + ts + '.' : '') + '</span>' +
        (skippedConn ? ' <span class="w">' + skippedConn + ' .conn file(s) not written: pick the CustomParts folder (the parent of parts), not parts itself.</span>' : '') +
        ' Restart Stud.io, then choose <b>Custom Parts</b> in the drop-down at the top of the Building Palette.');
    } catch (e) {
      info('<span class="w">Could not write into that folder: ' + String(e && e.message || e) + '.</span> ' + blockedNote);
    }
  }
  $('installDirect').onclick = () => installDirect();
  window.BRF.installDirect = installDirect;
}
