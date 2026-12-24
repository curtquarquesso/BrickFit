// BrickFit - core (pure functions, no DOM)
// Units: 1 stud = 20 LDU = 8 mm; plate = 8 LDU; brick = 24 LDU; 1 LDU = 0.4 mm.
export const LDU_MM = 0.4, STUD_LDU = 20, PLATE_LDU = 8, BRICK_LDU = 24;
export const UNIT_MM = { mm: 1, cm: 10, m: 1000, inch: 25.4 };
export const TARGET_MM = { studs: 8, plates: 3.2, ldu: 0.4, mm: 1 };

// ---------- scale ----------
// f = output size / source size (both in mm after unit conversion).
export function scaleFactor(s) {
  if (s.mode === 'ratio') {
    const N = +s.ratioN, M = +s.sourceM || 1;
    if (!(N > 0) || !(M > 0)) return NaN;
    return M / N;
  }
  if (s.mode === 'measured') {
    const srcMM = (+s.measureSrc) * (UNIT_MM[s.units] || 1);
    const tgtMM = (+s.measureTarget) * (TARGET_MM[s.measureTargetUnit] || 1);
    if (!(srcMM > 0) || !(tgtMM > 0)) return NaN;
    return tgtMM / srcMM;
  }
  if (s.mode === 'percent') { const p = +s.percent; return p > 0 ? p / 100 : NaN; }
  return NaN;
}
// equivalent 1:N of the output relative to real size, given source is already at 1:M
export function ratioOf(f, sourceM) { return (sourceM || 1) / f; }

export function sizeReport(ldu) { // ldu = [w(x), h(y), d(z)] extents in LDU
  const [w, h, d] = ldu;
  const bricks = h / BRICK_LDU, plates = h / PLATE_LDU;
  return { studsX: w / STUD_LDU, studsZ: d / STUD_LDU, bricks, plates, mm: ldu.map(v => v * LDU_MM) };
}

// ---------- number format (matches python '%.4f' with trailing zeros stripped) ----------
export function fmt(v) {
  let s = (Math.abs(v) < 5e-5 ? 0 : v).toFixed(4);
  if (s.indexOf('.') >= 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
  if (s === '-0') s = '0';
  return s;
}

export function sanitizeName(s) {
  const t = String(s || 'part').toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9_\-]+/g, '_').replace(/_+/g, '_').replace(/^[_\-]+|[_\-]+$/g, '');
  return t || 'part';
}

// ---------- .dat writer ----------
// tris: Float32Array/Array of LDraw coords (9 per triangle), already scaled to LDU, -Y up.
export function buildDat(o) {
  const L = [];
  L.push('0 ' + (o.title || o.name));
  L.push('0 Name: ' + o.name + '.dat');
  L.push('0 Author: ' + (o.author || 'BrickFit'));
  L.push('0 !LDRAW_ORG Unofficial_Part');
  L.push('0 BFC NOCERTIFY');
  for (const c of (o.comments || [])) L.push('0 // ' + c);
  L.push('');
  const t = o.tris;
  const out = new Array(t.length / 9);
  for (let i = 0, k = 0; i < t.length; i += 9, k++) {
    out[k] = '3 16 ' + fmt(t[i]) + ' ' + fmt(t[i+1]) + ' ' + fmt(t[i+2]) + ' ' + fmt(t[i+3]) + ' ' + fmt(t[i+4]) + ' ' + fmt(t[i+5]) + ' ' + fmt(t[i+6]) + ' ' + fmt(t[i+7]) + ' ' + fmt(t[i+8]);
  }
  return L.join('\n') + '\n' + out.join('\n') + '\n';
}

// OBJ for PartDesigner: mm, Y-up, prescaled. Input LDraw LDU coords -> (x, -y, -z) * 0.4
export function buildObj(o) {
  const t = o.tris, L = ['# ' + o.name + ' - BrickFit', '# units: mm, Y-up, prescaled', 'o ' + o.name];
  const v = [], f = [];
  for (let i = 0; i < t.length; i += 3) v.push('v ' + fmt(t[i] * LDU_MM) + ' ' + fmt(-t[i+1] * LDU_MM) + ' ' + fmt(-t[i+2] * LDU_MM));
  for (let k = 1; k <= t.length / 3; k += 3) f.push('f ' + k + ' ' + (k+1) + ' ' + (k+2));
  return L.join('\n') + '\n' + v.join('\n') + '\n' + f.join('\n') + '\n';
}

// ---------- .conn writer (reverse-engineered Stud.io binary connectivity) ----------
// element: u16 id1, u16 id2, f32[9] rotation row-major, f32[3] position (LDU, part frame), payload.
// grid payload: u16 gz, u16 gx (half-stud units), then (gz+1)*(gx+1) pairs of u16 vertex codes.
// Codes reproduce the stock records of 3024/3710/3666/3020/3021/3958/3068b/3070b/3001/3003/3004/3005/3009/2465.
export const CONN_KIND = { stud: [3, 23], anti: [2, 1] };
export function gridCodes(kind, N, M) {
  const gz = 2 * N, gx = 2 * M, out = [];
  for (let zi = 0; zi <= gz; zi++) for (let xi = 0; xi <= gx; xi++) {
    const bz = zi === 0 || zi === gz, bx = xi === 0 || xi === gx;
    const oz = zi & 1, ox = xi & 1;
    let c;
    if (kind === 'anti') {
      if (bz && bx) c = [0, 1];
      else if (bz || bx) c = [0, 2];
      else if (oz && ox) c = [10, 4];
      else if (N === 1 && oz && !ox) c = [30, 4];
      else if (!oz && !ox) c = [20, 4];
      else c = [0, 4];
    } else {
      if (bz && bx) c = [3, 1];
      else if (bz) c = ox ? [0, 4] : [3, 2];
      else if (bx) c = oz ? [0, 4] : [3, 2];
      else if (oz && ox) c = [10, 4];
      else if (!oz && !ox) c = [3, 4];
      else c = [0, 4];
    }
    out.push(c[0], c[1]);
  }
  return out;
}
// Grid sizes that are generated: rows N (z) x cols M (x). A 1-wide grid must have N = 1 (runs along X).
export function gridSupported(N, M) {
  return Number.isInteger(N) && Number.isInteger(M) && N >= 1 && M >= 1 && N <= 32 && M <= 32 && !(M === 1 && N > 1);
}
export function connElementBytes(e) {
  const N = e.N || 1, M = e.M || 1;
  if (!gridSupported(N, M)) throw new Error('unsupported grid ' + N + 'x' + M + ' (1-wide grids must be 1xM)');
  const [id1, id2] = CONN_KIND[e.type];
  const codes = gridCodes(e.type, N, M);
  const buf = new ArrayBuffer(56 + codes.length * 2), dv = new DataView(buf);
  dv.setUint16(0, id1, true); dv.setUint16(2, id2, true);
  const R = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  for (let i = 0; i < 9; i++) dv.setFloat32(4 + 4 * i, R[i], true);
  // grid position is the grid corner: centre (cx, cz) -> (cx - M*10, y, cz + N*10)
  dv.setFloat32(40, e.x - M * 10, true); dv.setFloat32(44, e.y, true); dv.setFloat32(48, e.z + N * 10, true);
  dv.setUint16(52, 2 * N, true); dv.setUint16(54, 2 * M, true);
  for (let i = 0; i < codes.length; i++) dv.setUint16(56 + 2 * i, codes[i], true);
  return new Uint8Array(buf);
}
export function buildConn(elements) {
  const parts = elements.map(connElementBytes);
  const n = parts.reduce((a, b) => a + b.length, 0), out = new Uint8Array(n);
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
// Parse (for display / self-check)
export function parseConn(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), els = [];
  let o = 0;
  while (o + 52 <= u8.length) {
    const id1 = dv.getUint16(o, true), id2 = dv.getUint16(o + 2, true);
    const pos = [dv.getFloat32(o + 40, true), dv.getFloat32(o + 44, true), dv.getFloat32(o + 48, true)];
    o += 52; let gz = 0, gx = 0;
    if (id1 === 0) o += 8; else if (id1 === 1) {} else if (id1 === 2 || id1 === 3) { gz = dv.getUint16(o, true); gx = dv.getUint16(o + 2, true); o += 4 + 4 * (gz + 1) * (gx + 1); }
    else if (id1 === 4) o += 2; else if (id1 === 6) o += 17; else break;
    els.push({ id1, id2, pos, gz, gx });
  }
  return { els, end: o, ok: o === u8.length };
}

// ---------- connection planning ----------
// part bbox in LDraw coords: {min:[x,y,z], max:[x,y,z]}; top = min.y, bottom = max.y
export function planConnections(parts, cfg) {
  // returns Map name -> elements
  const res = {};
  for (const p of parts) res[p.name] = [];
  for (const p of parts) {
    const c = (cfg.perPart && cfg.perPart[p.name]) || cfg.global || {};
    const top = p.bbox.min[1], bot = p.bbox.max[1];
    if (c.topStud) res[p.name].push({ type: 'stud', N: 1, M: 1, x: 0, y: top, z: 0, src: 'top stud' });
    if (c.bottomAnti) res[p.name].push({ type: 'anti', N: 1, M: 1, x: 0, y: bot, z: 0, src: 'bottom anti-stud' });
    if (c.baseGrid) res[p.name].push({ type: 'anti', N: c.baseGrid.N, M: c.baseGrid.M, x: 0, y: bot, z: 0, src: 'base grid ' + c.baseGrid.N + 'x' + c.baseGrid.M });
  }
  for (const j of (cfg.joints || [])) {
    if (!res[j.lower] || !res[j.upper]) continue;
    res[j.lower].push({ type: 'stud', N: 1, M: 1, x: j.x || 0, y: j.y, z: j.z || 0, src: 'joint ' + j.lower + '/' + j.upper });
    res[j.upper].push({ type: 'anti', N: 1, M: 1, x: j.x || 0, y: j.y, z: j.z || 0, src: 'joint ' + j.lower + '/' + j.upper });
  }
  for (const c of (cfg.custom || [])) {
    if (!res[c.part]) continue;
    let { x, y, z } = c;
    if (cfg.snap10) { x = Math.round(x / 10) * 10; z = Math.round(z / 10) * 10; }
    res[c.part].push({ type: c.type, N: 1, M: 1, x, y, z, src: 'custom' });
  }
  return res;
}
// Auto joints: sort parts by bottom (lowest first); consecutive pairs; plane = upper part's bottom (or lower part's top)
export function autoJoints(parts, rule) {
  const s = parts.slice().sort((a, b) => b.bbox.max[1] - a.bbox.max[1]);
  const J = [];
  for (let i = 1; i < s.length; i++) {
    const lo = s[i - 1], up = s[i];
    const y = rule === 'lowerTop' ? lo.bbox.min[1] : up.bbox.max[1];
    J.push({ lower: lo.name, upper: up.name, y: +y.toFixed(4), x: 0, z: 0 });
  }
  return J;
}

export function installText(names) {
  return [
    'BrickFit - install notes',
    '=====================================',
    '',
    'Files: ' + names.join(', '),
    '',
    'Windows (Stud.io):',
    '  copy *.dat  to  %LOCALAPPDATA%\\Stud.io\\CustomParts\\parts\\',
    '  copy *.conn to  %LOCALAPPDATA%\\Stud.io\\CustomParts\\connectivity\\',
    '',
    'macOS (Stud.io):',
    '  copy *.dat  to  /Applications/Studio 2.0/ldraw/Custom Parts/parts/',
    '  copy *.conn to  /Applications/Studio 2.0/ldraw/connectivity/',
    '',
    'Create the folders if they do not exist. The .conn file must have the same base name as the .dat.',
    'Restart Stud.io after copying. Choose "Custom Parts" in the drop-down at the top of the Building Palette.',
    '',
    'The *_partdesigner.obj files (mm, Y-up, prescaled) can be imported into Stud.io PartDesigner instead,',
    'if you prefer to add connections there.',
    '',
    'The .conn format is reverse-engineered and undocumented; a future Stud.io update may change it.',
    'You are responsible for having the rights to the model you converted.',
    'Not affiliated with or endorsed by the LEGO Group or BrickLink.',
    ''
  ].join('\r\n');
}
