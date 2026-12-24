// BrickFit - reference brick transforms, snapping and gap/overlap measurement.
// Bricks are stored in LDraw coordinates (LDU, -Y up), the same frame as the exported custom part .dat.
// The three.js view is Y-up: world = (x, -y, -z) = C * ldraw, with C = diag(1, -1, -1), C^-1 = C.

export const C3 = [1, 0, 0, 0, -1, 0, 0, 0, -1];
export const mul3 = (A, B) => { const R = new Array(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) R[3*i+j] = A[3*i]*B[j] + A[3*i+1]*B[3+j] + A[3*i+2]*B[6+j]; return R; };
export const IDENT3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
export const transpose3 = (A) => [A[0], A[3], A[6], A[1], A[4], A[7], A[2], A[5], A[8]];
export function det3(m) { return m[0]*(m[4]*m[8]-m[5]*m[7]) - m[1]*(m[3]*m[8]-m[5]*m[6]) + m[2]*(m[3]*m[7]-m[4]*m[6]); }

// LDraw placement (rot row-major 9, pos 3) -> three.js world Matrix4 elements (column-major 16)
export function ldToWorldElements(rot, pos) {
  const W = mul3(mul3(C3, rot), C3);
  const t = [pos[0], -pos[1], -pos[2]];
  return [W[0], W[3], W[6], 0, W[1], W[4], W[7], 0, W[2], W[5], W[8], 0, t[0], t[1], t[2], 1];
}
// three.js world Matrix4 elements -> LDraw placement
export function worldElementsToLd(e) {
  // column-major: row i, col j = e[4*j+i]
  const W = [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]];
  const rot = mul3(mul3(C3, W), C3);
  return { rot: rot.map(v => Math.abs(v) < 1e-12 ? 0 : v), pos: [e[12], -e[13], -e[14]].map(v => Math.abs(v) < 1e-12 ? 0 : v) };
}
export const ldToWorld = (p) => [p[0], -p[1], -p[2]];

// ---------- rotation <-> Euler degrees (intrinsic XYZ: R = Rx * Ry * Rz) ----------
export function rotToEuler(R) {
  const d = 180 / Math.PI;
  let x, y, z;
  const sy = Math.max(-1, Math.min(1, R[2]));
  y = Math.asin(sy);
  if (Math.abs(R[2]) < 0.9999999) { x = Math.atan2(-R[5], R[8]); z = Math.atan2(-R[1], R[0]); }
  else { x = Math.atan2(R[7], R[4]); z = 0; }
  return [x * d, y * d, z * d].map(v => Math.abs(v) < 1e-9 ? 0 : v);
}
export function eulerToRot(e) {
  const r = Math.PI / 180, [a, b, c] = e.map(v => v * r);
  const cx = Math.cos(a), sx = Math.sin(a), cy = Math.cos(b), sy = Math.sin(b), cz = Math.cos(c), sz = Math.sin(c);
  const Rx = [1, 0, 0, 0, cx, -sx, 0, sx, cx], Ry = [cy, 0, sy, 0, 1, 0, -sy, 0, cy], Rz = [cz, -sz, 0, sz, cz, 0, 0, 0, 1];
  return mul3(mul3(Rx, Ry), Rz).map(v => Math.abs(v) < 1e-12 ? 0 : v);
}
export const rotAxis = (axis, deg) => eulerToRot(axis === 'x' ? [deg, 0, 0] : axis === 'y' ? [0, deg, 0] : [0, 0, deg]);

// Snap a rotation matrix to the nearest orientation whose XYZ Euler angles are multiples of step degrees.
export function snapRotation(R, step) {
  if (!step) return R.slice();
  const e = rotToEuler(R).map(v => Math.round(v / step) * step);
  return eulerToRot(e);
}
// Snap a position (LDU) to the grid: x/z to snapXZ, y to snapY (0 = off)
export function snapPosition(p, snapXZ, snapY) {
  const s = (v, g) => g ? Math.round(v / g) * g : v;
  return [s(p[0], snapXZ), s(p[1], snapY), s(p[2], snapXZ)].map(v => Math.abs(v) < 1e-9 ? 0 : v);
}

// ---------- triangle grids ----------
export class TriGrid {
  constructor(tris, cell) {
    this.tris = tris; this.n = tris.length / 9;
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < tris.length; i += 3) for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], tris[i+a]); mx[a] = Math.max(mx[a], tris[i+a]); }
    this.min = mn; this.max = mx;
    const ext = Math.max(mx[0]-mn[0], mx[1]-mn[1], mx[2]-mn[2], 1);
    this.cell = cell || Math.max(4, ext / Math.max(4, Math.cbrt(this.n) * 1.5));
    this.map = new Map();
    for (let t = 0; t < this.n; t++) {
      const b = this.triBox(t);
      for (let x = this.ci(b[0], 0); x <= this.ci(b[3], 0); x++) for (let y = this.ci(b[1], 1); y <= this.ci(b[4], 1); y++) for (let z = this.ci(b[2], 2); z <= this.ci(b[5], 2); z++) {
        const k = x + ',' + y + ',' + z; let a = this.map.get(k); if (!a) this.map.set(k, a = []); a.push(t);
      }
    }
    this.stamp = new Int32Array(this.n); this.gen = 0;
  }
  ci(v, a) { return Math.floor((v - this.min[a]) / this.cell); }
  triBox(t) {
    const T = this.tris, o = t * 9;
    return [Math.min(T[o], T[o+3], T[o+6]), Math.min(T[o+1], T[o+4], T[o+7]), Math.min(T[o+2], T[o+5], T[o+8]), Math.max(T[o], T[o+3], T[o+6]), Math.max(T[o+1], T[o+4], T[o+7]), Math.max(T[o+2], T[o+5], T[o+8])];
  }
  cellTris(x, y, z) { return this.map.get(x + ',' + y + ',' + z); }
  // closest point on the mesh to p -> { d, tri, q:[3] }
  closest(p) {
    let best = Infinity, bt = -1, bq = null;
    const cx = this.ci(p[0], 0), cy = this.ci(p[1], 1), cz = this.ci(p[2], 2);
    this.gen++;
    const q = [0, 0, 0];
    // cover the whole grid plus the distance from a query point that lies outside it
    let span = 0;
    for (let a = 0; a < 3; a++) { const lo = this.ci(this.min[a], a), hi = this.ci(this.max[a], a), c = [cx, cy, cz][a]; span = Math.max(span, hi - lo, Math.abs(c - lo), Math.abs(c - hi)); }
    const maxR = Math.ceil(span) + 2;
    for (let r = 0; r <= maxR; r++) {
      // stop when the nearest possible point in ring r is farther than best
      if (best < Infinity) {
        const dx = Math.max(0, Math.max(this.min[0] + (cx - r + 1) * this.cell - p[0], p[0] - (this.min[0] + (cx + r) * this.cell)));
        const ringDist = (r - 1) * this.cell; // conservative lower bound on distance to anything outside the searched cube
        if (r > 0 && ringDist > Math.sqrt(best)) break;
      }
      for (let x = cx - r; x <= cx + r; x++) for (let y = cy - r; y <= cy + r; y++) for (let z = cz - r; z <= cz + r; z++) {
        if (Math.max(Math.abs(x - cx), Math.abs(y - cy), Math.abs(z - cz)) !== r) continue;
        const a = this.cellTris(x, y, z); if (!a) continue;
        for (const t of a) {
          if (this.stamp[t] === this.gen) continue; this.stamp[t] = this.gen;
          const d2 = closestOnTri(p, this.tris, t * 9, q);
          if (d2 < best) { best = d2; bt = t; bq = [q[0], q[1], q[2]]; }
        }
      }
      if (r > maxR) break;
    }
    return { d: Math.sqrt(best), tri: bt, q: bq };
  }
  normal(t) {
    const T = this.tris, o = t * 9;
    const ux = T[o+3]-T[o], uy = T[o+4]-T[o+1], uz = T[o+5]-T[o+2], vx = T[o+6]-T[o], vy = T[o+7]-T[o+1], vz = T[o+8]-T[o+2];
    const n = [uy*vz-uz*vy, uz*vx-ux*vz, ux*vy-uy*vx], l = Math.hypot(...n) || 1;
    return [n[0]/l, n[1]/l, n[2]/l];
  }
  // inside test by ray parity along +X (jittered direction to avoid edges)
  inside(p) {
    const dir = [1, 0.00137, 0.00211];
    let hits = 0;
    const cy = this.ci(p[1], 1), cz = this.ci(p[2], 2);
    // walk cells along x from p to max x, but y/z may drift slightly; use generous range
    const seen = new Set();
    const x0 = this.ci(this.min[0], 0) - 1, x1 = this.ci(this.max[0], 0) + 1;
    for (let x = x0; x <= x1; x++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const a = this.cellTris(x, cy + dy, cz + dz); if (!a) continue;
      for (const t of a) { if (seen.has(t)) continue; seen.add(t); if (rayTri(p, dir, this.tris, t * 9)) hits++; }
    }
    return hits % 2 === 1;
  }
}
function closestOnTri(p, T, o, out) {
  // Ericson, Real-Time Collision Detection
  const ax = T[o], ay = T[o+1], az = T[o+2], bx = T[o+3], by = T[o+4], bz = T[o+5], cx = T[o+6], cy = T[o+7], cz = T[o+8];
  const abx = bx-ax, aby = by-ay, abz = bz-az, acx = cx-ax, acy = cy-ay, acz = cz-az, apx = p[0]-ax, apy = p[1]-ay, apz = p[2]-az;
  const d1 = abx*apx+aby*apy+abz*apz, d2 = acx*apx+acy*apy+acz*apz;
  let qx, qy, qz;
  if (d1 <= 0 && d2 <= 0) { qx = ax; qy = ay; qz = az; }
  else {
    const bpx = p[0]-bx, bpy = p[1]-by, bpz = p[2]-bz, d3 = abx*bpx+aby*bpy+abz*bpz, d4 = acx*bpx+acy*bpy+acz*bpz;
    if (d3 >= 0 && d4 <= d3) { qx = bx; qy = by; qz = bz; }
    else {
      const vc = d1*d4 - d3*d2;
      if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); qx = ax + v*abx; qy = ay + v*aby; qz = az + v*abz; }
      else {
        const cpx = p[0]-cx, cpy = p[1]-cy, cpz = p[2]-cz, d5 = abx*cpx+aby*cpy+abz*cpz, d6 = acx*cpx+acy*cpy+acz*cpz;
        if (d6 >= 0 && d5 <= d6) { qx = cx; qy = cy; qz = cz; }
        else {
          const vb = d5*d2 - d1*d6;
          if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); qx = ax + w*acx; qy = ay + w*acy; qz = az + w*acz; }
          else {
            const va = d3*d6 - d5*d4;
            if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); qx = bx + w*(cx-bx); qy = by + w*(cy-by); qz = bz + w*(cz-bz); }
            else { const den = 1 / (va + vb + vc), v = vb * den, w = vc * den; qx = ax + abx*v + acx*w; qy = ay + aby*v + acy*w; qz = az + abz*v + acz*w; }
          }
        }
      }
    }
  }
  out[0] = qx; out[1] = qy; out[2] = qz;
  return (p[0]-qx)**2 + (p[1]-qy)**2 + (p[2]-qz)**2;
}
function rayTri(o, d, T, k) {
  const e1x = T[k+3]-T[k], e1y = T[k+4]-T[k+1], e1z = T[k+5]-T[k+2], e2x = T[k+6]-T[k], e2y = T[k+7]-T[k+1], e2z = T[k+8]-T[k+2];
  const px = d[1]*e2z-d[2]*e2y, py = d[2]*e2x-d[0]*e2z, pz = d[0]*e2y-d[1]*e2x;
  const det = e1x*px+e1y*py+e1z*pz; if (Math.abs(det) < 1e-12) return false;
  const inv = 1 / det, tx = o[0]-T[k], ty = o[1]-T[k+1], tz = o[2]-T[k+2];
  const u = (tx*px+ty*py+tz*pz) * inv; if (u < 0 || u > 1) return false;
  const qx = ty*e1z-tz*e1y, qy = tz*e1x-tx*e1z, qz = tx*e1y-ty*e1x;
  const v = (d[0]*qx+d[1]*qy+d[2]*qz) * inv; if (v < 0 || u + v > 1) return false;
  const t = (e2x*qx+e2y*qy+e2z*qz) * inv;
  return t > 1e-9;
}

export function transformTris(tris, rot, pos) {
  const out = new Float32Array(tris.length);
  for (let i = 0; i < tris.length; i += 3) {
    const x = tris[i], y = tris[i+1], z = tris[i+2];
    out[i] = rot[0]*x + rot[1]*y + rot[2]*z + pos[0]; out[i+1] = rot[3]*x + rot[4]*y + rot[5]*z + pos[1]; out[i+2] = rot[6]*x + rot[7]*y + rot[8]*z + pos[2];
  }
  return out;
}
function samplePoints(tris, maxN) {
  const pts = [], n = tris.length / 9, step = Math.max(1, Math.floor(n / Math.max(1, maxN / 2)));
  for (let t = 0; t < n; t += step) {
    const o = t * 9;
    for (let k = 0; k < 3; k++) pts.push([tris[o+3*k], tris[o+3*k+1], tris[o+3*k+2]]);
    pts.push([(tris[o]+tris[o+3]+tris[o+6])/3, (tris[o+1]+tris[o+4]+tris[o+7])/3, (tris[o+2]+tris[o+5]+tris[o+8])/3]);
  }
  return pts;
}
function bboxOf(tris) {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tris.length; i += 3) for (let a = 0; a < 3; a++) { mn[a] = Math.min(mn[a], tris[i+a]); mx[a] = Math.max(mx[a], tris[i+a]); }
  return [mn, mx];
}
// Signed distance between a placed brick and the reference mesh (both LDU, same frame).
// Positive = gap (nearest brick surface is outside the reference), negative = overlap (inside or intersecting).
// brickTris: brick geometry in its own frame; refGrid: TriGrid of the reference mesh.
export function gapOverlap(brickTris, rot, pos, refGrid, opts = {}) {
  const bt = transformTris(brickTris, rot, pos);
  const brickGrid = new TriGrid(bt);
  const closedRef = opts.closedRef !== false;
  let minSigned = Infinity, minAbs = Infinity, insideCount = 0, samples = 0;
  for (const p of samplePoints(bt, opts.maxSamples || 1500)) {
    const c = refGrid.closest(p); samples++;
    let s = c.d;
    if (c.d < minAbs) minAbs = c.d;
    if (closedRef && c.d > 1e-6) { if (refGrid.inside(p)) { s = -c.d; insideCount++; } }
    else if (c.d <= 1e-6) s = 0;
    if (!closedRef && c.tri >= 0) { const n = refGrid.normal(c.tri); const sg = (p[0]-c.q[0])*n[0] + (p[1]-c.q[1])*n[1] + (p[2]-c.q[2])*n[2]; if (sg < 0) s = -c.d; }
    if (s < minSigned) minSigned = s;
  }
  // reference points that lie inside the brick (reference pokes into the brick)
  const [mn, mx] = bboxOf(bt);
  const rt = refGrid.tris; let refInside = 0;
  const rstep = Math.max(1, Math.floor(rt.length / 9 / 6000));
  for (let t = 0, k = 0; t < rt.length; t += 9 * rstep, k++) {
    for (let j = 0; j < 4; j++) {
      let p;
      if (j < 3) p = [rt[t+3*j], rt[t+3*j+1], rt[t+3*j+2]]; else p = [(rt[t]+rt[t+3]+rt[t+6])/3, (rt[t+1]+rt[t+4]+rt[t+7])/3, (rt[t+2]+rt[t+5]+rt[t+8])/3];
      if (p[0] < mn[0] || p[0] > mx[0] || p[1] < mn[1] || p[1] > mx[1] || p[2] < mn[2] || p[2] > mx[2]) continue;
      const c = brickGrid.closest(p);
      if (c.d < minAbs) minAbs = c.d;
      if (c.d > 1e-6 && brickGrid.inside(p)) { refInside++; if (-c.d < minSigned) minSigned = -c.d; }
    }
  }
  if (minSigned === Infinity) minSigned = minAbs;
  return { signed: minSigned, absMin: minAbs, overlap: minSigned < -1e-4, samples, insideCount, refInside };
}
