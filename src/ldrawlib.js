// BrickFit - LDraw library access + parser.
// Supports both the hosted LDraw library bundles and a local Stud.io / LDraw library folder.
import { gunzipSync } from 'fflate';

const LIB_CACHE_NAME = 'brickfit-ldraw-v1';

async function fetchCachedBytes(url, immutable) {
  if (immutable && typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(LIB_CACHE_NAME);
      const hit = await cache.match(url);
      if (hit && hit.ok) return new Uint8Array(await hit.arrayBuffer());
      const res = await fetch(url, { cache: 'force-cache' });
      if (!res.ok) throw new Error('HTTP ' + res.status + ' for ' + url);
      try { await cache.put(url, res.clone()); } catch (e) {}
      return new Uint8Array(await res.arrayBuffer());
    } catch (e) {
      // fall through to plain fetch if Cache API fails (e.g. opaque/quota)
    }
  }
  const res = await fetch(url, immutable ? { cache: 'force-cache' } : { cache: 'no-cache' });
  if (!res.ok) throw new Error('HTTP ' + res.status + ' for ' + url);
  return new Uint8Array(await res.arrayBuffer());
}

async function fetchJsonGz(url, immutable = true) {
  const bytes = await fetchCachedBytes(url, immutable);
  const raw = (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) ? gunzipSync(bytes) : bytes;
  return JSON.parse(new TextDecoder().decode(raw));
}

export async function fetchHostedLatest(base = 'library') {
  const res = await fetch(base.replace(/\/+$/, '') + '/latest.json', { cache: 'no-cache' });
  if (!res.ok) throw new Error('HTTP ' + res.status + ' loading library/latest.json');
  return await res.json();
}

export class HostedSource {
  constructor(baseUrl, info, tag) {
    this.kind = 'hosted';
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.info = info || {};
    this.release = (info && info.release) || 'unknown';
    this.tag = tag || 'official';
    this.label = 'Hosted LDraw ' + this.release;
    this.manifest = null;
    this.manifestPromise = null;
    this.bundleCache = new Map();
    this.bundleInflight = new Map();
    this.indexCache = null;
  }
  async ensureManifest() {
    if (this.manifest) return this.manifest;
    if (!this.manifestPromise) this.manifestPromise = fetchJsonGz(this.baseUrl + '/manifest.json.gz', true).then(m => (this.manifest = m));
    return this.manifestPromise;
  }
  async loadIndex() {
    if (this.indexCache) return this.indexCache;
    const data = await fetchJsonGz(this.baseUrl + '/index.json.gz', true);
    const dir = this.tag === 'unofficial' ? 'UnOfficial/parts' : 'parts';
    const out = [];
    for (const r of data.rows || []) {
      out.push({ file: r[0], desc: r[1] || '', cat: r[2] || '', kw: r[3] || '', firstDate: r[4] || '', dir, tag: this.tag });
    }
    this.indexCache = out;
    return out;
  }
  async loadBundle(bi) {
    if (this.bundleCache.has(bi)) return this.bundleCache.get(bi);
    if (this.bundleInflight.has(bi)) return this.bundleInflight.get(bi);
    const m = await this.ensureManifest();
    const bfile = m.bundles[bi];
    const p = fetchJsonGz(this.baseUrl + '/bundles/' + bfile, true).then(obj => {
      this.bundleCache.set(bi, obj);
      this.bundleInflight.delete(bi);
      return obj;
    }, err => { this.bundleInflight.delete(bi); throw err; });
    this.bundleInflight.set(bi, p);
    return p;
  }
  async listDir() { return []; }
  async getFile(path) {
    const m = await this.ensureManifest();
    const key = normPath(path);
    const bi = m.files[key];
    if (bi === undefined) return null;
    const bundle = await this.loadBundle(bi);
    const text = bundle[key];
    if (text === undefined) return null;
    return { text: async () => text, slice: (a, b) => ({ text: async () => text.slice(a, b) }) };
  }
}


export const normPath = (p) => String(p).replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();

// ---------- library sources ----------
// A source exposes: listDir(path) -> [{name, dir}], getFile(path) -> File|Blob|null. Paths are relative to the library root.
export class HandleSource {
  constructor(handle, label) { this.handle = handle; this.label = label || handle.name; this.kind = 'handle'; this.dirs = new Map(); }
  async dirHandle(path) {
    const key = normPath(path);
    if (this.dirs.has(key)) return this.dirs.get(key);
    let h = this.handle;
    if (key) for (const seg of key.split('/')) {
      let next = null;
      try { next = await h.getDirectoryHandle(seg); } catch (e) {
        for await (const [n, ch] of h.entries()) if (n.toLowerCase() === seg && ch.kind === 'directory') { next = ch; break; }
      }
      if (!next) { this.dirs.set(key, null); return null; }
      h = next;
    }
    this.dirs.set(key, h); return h;
  }
  async listDir(path) {
    const h = await this.dirHandle(path); if (!h) return [];
    const out = []; for await (const [n, ch] of h.entries()) out.push({ name: n, dir: ch.kind === 'directory', handle: ch });
    return out;
  }
  async getFile(path) {
    const key = normPath(path), i = key.lastIndexOf('/'), dir = i < 0 ? '' : key.slice(0, i), base = i < 0 ? key : key.slice(i + 1);
    const h = await this.dirHandle(dir); if (!h) return null;
    try { return await (await h.getFileHandle(base)).getFile(); } catch (e) {}
    for await (const [n, ch] of h.entries()) if (n.toLowerCase() === base && ch.kind === 'file') return await ch.getFile();
    return null;
  }
}
export class FileListSource {
  // files: iterable of File with webkitRelativePath (or a "path" property)
  constructor(files, label) {
    this.kind = 'files'; this.map = new Map(); this.children = new Map(); this.label = label || 'folder';
    const arr = [...files];
    // strip the picked folder's own name
    let strip = 1;
    const first = arr[0] && (arr[0].webkitRelativePath || arr[0].path || '');
    this.label = first.split('/')[0] || this.label;
    for (const f of arr) {
      const rel = normPath(f.webkitRelativePath || f.path || f.name);
      const parts = rel.split('/');
      const p = parts.slice(strip).join('/');
      if (!p) continue;
      this.map.set(p, f);
      // register directories
      const segs = p.split('/');
      for (let i = 0; i < segs.length; i++) {
        const parent = segs.slice(0, i).join('/'), name = segs[i], isDir = i < segs.length - 1;
        if (!this.children.has(parent)) this.children.set(parent, new Map());
        const m = this.children.get(parent);
        if (!m.has(name)) m.set(name, isDir);
      }
    }
  }
  async listDir(path) { const m = this.children.get(normPath(path)); return m ? [...m].map(([name, dir]) => ({ name, dir })) : []; }
  async getFile(path) { return this.map.get(normPath(path)) || null; }
}
// If the user picked a parent of the ldraw folder (e.g. "Studio 2.0"), descend into ldraw/.
export async function locateRoot(src) {
  const top = await src.listDir('');
  if (top.some(e => e.dir && e.name.toLowerCase() === 'parts')) return { src, prefix: '' };
  const ld = top.find(e => e.dir && e.name.toLowerCase() === 'ldraw');
  if (ld) {
    const sub = await src.listDir('ldraw');
    if (sub.some(e => e.dir && e.name.toLowerCase() === 'parts')) return { src, prefix: 'ldraw/' };
  }
  return null;
}

// ---------- library ----------
export class Library {
  constructor() { this.sources = []; this.index = []; this.hires = false; this.fileCache = new Map(); this.parsed = new Map(); this.colors = null; this.resolveCache = new Map(); }
  get ready() { return this.sources.length > 0; }
  addSource(src, prefix, role) { this.sources.push({ src, prefix: prefix || '', role: role || 'library' }); this.fileCache.clear(); this.parsed.clear(); this.resolveCache.clear(); }
  clear() { this.sources = []; this.index = []; this.fileCache.clear(); this.parsed.clear(); this.resolveCache.clear(); this.colors = null; }
  async file(srcIdx, path) {
    const key = srcIdx + '|' + normPath(path);
    if (this.fileCache.has(key)) return this.fileCache.get(key);
    const s = this.sources[srcIdx];
    const f = await s.src.getFile(s.prefix + path);
    this.fileCache.set(key, f || null);
    return f || null;
  }
  // Index top-level .dat files of parts folders; only the first bytes of each file are read.
  async buildIndex(progress) {
    const out = [];
    const folders = [];
    for (let i = 0; i < this.sources.length; i++) {
      const s = this.sources[i];
      if (s.src && s.src.kind === 'hosted') {
        const rows = await s.src.loadIndex();
        for (const r of rows) out.push({ ...r, src: i });
        continue;
      }
      if (s.role === 'custom') { folders.push([i, '', 'custom']); continue; }
      for (const [d, tag] of [['parts', 'official'], ['UnOfficial/parts', 'unofficial'], ['LEGO', 'lego']]) {
        const l = await s.src.listDir(s.prefix + d);
        if (l.length) folders.push([i, d, tag, l]);
      }
      // a plain parts folder picked directly (custom parts folder chosen as the library)
      if (!folders.some(f => f[0] === i)) folders.push([i, '', 'custom']);
    }
    let total = 0;
    for (const f of folders) { f[3] = f[3] || await this.sources[f[0]].src.listDir(this.sources[f[0]].prefix + f[1]); f[3] = f[3].filter(e => !e.dir && /\.(dat|ldr)$/i.test(e.name)); total += f[3].length; }
    let done = 0;
    for (const [i, d, tag, list] of folders) {
      const batch = 64;
      for (let b = 0; b < list.length; b += batch) {
        const chunk = list.slice(b, b + batch);
        const res = await Promise.all(chunk.map(async (e) => {
          let file = null;
          if (e.handle) { try { file = await e.handle.getFile(); } catch (x) {} }
          if (!file) file = await this.file(i, (d ? d + '/' : '') + e.name);
          let desc = '';
          if (file) {
            const txt = await file.slice(0, 512).text();
            const line = txt.split(/\r?\n/).find(l => l.trim().length);
            desc = line ? line.replace(/^\s*0\s?/, '').trim() : '';
          }
          return { file: e.name.toLowerCase(), desc, src: i, dir: d, tag };
        }));
        out.push(...res); done += chunk.length;
        if (progress) progress(done, total);
      }
    }
    this.index = out;
    return out;
  }
  async loadColors() {
    for (let i = 0; i < this.sources.length; i++) {
      const f = await this.file(i, 'LDConfig.ldr');
      if (f) { this.colors = parseLDConfig(await f.text()); return this.colors; }
    }
    this.colors = parseLDConfig('');
    return this.colors;
  }
  // Resolve a subfile reference to {srcIdx, path}. Order: parts, UnOfficial/parts, LEGO, root; primitives p/ with resolution folders.
  candidates(ref) {
    const r = normPath(ref);
    const name = /\.(dat|ldr|mpd)$/.test(r) ? r : r + '.dat';
    const hi = this.hires;
    const prim = (sub) => hi ? ['p/48/' + sub, 'p/' + sub, 'p/8/' + sub, 'p/4/' + sub] : ['p/8/' + sub, 'p/' + sub, 'p/48/' + sub, 'p/4/' + sub];
    const primU = (sub) => hi ? ['UnOfficial/p/48/' + sub, 'UnOfficial/p/' + sub, 'UnOfficial/p/8/' + sub] : ['UnOfficial/p/8/' + sub, 'UnOfficial/p/' + sub, 'UnOfficial/p/48/' + sub];
    if (name.startsWith('s/')) return ['parts/' + name, 'UnOfficial/parts/' + name];
    if (/^(48|8|4)\//.test(name)) { const [res, sub] = [name.slice(0, name.indexOf('/')), name.slice(name.indexOf('/') + 1)]; return ['p/' + res + '/' + sub, 'UnOfficial/p/' + res + '/' + sub, 'p/' + sub]; }
    if (name.includes('/')) return [name, 'parts/' + name, 'UnOfficial/' + name];
    return ['parts/' + name, 'parts/s/' + name, 'UnOfficial/parts/' + name, 'UnOfficial/parts/s/' + name, ...prim(name), ...primU(name), 'LEGO/' + name, name, 'models/' + name, 'UnOfficial/' + name];
  }
  async resolve(ref) {
    const key = normPath(ref) + '|' + (this.hires ? 'h' : 'l');
    if (this.resolveCache.has(key)) return this.resolveCache.get(key);
    let found = null;
    outer: for (const c of this.candidates(ref)) for (let i = 0; i < this.sources.length; i++) {
      const f = await this.file(i, c);
      if (f) { found = { srcIdx: i, path: c, file: f }; break outer; }
    }
    this.resolveCache.set(key, found);
    return found;
  }
  async parsedFile(ref) {
    const r = await this.resolve(ref);
    if (!r) return null;
    const key = r.srcIdx + '|' + r.path;
    if (this.parsed.has(key)) return this.parsed.get(key);
    const p = parseLDraw(await r.file.text());
    p.path = r.path;
    this.parsed.set(key, p);
    return p;
  }
}

export function parseLDConfig(text) {
  const cols = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^0\s+!COLOUR\s+(\S+)\s+CODE\s+(\d+)\s+VALUE\s+#([0-9A-Fa-f]{6})\s+EDGE\s+(#[0-9A-Fa-f]{6}|\d+)(.*)$/);
    if (!m) continue;
    const rest = m[5] || '';
    const a = rest.match(/ALPHA\s+(\d+)/);
    cols.set(+m[2], { code: +m[2], name: m[1].replace(/_/g, ' '), hex: '#' + m[3].toLowerCase(), alpha: a ? +a[1] / 255 : 1, chrome: /CHROME|METAL/.test(rest) });
  }
  if (!cols.has(16)) cols.set(16, { code: 16, name: 'Main colour', hex: '#ffff80', alpha: 1 });
  if (!cols.has(24)) cols.set(24, { code: 24, name: 'Edge colour', hex: '#333333', alpha: 1 });
  if (cols.size <= 2) { // fallback palette if the library has no LDConfig.ldr
    const fb = [[0, 'Black', '#05131d'], [1, 'Blue', '#0055bf'], [2, 'Green', '#257a3e'], [4, 'Red', '#c91a09'], [7, 'Light grey', '#9ba19d'], [14, 'Yellow', '#f2cd37'], [15, 'White', '#ffffff'], [71, 'Light bluish grey', '#a0a5a9'], [72, 'Dark bluish grey', '#6c6e68']];
    for (const [c, n, h] of fb) cols.set(c, { code: c, name: n, hex: h, alpha: 1 });
  }
  return cols;
}

// ---------- parser ----------
// Parsed file: { desc, bfc: 'CCW'|'CW'|null, cmds: [ {op:'ref', color, m:[12], ref, invert} | {op:'tri', color, v:[9]} | {op:'line', color, v:[6]} ] }
export function parseLDraw(text) {
  const cmds = []; let desc = '', bfc = null, invertNext = false, seenGeom = false, first = true;
  for (let raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^\uFEFF/, '').trim();
    if (!line) continue;
    const t = line.split(/\s+/);
    if (first) { if (t[0] === '0') desc = t.slice(1).join(' '); first = false; }
    if (t[0] === '0') {
      if (t[1] === 'BFC' || (t[1] && t[1].toUpperCase() === 'BFC')) {
        const opts = t.slice(2).map(s => s.toUpperCase());
        if (opts.includes('INVERTNEXT')) invertNext = true;
        if (!seenGeom) { if (opts.includes('CW')) bfc = 'CW'; else if (opts.includes('CCW')) bfc = 'CCW'; }
        else { if (opts.includes('CW')) bfc = 'CW'; else if (opts.includes('CCW')) bfc = 'CCW'; }
      }
      continue;
    }
    const n = t.map(Number);
    if (t[0] === '1' && t.length >= 15) {
      const m = [n[5], n[6], n[7], n[2], n[8], n[9], n[10], n[3], n[11], n[12], n[13], n[4]];   // [a b c x; d e f y; g h i z]
      cmds.push({ op: 'ref', color: t[1], m, ref: t.slice(14).join(' '), invert: invertNext });
      invertNext = false; seenGeom = true;
    } else if (t[0] === '2' && t.length >= 8) { cmds.push({ op: 'line', color: t[1], v: n.slice(2, 8) }); invertNext = false; }
    else if (t[0] === '3' && t.length >= 11) { cmds.push({ op: 'tri', color: t[1], v: n.slice(2, 11) }); invertNext = false; seenGeom = true; }
    else if (t[0] === '4' && t.length >= 14) { const v = n.slice(2, 14); cmds.push({ op: 'tri', color: t[1], v: v.slice(0, 9) }); cmds.push({ op: 'tri', color: t[1], v: [v[0], v[1], v[2], v[6], v[7], v[8], v[9], v[10], v[11]] }); invertNext = false; seenGeom = true; }
    else if (t[0] === '5') { invertNext = false; }
  }
  return { desc, bfc, cmds };
}

// 3x4 affine multiply: A then... compose parent * child (apply child first)
export function mul34(A, B) {
  const R = new Array(12);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) R[4*i+j] = A[4*i]*B[j] + A[4*i+1]*B[4+j] + A[4*i+2]*B[8+j];
    R[4*i+3] = A[4*i]*B[3] + A[4*i+1]*B[7] + A[4*i+2]*B[11] + A[4*i+3];
  }
  return R;
}
export const IDENT34 = [1,0,0,0, 0,1,0,0, 0,0,1,0];
export function det34(m) { return m[0]*(m[5]*m[10]-m[6]*m[9]) - m[1]*(m[4]*m[10]-m[6]*m[8]) + m[2]*(m[4]*m[9]-m[5]*m[8]); }
const ap = (m, v, o, out) => { out[0] = m[0]*v[o]+m[1]*v[o+1]+m[2]*v[o+2]+m[3]; out[1] = m[4]*v[o]+m[5]*v[o+1]+m[6]*v[o+2]+m[7]; out[2] = m[8]*v[o]+m[9]*v[o+1]+m[10]*v[o+2]+m[11]; };

// Flatten a part into triangles and lines in the part's own LDraw coordinates.
// Returns { tris: Float32Array (9 per tri), triColor: Int32Array (resolved colour codes), lines: Float32Array, lineColor, missing: [refs], desc }
export async function flattenPart(lib, ref, opts = {}) {
  const tris = [], triColor = [], lines = [], lineColor = [], missing = new Set();
  const directHex = {};
  const maxDepth = 40;
  let rootDesc = '';
  function resolveColor(c, cur) {
    if (c === '16') return cur.main;
    if (c === '24') return cur.edge;
    if (/^0x2/i.test(c)) { const hex = '#' + c.slice(-6).toLowerCase(); const code = -(Object.keys(directHex).length + 1); directHex[hex] = directHex[hex] || code; return directHex[hex]; }
    const n = parseInt(c, 10); return isNaN(n) ? cur.main : n;
  }
  async function walk(parsed, m, cur, invert, depth, stack) {
    if (depth > maxDepth) return;
    const fileCW = parsed.bfc === 'CW';
    const tmp = [0, 0, 0];
    for (const c of parsed.cmds) {
      if (c.op === 'ref') {
        const key = normPath(c.ref);
        if (stack.includes(key)) continue;
        const sub = lib.inline && lib.inline.get(key) || await lib.parsedFile(c.ref);
        if (!sub) { missing.add(c.ref); continue; }
        const child = mul34(m, c.m);
        const col = resolveColor(c.color, cur);
        const ccur = { main: col, edge: (c.color === '16' || c.color === '24') ? cur.edge : col };
        let cinv = invert; if (c.invert) cinv = !cinv; if (det34(c.m) < 0) cinv = !cinv;
        await walk(sub, child, ccur, cinv, depth + 1, stack.concat(key));
      } else if (c.op === 'tri') {
        let v = c.v;
        const flip = invert !== fileCW;
        const order = flip ? [0, 6, 3] : [0, 3, 6];
        for (const o of order) { ap(m, v, o, tmp); tris.push(tmp[0], tmp[1], tmp[2]); }
        triColor.push(resolveColor(c.color, cur));
      } else if (c.op === 'line') {
        for (const o of [0, 3]) { ap(m, c.v, o, tmp); lines.push(tmp[0], tmp[1], tmp[2]); }
        lineColor.push(resolveColor(c.color, cur));
      }
    }
  }
  const root = lib.inline && lib.inline.get(normPath(ref)) || await lib.parsedFile(ref);
  if (!root) return null;
  rootDesc = root.desc;
  const main = opts.color === undefined ? 16 : opts.color;
  await walk(root, IDENT34, { main, edge: 24 }, false, 0, [normPath(ref)]);
  return { tris: new Float32Array(tris), triColor: new Int32Array(triColor), lines: new Float32Array(lines), lineColor: new Int32Array(lineColor), missing: [...missing], desc: rootDesc, directHex };
}

// ---------- .ldr / .mpd models ----------
// Parse a model file into its blocks; returns [{ name, lines: [raw lines] }]
export function splitMpd(text) {
  const blocks = []; let cur = { name: '', lines: [] }; blocks.push(cur);
  for (const raw of text.split(/\r?\n/)) {
    const t = raw.trim().split(/\s+/);
    if (t[0] === '0' && t[1] && t[1].toUpperCase() === 'FILE') { cur = { name: t.slice(2).join(' ').trim(), lines: [] }; blocks.push(cur); continue; }
    if (t[0] === '0' && t[1] && /^(NOFILE|ENDFILE)$/i.test(t[1])) continue;
    cur.lines.push(raw);
  }
  return blocks.filter(b => b.lines.some(l => l.trim()) || b.name);
}
// Collect placed library parts from an .ldr/.mpd. Embedded blocks (custom parts defined in the file) are returned separately.
// Result placements: { ref, color, m: [12] }
export async function importModel(lib, text) {
  const blocks = splitMpd(text);
  const inline = new Map();
  for (const b of blocks) if (b.name) inline.set(normPath(b.name), parseLDraw(b.lines.join('\n')));
  const main = blocks[0];
  const placed = [], embedded = [], missing = [];
  async function walk(lines, m, color, depth) {
    if (depth > 30) return;
    let invertNext = false;
    for (const raw of lines) {
      const t = raw.trim().split(/\s+/);
      if (t[0] !== '1' || t.length < 15) continue;
      const q = t.slice(2, 14).map(Number), lm = [q[3], q[4], q[5], q[0], q[6], q[7], q[8], q[1], q[9], q[10], q[11], q[2]], ref = t.slice(14).join(' '), key = normPath(ref);
      const col = t[1] === '16' || t[1] === '24' ? color : (/^\d+$/.test(t[1]) ? +t[1] : color);
      const mm = mul34(m, lm);
      if (inline.has(key)) {
        const sub = inline.get(key);
        // a submodel that itself places parts is expanded; a custom part (triangles only) is treated as embedded geometry
        if (sub.cmds.some(c => c.op === 'ref')) { await walk(blocks.find(b => normPath(b.name) === key).lines, mm, col, depth + 1); }
        else { embedded.push({ ref, color: col, m: mm }); }
        continue;
      }
      const r = lib.ready ? await lib.resolve(ref) : null;
      if (!r) { missing.push(ref); continue; }
      if (/^models\//.test(r.path)) { const sub = await lib.parsedFile(ref); await walk((await r.file.text()).split(/\r?\n/), mm, col, depth + 1); continue; }
      placed.push({ ref: key.split('/').pop(), color: col, m: mm });
    }
  }
  await walk(main.lines, IDENT34, 16, 0);
  return { placed, embedded, missing, inline };
}

export function formatNum(v) { if (Math.abs(v) < 1e-6) return '0'; const s = v.toFixed(4).replace(/0+$/, '').replace(/\.$/, ''); return s === '-0' ? '0' : s; }
export function exportLdr(bricks, opts = {}) {
  const L = ['0 ' + (opts.title || 'Reference bricks'), '0 Name: ' + (opts.name || 'reference_bricks.ldr'), '0 Author: BrickFit', '0 // Reference bricks placed in BrickFit. Coordinates: LDU, -Y up, same frame as the exported custom part.'];
  const custom = opts.customParts || [];
  for (const c of custom) L.push('1 16 0 0 0 1 0 0 0 1 0 0 0 1 ' + c.name);
  for (const b of bricks) L.push('1 ' + b.color + ' ' + b.pos.map(formatNum).join(' ') + ' ' + b.rot.map(formatNum).join(' ') + ' ' + b.file);
  if (custom.length && opts.embed !== false) {
    L.push('0 NOFILE');
    for (const c of custom) { L.push('0 FILE ' + c.name); L.push(c.text.replace(/\s+$/, '')); L.push('0 NOFILE'); }
  }
  return L.join('\r\n') + '\r\n';
}

// ---------- categories (description keywords) ----------
export const CATEGORIES = [
  ['round', 'round plates/bricks/tiles', d => /\b(plate|brick|tile)s?\b/.test(d) && /\bround\b/.test(d) && !/corner/.test(d)],
  ['dish', 'dishes', d => /\bdish/.test(d)],
  ['cone', 'cones', d => /\bcone/.test(d)],
  ['cylinder', 'cylinders', d => /\bcylinder/.test(d)],
  ['quarter', 'quarter-circle / macaroni', d => /macaroni|corner round|quarter (circle|disc|ring)|round corner/.test(d)],
  ['curvedslope', 'curved slopes', d => /slope/.test(d) && /curved/.test(d)],
  ['wedge', 'wedges', d => /\bwedge/.test(d)],
  ['bracket', 'brackets / SNOT', d => /bracket|\bsnot\b|headlight/.test(d)],
];
export function searchIndex(index, query, cats) {
  const q = String(query || '').trim().toLowerCase();
  const terms = q ? q.split(/\s+/) : [];
  const rules = CATEGORIES.filter(c => cats && cats.has(c[0]));
  const out = [];
  for (const e of index) {
    const d = e.desc.toLowerCase();
    const extra = ((e.cat || '') + ' ' + (e.kw || '')).toLowerCase();
    if (terms.length && !terms.every(t => e.file.includes(t) || d.includes(t) || extra.includes(t))) continue;
    if (rules.length && !rules.some(r => r[2](d))) continue;
    out.push(e);
  }
  // exact file-number matches first
  if (q) out.sort((a, b) => (b.file.replace(/\.dat$/, '') === q) - (a.file.replace(/\.dat$/, '') === q) || a.file.localeCompare(b.file));
  return out;
}
