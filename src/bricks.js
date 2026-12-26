// BrickFit - "Add reference bricks" panel and 3D placement.
import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import * as L from './ldrawlib.js';
import * as G from './bricksgeom.js';

export function initBricks(ctx) {
  const { $, S, scene, camera, renderer, controls, render, status } = ctx;
  const B = {
    lib: new L.Library(), bricks: [], sel: -1, nextId: 1, cats: new Set(), results: [], shown: 0,
    geomCache: new Map(), group: new THREE.Group(), snapXZ: 10, snapY: 8, snapRot: 90, mode: 'translate', space: 'world',
    brickOpacity: 1, refOpacity: 1, refGrid: null, refKey: '', gap: null, handles: {},
  };
  window.BRF.bricks = B;
  scene.add(B.group);
  const tc = new TransformControls(camera, renderer.domElement);
  const tcHelper = tc.getHelper ? tc.getHelper() : tc;
  scene.add(tcHelper);
  tc.setSize(0.8);
  B.tc = tc;
  // ---- gizmo appearance: thin semi-transparent handles, pickers always invisible ----
  B.handlesHidden = false; B.gizmoSize = 0.8;
  function styleGizmo() {
    const helper = tc.getHelper();
    const gizmo = helper.children.find(o => o.isTransformControlsGizmo);
    if (!gizmo) return;
    B.gizmoObj = gizmo;
    for (const mode of ['translate', 'rotate', 'scale']) {
      for (const hnd of gizmo.picker[mode].children) { hnd.material.opacity = 0; hnd.material.transparent = true; hnd.material.depthWrite = false; hnd.material.colorWrite = false; }
      for (const hnd of gizmo.gizmo[mode].children) {
        const m = hnd.material;
        m.transparent = true; m.depthWrite = false;
        if (mode === 'rotate') {
          if (hnd.name === 'XYZE') { m.opacity = 0.28; }
          else if (hnd.name === 'E') { m.opacity = 0.35; }
          else m.opacity = 0.7;
        } else if (hnd.name === 'XYZ') m.opacity = 0.25;
        else if (['XY', 'YZ', 'XZ'].includes(hnd.name)) m.opacity = 0.35;
        else m.opacity = 0.75;
      }
      for (const hnd of gizmo.helper[mode].children) { hnd.material.transparent = true; hnd.material.opacity = Math.min(hnd.material.opacity, 0.5); }
    }
    // keep the picker groups hidden even if something toggles visibility later
    for (const mode of ['translate', 'rotate', 'scale']) gizmo.picker[mode].visible = false;
  }
  styleGizmo();
  function updateLegend() {
    const el = $('gizmoLegend');
    const b = B.bricks[B.sel];
    if (!b) { el.hidden = true; return; }
    const ax = '<span class="sw2" style="background:#ff4040"></span>X<span class="sw2" style="background:#30d030"></span>Y<span class="sw2" style="background:#4080ff"></span>Z';
    const mode = B.handlesHidden ? 'Handles hidden.' : (B.mode === 'rotate' ? '<b>Rotate</b>: drag a coloured ring to turn the brick around that axis (outer grey ring: free rotation).' : '<b>Move</b>: drag a coloured arrow to move along that axis; drag a small square to move in a plane.');
    el.innerHTML = mode + '<br>Axes:' + ax + ' (same colours as the axis lines at the origin).<br><span class="k">W</span> move <span class="k">E</span> rotate <span class="k">H</span> hide/show handles <span class="k">Esc</span> deselect' + (markersShown() ? '<br><span class="sw2" style="background:#3399ff"></span>blue socket ring + downward arrow = anti-stud connection of the reference model (red cylinder = stud; faint = behind the model)' : '');
    el.hidden = false;
  }
  function markersShown() { const m = $('showMarkers'); return !!(m && m.checked && S.conn && Object.values(S.conn).some(a => a && a.length)); }
  function applyHandleVisibility() {
    tc.enabled = !B.handlesHidden;
    tc.getHelper().visible = !B.handlesHidden && B.sel >= 0;
    $('gizmoHide').classList.toggle('active', B.handlesHidden);
    $('gizmoHide').textContent = B.handlesHidden ? 'Show handles (H)' : 'Hide handles (H)';
  }
  function setHandlesHidden(v) { B.handlesHidden = v; applyHandleVisibility(); attachGizmo(); updateLegend(); render(); }
  $('gizmoHide').onclick = () => setHandlesHidden(!B.handlesHidden);
  $('gizmoSize').oninput = () => { B.gizmoSize = +$('gizmoSize').value || 0.8; tc.setSize(B.gizmoSize); $('gizmoSizeV').textContent = B.gizmoSize.toFixed(2); render(); };
  if ($('showMarkers')) $('showMarkers').addEventListener('change', () => setTimeout(updateLegend, 0));

  const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const f1 = (v) => (Math.abs(v) < 5e-4 ? 0 : v).toFixed(2);

  // ---------------- persistence (session + saved scene file) ----------------
  function persist() {
    try { sessionStorage.setItem('brf_bricks_v2', JSON.stringify(B.bricks.map(b => ({ file: b.file, desc: b.desc, color: b.color, pos: b.pos, rot: b.rot })))); } catch (e) {}
  }
  async function restore() {
    try {
      const t = sessionStorage.getItem('brf_bricks_v2'); if (!t) return;
      const arr = JSON.parse(t);
      for (const b of arr) B.bricks.push({ id: B.nextId++, file: b.file, desc: b.desc || '', color: b.color, pos: b.pos, rot: b.rot, geom: null, obj: null });
    } catch (e) {}
  }
  async function idb(mode, fn) {
    return new Promise((res) => {
      try {
        const r = indexedDB.open('brf', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        r.onsuccess = () => { try { const tx = r.result.transaction('kv', mode); const q = fn(tx.objectStore('kv')); q.onsuccess = () => res(q.result); q.onerror = () => res(null); } catch (e) { res(null); } };
        r.onerror = () => res(null);
      } catch (e) { res(null); }
    });
  }

  // ---------------- library ----------------
  function libInfo(t, bad) { $('libInfo').innerHTML = bad ? '<span class="w">' + esc(t) + '</span>' : t; }
  async function useSource(src, role) {
    const root = await L.locateRoot(src);
    let s = src, prefix = '';
    if (root) { s = root.src; prefix = root.prefix; }
    else if (role !== 'custom') {
      // maybe the user picked the parts folder itself
      const top = await src.listDir('');
      if (top.some(e => !e.dir && /\.dat$/i.test(e.name))) { role = 'custom'; }
      else { libInfo('No parts/ folder found in "' + src.label + '". Pick the ldraw folder.', true); return false; }
    }
    if (role === 'library') { B.lib.clear(); B.geomCache.clear(); }
    B.lib.addSource(s, prefix, role);
    const t0 = performance.now();
    libInfo('Indexing parts...');
    await B.lib.buildIndex((d, n) => { $('libProgress').hidden = false; $('libProgress').value = n ? d / n : 0; libInfo('Indexing parts... ' + d.toLocaleString() + ' / ' + n.toLocaleString()); });
    $('libProgress').hidden = true;
    await B.lib.loadColors();
    fillColors();
    const byTag = {};
    for (const e of B.lib.index) byTag[e.tag] = (byTag[e.tag] || 0) + 1;
    refreshIndexMap();
    B.hostedActive = false;
    if (isHosted && $('useHostedLib')) $('useHostedLib').hidden = false;
    B.indexMs = performance.now() - t0;
    libInfo('Library: <b>' + esc(B.lib.sources.map(x => x.src.label).join(' + ')) + '</b><br>' + B.lib.index.length.toLocaleString() + ' parts indexed (' +
      Object.entries(byTag).map(([k, v]) => v.toLocaleString() + ' ' + k).join(', ') + ') in ' + (B.indexMs / 1000).toFixed(1) + ' s. Colours: ' + B.lib.colors.size + '.');
    $('libTools').hidden = false;
    doSearch();
    await rebuildAll();
    return true;
  }
  B.useSource = useSource;

  // ---------------- hosted library & Stud.io baseline compatibility ----------------
  const isHosted = !!document.querySelector('meta[name="brickfit-hosted"]');
  B.isHosted = isHosted;
  B.hostedLatest = null;
  B.hostedActive = false;
  B.indexByFile = new Map();

  function refreshIndexMap() {
    B.indexByFile.clear();
    for (const e of B.lib.index) {
      if (!B.indexByFile.has(e.file)) B.indexByFile.set(e.file, e);
    }
  }
  function studioBaseline() {
    const el = $('studioBaseline');
    return el ? el.value : '';
  }
  function compatFor(b) {
    if (!b) return null;
    const ent = B.indexByFile.get(b.file);
    if (!ent) return null;
    if (ent.tag === 'unofficial') return { kind: 'unofficial', msg: b.file + ' is an unofficial LDraw Parts Tracker part and may not exist in Stud.io or may still change.' };
    const base = studioBaseline();
    if (base && ent.firstDate && ent.firstDate > base) {
      return { kind: 'newer', firstDate: ent.firstDate, msg: b.file + ' was first released in LDraw on ' + ent.firstDate + ' (newer than your Stud.io baseline ' + base + ') and may not be in older Stud.io versions.' };
    }
    return null;
  }
  B.compatFor = compatFor;
  function updateCompatWarn() {
    const el = $('brickCompatWarn');
    if (!el) return;
    const b = B.bricks[B.sel];
    const c = compatFor(b);
    if (c) { el.innerHTML = '<span class="w">' + esc(c.msg) + '</span>'; el.hidden = false; }
    else { el.hidden = true; el.textContent = ''; }
  }
  if ($('studioBaseline')) {
    try { const saved = localStorage.getItem('brickfit_studio_baseline'); if (saved) $('studioBaseline').value = saved; } catch (e) {}
    $('studioBaseline').addEventListener('change', () => {
      try { localStorage.setItem('brickfit_studio_baseline', $('studioBaseline').value); } catch (e) {}
      renderList(); updateCompatWarn();
    });
  }

  async function useHostedLibrary(opts = {}) {
    try {
      libInfo('Loading hosted LDraw library...');
      const latest = B.hostedLatest || await L.fetchHostedLatest('library');
      B.hostedLatest = latest;
      if (!latest || !latest.official) { libInfo('Hosted library manifest has no official release.', true); return false; }
      const wantUnf = opts.unofficial !== undefined ? !!opts.unofficial : !!($('includeUnofficial') && $('includeUnofficial').checked);
      if ($('hostedControls')) $('hostedControls').hidden = false;
      if ($('unofficialWrap')) $('unofficialWrap').hidden = !latest.unofficial;
      if ($('useHostedLib')) $('useHostedLib').hidden = true;

      B.lib.clear(); B.geomCache.clear();
      const offSrc = new L.HostedSource('library/' + latest.official.path, latest.official, 'official');
      B.lib.addSource(offSrc, '', 'library');
      if (wantUnf && latest.unofficial) {
        const unfSrc = new L.HostedSource('library/' + latest.unofficial.path, latest.unofficial, 'unofficial');
        B.lib.addSource(unfSrc, '', 'library');
      }
      const t0 = performance.now();
      await B.lib.buildIndex();
      refreshIndexMap();
      await B.lib.loadColors();
      fillColors();
      B.indexMs = performance.now() - t0;
      B.hostedActive = true;
      const relLabel = 'official <b>' + esc(latest.official.release) + '</b>' + (wantUnf && latest.unofficial ? ' + unofficial <b>' + esc(latest.unofficial.release) + '</b>' : '');
      libInfo('Hosted LDraw library: ' + relLabel + '<br>' + B.lib.index.length.toLocaleString() + ' parts indexed in ' + Math.round(B.indexMs) + ' ms. Colours: ' + B.lib.colors.size + '. <a href="credits.html" target="_blank" rel="noopener">LDraw CC BY credits</a>');
      $('libTools').hidden = false;
      doSearch();
      await rebuildAll();
      return true;
    } catch (e) {
      libInfo('Could not load hosted LDraw library (' + esc(e && e.message || String(e)) + '). You can still pick your local Stud.io library below.', true);
      if ($('useHostedLib')) $('useHostedLib').hidden = false;
      return false;
    }
  }
  B.useHostedLibrary = useHostedLibrary;
  if ($('includeUnofficial')) $('includeUnofficial').onchange = () => { if (B.hostedActive || isHosted) useHostedLibrary({ unofficial: $('includeUnofficial').checked }); };
  if ($('useHostedLib')) $('useHostedLib').onclick = () => useHostedLibrary();

  function showPickNote(role, err) {
    const n = $('libPickNote');
    const what = role === 'custom' ? 'custom parts folder' : 'ldraw folder';
    const btn = role === 'custom' ? 'upload custom parts folder instead' : 'Upload folder instead (works with Program Files)';
    const why = err && err.name && err.name !== 'AbortError' ? ' (' + esc(err.name) + (err.message ? ': ' + esc(err.message) : '') + ')' : '';
    n.innerHTML = '<b>The ' + what + ' was not opened.</b>' + why + '<br>' +
      'If you cancelled, just try again. If the browser said the folder <i>contains system files</i>, that is Chrome/Edge blocking folders inside ' +
      '<code>Program Files</code> (and some other protected folders) for this kind of folder picker.<br>' +
      'Two options:<br>1. Click <b>' + btn + '</b> and choose the same folder. This works with Program Files; confirm the browser\'s upload prompt (files are only read locally).<br>' +
      '2. Copy the <code>ldraw</code> folder to e.g. <code>Documents</code> and pick the copy with <b>Use my Stud.io library</b>. This keeps the remember-folder behaviour.';
    n.hidden = false;
  }
  async function pickFolder(role) {
    if (window.showDirectoryPicker) {
      try {
        const h = await window.showDirectoryPicker({ id: 'brf-' + role, mode: 'read' });
        $('libPickNote').hidden = true;
        const ok = await useSource(new L.HandleSource(h), role);
        if (ok) idb('readwrite', st => st.put(h, role));
      } catch (e) {
        // A blocked folder (Program Files) may reject with AbortError, like a plain cancel, so the note is shown after any rejection.
        showPickNote(role, e);
      }
      return;
    }
    $(role === 'custom' ? 'customDirInput' : 'libDirInput').click();
  }
  $('pickLib').onclick = () => pickFolder('library');
  $('uploadLib').onclick = () => { $('libPickNote').hidden = true; $('libDirInput').click(); };
  $('uploadCustomLib').onclick = () => { $('libPickNote').hidden = true; $('customDirInput').click(); };
  $('pickCustomLib').onclick = () => pickFolder('custom');
  for (const [id, role] of [['libDirInput', 'library'], ['customDirInput', 'custom']]) $(id).addEventListener('change', async (e) => {
    const files = [...e.target.files]; e.target.value = '';
    if (files.length) await useSource(new L.FileListSource(files), role);
  });
  $('reopenLib').onclick = async () => {
    const h = await idb('readonly', st => st.get('library'));
    if (!h) { libInfo('No remembered folder.', true); return; }
    try {
      let p = h.queryPermission ? await h.queryPermission({ mode: 'read' }) : 'granted';
      if (p !== 'granted' && h.requestPermission) p = await h.requestPermission({ mode: 'read' });
      if (p !== 'granted') { libInfo('Permission to read the remembered folder was not granted.', true); return; }
      await useSource(new L.HandleSource(h), 'library');
      const c = await idb('readonly', st => st.get('custom'));
      if (c && (!c.queryPermission || (await c.queryPermission({ mode: 'read' })) === 'granted')) await useSource(new L.HandleSource(c), 'custom');
    } catch (e) { libInfo('Could not reopen the remembered folder: ' + e.message, true); }
  };
  $('hires').onchange = async () => { B.lib.hires = $('hires').checked; B.lib.parsed.clear(); B.lib.resolveCache.clear(); B.geomCache.clear(); await rebuildAll(); };

  // ---------------- search ----------------
  const chips = $('chips');
  chips.innerHTML = L.CATEGORIES.map(c => '<button class="chip" data-cat="' + c[0] + '">' + c[1] + '</button>').join('');
  chips.addEventListener('click', (e) => {
    const c = e.target.dataset.cat; if (!c) return;
    if (B.cats.has(c)) B.cats.delete(c); else B.cats.add(c);
    e.target.classList.toggle('active', B.cats.has(c)); doSearch();
  });
  let searchT;
  $('partSearch').addEventListener('input', () => { clearTimeout(searchT); searchT = setTimeout(doSearch, 120); });
  function doSearch() {
    B.results = L.searchIndex(B.lib.index, $('partSearch').value, B.cats);
    B.shown = 0;
    $('partResults').innerHTML = '';
    showMore();
    $('resultInfo').textContent = B.lib.ready ? B.results.length.toLocaleString() + ' matching part(s). Click a part to add it at the origin.' : '';
  }
  function showMore() {
    const next = B.results.slice(B.shown, B.shown + 60);
    const old = $('moreResults'); if (old) old.remove();
    $('partResults').insertAdjacentHTML('beforeend', next.map((e, i) => '<div class="part" data-i="' + (B.shown + i) + '" title="add ' + esc(e.file) + '"><span class="pn">' + esc(e.file.replace(/\.dat$/, '')) + '</span> <span class="pd">' + esc(e.desc) + '</span>' + (e.tag !== 'official' ? ' <span class="hint">' + e.tag + '</span>' : '') + '</div>').join(''));
    B.shown += next.length;
    if (B.shown < B.results.length) $('partResults').insertAdjacentHTML('beforeend', '<button id="moreResults" class="ghost">show more (' + (B.results.length - B.shown) + ')</button>');
  }
  $('partResults').addEventListener('click', async (e) => {
    if (e.target.id === 'moreResults') { showMore(); return; }
    const row = e.target.closest('.part'); if (!row) return;
    const ent = B.results[+row.dataset.i];
    await addBrick(ent.file, { desc: ent.desc });
  });
  B.search = doSearch;

  // ---------------- colours ----------------
  function fillColors() {
    const sel = $('brickColor');
    const cols = [...B.lib.colors.values()].filter(c => c.code !== 16 && c.code !== 24).sort((a, b) => a.code - b.code);
    const cur = sel.value || '7';
    sel.innerHTML = cols.map(c => '<option value="' + c.code + '">' + c.code + ' ' + esc(c.name) + '</option>').join('');
    sel.value = cols.some(c => String(c.code) === cur) ? cur : (cols.some(c => c.code === 7) ? '7' : String(cols[0] ? cols[0].code : 16));
    updateSwatch();
  }
  function colorInfo(code) { return (B.lib.colors && B.lib.colors.get(code)) || { hex: '#b0b6bc', alpha: 1, name: String(code) }; }
  function updateSwatch() { $('colorSwatch').style.background = colorInfo(+$('brickColor').value).hex; }
  $('brickColor').onchange = () => { updateSwatch(); const b = B.bricks[B.sel]; if (b) { b.color = +$('brickColor').value; applyBrickMaterial(b); persist(); renderList(); render(); } };

  // ---------------- geometry ----------------
  async function getGeom(file) {
    const key = file + '|' + (B.lib.hires ? 'h' : 'l');
    if (B.geomCache.has(key)) return B.geomCache.get(key);
    if (!B.lib.ready) return null;
    const flat = await L.flattenPart(B.lib, file, { color: 16 });
    if (!flat) return null;
    const p = makeObjects(flat);
    p.tris = flat.tris; p.desc = flat.desc; p.missing = flat.missing; p.triColor = flat.triColor; p.flat = flat;
    B.geomCache.set(key, p);
    return p;
  }
  B.getGeom = getGeom;
  function makeObjects(flat) {
    const groups = new Map();
    for (let t = 0; t < flat.triColor.length; t++) { const c = flat.triColor[t]; if (!groups.has(c)) groups.set(c, []); const a = groups.get(c); for (let k = 0; k < 9; k++) a.push(flat.tris[9*t+k]); }
    return { groups, lines: flat.lines, lineColor: flat.lineColor, directHex: flat.directHex };
  }
  function material(code, directHex) {
    let hex, alpha = 1;
    if (code < 0) { hex = Object.keys(directHex).find(h => directHex[h] === code) || '#b0b6bc'; }
    else { const c = colorInfo(code); hex = c.hex; alpha = c.alpha; }
    const op = Math.min(B.brickOpacity, alpha);
    return new THREE.MeshStandardMaterial({ color: new THREE.Color(hex), roughness: 0.45, metalness: 0.05, side: THREE.DoubleSide, transparent: op < 1, opacity: op, depthWrite: op >= 1 });
  }
  function groupsFor(geom, color) {
    const key = String(color);
    if (!geom.byColor) geom.byColor = new Map();
    if (geom.byColor.has(key)) return geom.byColor.get(key);
    const flat = geom.flat, groups = new Map();
    for (let t = 0; t < flat.triColor.length; t++) { let c = flat.triColor[t]; if (c === 16) c = color; if (!groups.has(c)) groups.set(c, []); const a = groups.get(c); for (let k = 0; k < 9; k++) a.push(flat.tris[9*t+k]); }
    const lines = [];
    for (let i = 0; i < flat.lineColor.length; i++) { let c = flat.lineColor[i]; if (c === 24 || c === 16) c = 'edge'; lines.push({ c, v: Array.from(flat.lines.slice(6*i, 6*i+6)) }); }
    const r = { groups, lines };
    geom.byColor.set(key, r);
    return r;
  }
  function buildObject(geom, color) {
    const g = new THREE.Group();
    const gg = groupsFor(geom, color);
    for (const [c, arr] of gg.groups) {
      const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3)); bg.computeVertexNormals();
      const m = new THREE.Mesh(bg, material(c, geom.directHex)); m.userData.code = c; g.add(m);
    }
    const byLine = new Map();
    for (const l of gg.lines) { if (!byLine.has(l.c)) byLine.set(l.c, []); byLine.get(l.c).push(...l.v); }
    for (const [c, arr] of byLine) {
      const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
      const hex = c === 'edge' ? '#1a1a1a' : (c < 0 ? (Object.keys(geom.directHex).find(h => geom.directHex[h] === c) || '#1a1a1a') : colorInfo(c).hex);
      const lm = new THREE.LineBasicMaterial({ color: new THREE.Color(hex), transparent: B.brickOpacity < 1, opacity: Math.max(0.25, B.brickOpacity) });
      g.add(new THREE.LineSegments(lg, lm));
    }
    g.userData.color = color;
    return g;
  }
  function applyBrickMaterial(b) {
    if (!b.obj || !b.geom) return;
    if (b.obj.userData.color !== b.color) { // rebuild with the new colour (colour 16 / 24 inheritance depends on it)
      const n = buildObject(b.geom, b.color); n.userData.brickId = b.id;
      B.group.remove(b.obj); b.obj = n; placeObject(b); B.group.add(b.obj);
      if (B.bricks[B.sel] === b) attachGizmo();
      return;
    }
    for (const ch of b.obj.children) {
      if (ch.isLineSegments) { ch.material.opacity = Math.max(0.25, B.brickOpacity); ch.material.transparent = B.brickOpacity < 1; continue; }
      ch.material.dispose(); ch.material = material(ch.userData.code, b.geom.directHex);
    }
  }
  function refreshAllMaterials() { for (const b of B.bricks) { if (!b.obj) continue; for (const ch of b.obj.children) { if (ch.isLineSegments) { ch.material.opacity = Math.max(0.25, B.brickOpacity); ch.material.transparent = B.brickOpacity < 1; } else { ch.material.dispose(); ch.material = material(ch.userData.code, b.geom.directHex); } } } }
  function placeObject(b) {
    if (!b.obj) return;
    const m = new THREE.Matrix4().fromArray(G.ldToWorldElements(b.rot, b.pos));
    m.decompose(b.obj.position, b.obj.quaternion, b.obj.scale);
    b.obj.updateMatrix();
  }
  async function rebuildAll() {
    for (const b of B.bricks) if (b.obj) { B.group.remove(b.obj); b.obj = null; }
    for (const b of B.bricks) {
      b.geom = await getGeom(b.file);
      if (!b.geom) continue;
      if (!b.desc) b.desc = b.geom.desc;
      b.obj = buildObject(b.geom, b.color); b.obj.userData.brickId = b.id; placeObject(b); B.group.add(b.obj);
    }
    attachGizmo(); highlight(); renderList(); updateNumeric(); updateGap(); render();
  }
  B.rebuildAll = rebuildAll;

  async function addBrick(file, o = {}) {
    file = String(file).toLowerCase();
    if (!B.lib.ready) { status('Pick your Stud.io library first.'); return null; }
    const geom = await getGeom(file);
    if (!geom) { status('Part not found in the library: ' + file); return null; }
    const b = { id: B.nextId++, file, desc: o.desc || geom.desc, color: o.color === undefined ? +$('brickColor').value || 7 : o.color, pos: o.pos ? o.pos.slice() : [0, 0, 0], rot: o.rot ? o.rot.slice() : G.IDENT3.slice(), geom, obj: null };
    b.obj = buildObject(geom, b.color); b.obj.userData.brickId = b.id; placeObject(b); B.group.add(b.obj);
    B.bricks.push(b);
    if (!S.items.length) $('empty').hidden = true;
    if (geom.missing.length) status('Added ' + file + ' (missing subfiles: ' + geom.missing.join(', ') + ')'); else status('Added ' + file + ' - ' + b.desc);
    if (o.select !== false) { B.mode = 'translate'; $('gizmoMove').classList.add('active'); $('gizmoRotate').classList.remove('active'); select(B.bricks.length - 1); } else { renderList(); render(); }
    persist();
    return b;
  }
  B.addBrick = addBrick;

  // ---------------- selection / list ----------------
  function select(i) {
    B.sel = i >= 0 && i < B.bricks.length ? i : -1;
    const b = B.bricks[B.sel];
    if (b) $('brickColor').value = String(b.color);
    if (b) placeObject(b);
    updateSwatch(); attachGizmo(); highlight(); renderList(); updateNumeric(); updateGap(); render();
  }
  B.select = select;
  const outlineMat = new THREE.LineBasicMaterial({ color: 0xffd21f, depthTest: true, transparent: true, opacity: 0.95 });
  function updateOutlines() {
    B.bricks.forEach((b, i) => {
      if (!b.obj) return;
      let ol = b.obj.children.find(c => c.userData.selOutline);
      if (i === B.sel && !ol) {
        const pts = [];
        for (const ch of b.obj.children) if (ch.isMesh) { const eg = new THREE.EdgesGeometry(ch.geometry, 25); pts.push(eg); }
        ol = new THREE.Group(); ol.userData.selOutline = true;
        for (const eg of pts) { const ls = new THREE.LineSegments(eg, outlineMat); ls.userData.selOutline = true; ol.add(ls); }
        b.obj.add(ol);
      }
      if (ol) ol.visible = i === B.sel;
    });
  }
  function highlight() {
    B.bricks.forEach((b, i) => { if (!b.obj) return; b.obj.traverse(o => { if (o.isMesh) { o.material.emissive = new THREE.Color(i === B.sel ? 0x3a3000 : 0x000000); } }); });
    updateOutlines();
  }
  function attachGizmo() {
    const b = B.bricks[B.sel];
    if (b && b.obj) { tc.attach(b.obj); tc.setMode(B.mode); tc.setSpace(B.mode === 'rotate' ? B.space : 'world'); } else tc.detach();
    applyHandleVisibility(); updateLegend();
  }
  function renderList() {
    $('brickList').innerHTML = B.bricks.map((b, i) => {
      const c = compatFor(b);
      const badge = c ? (' <span class="w" title="' + esc(c.msg) + '">[' + (c.kind === 'unofficial' ? 'unofficial' : 'newer') + ']</span>') : '';
      return '<div class="item brick' + (i === B.sel ? ' selb' : '') + '" data-i="' + i + '"><span class="sw" style="background:' + colorInfo(b.color).hex + '"></span><span class="bn">' + esc(b.file.replace(/\.dat$/, '')) + '</span> <span class="pd">' + esc(b.desc) + '</span><span class="hint">(' + b.pos.map(f1).join(', ') + ')</span>' + badge + (b.geom ? '' : ' <span class="w">not loaded</span>') + '</div>';
    }).join('') || '<span class="hint">no reference bricks placed</span>';
    $('brickCount').textContent = B.bricks.length ? B.bricks.length + ' brick(s)' : '';
    updateCompatWarn();
  }
  $('brickList').addEventListener('click', (e) => { const it = e.target.closest('.item'); if (it) select(+it.dataset.i); });

  // ---------------- gizmo ----------------
  let dragStart = null;
  tc.addEventListener('dragging-changed', (e) => {
    controls.enabled = !e.value;
    const b = B.bricks[B.sel];
    if (e.value && b) dragStart = { pos: b.pos.slice(), rot: b.rot.slice(), objPos: b.obj.position.clone(), objQuat: b.obj.quaternion.clone() };
    if (!e.value) { dragStart = null; persist(); updateGap(); }
  });
  function readObj(b) {
    b.obj.updateMatrix();
    const r = G.worldElementsToLd(b.obj.matrix.elements);
    return r;
  }
  tc.addEventListener('objectChange', () => {
    const b = B.bricks[B.sel]; if (!b) return;
    // TransformControls writes position/quaternion; fold into matrix
    b.obj.updateMatrix();
    let { rot, pos } = readObj(b);
    if (tc.getMode() === 'translate') pos = G.snapPosition(pos, B.snapXZ, B.snapY);
    else rot = G.snapRotation(rot, B.snapRot);
    b.pos = pos; b.rot = rot;
    placeObject(b);
    updateNumeric(); render();
  });
  function setMode(m) { B.mode = m; if (B.handlesHidden) { B.handlesHidden = false; applyHandleVisibility(); } $('gizmoMove').classList.toggle('active', m === 'translate'); $('gizmoRotate').classList.toggle('active', m === 'rotate'); attachGizmo(); updateLegend(); render(); }
  $('gizmoMove').onclick = () => setMode('translate');
  $('gizmoRotate').onclick = () => setMode('rotate');
  $('gizmoSpace').onchange = () => { B.space = $('gizmoSpace').value; attachGizmo(); render(); };
  $('snapXZ').onchange = () => { B.snapXZ = +$('snapXZ').value; };
  $('snapY').onchange = () => { B.snapY = +$('snapY').value; };
  $('snapRot').onchange = () => { B.snapRot = +$('snapRot').value; };
  B.setSnap = (xz, y, r) => { B.snapXZ = xz; B.snapY = y; B.snapRot = r; $('snapXZ').value = String(xz); $('snapY').value = String(y); $('snapRot').value = String(r); };

  // click to select a brick in the view
  let downXY = null;
  const canvas = renderer.domElement;
  canvas.addEventListener('pointerdown', (e) => { downXY = [e.clientX, e.clientY]; });
  canvas.addEventListener('pointerup', (e) => {
    if (!downXY || S.pickMode || tc.dragging) return;
    if (Math.hypot(e.clientX - downXY[0], e.clientY - downXY[1]) > 4) return;
    if (!B.bricks.length || e.button !== 0) return;
    if (tc.axis) return; // pointer is over a gizmo handle
    const r = canvas.getBoundingClientRect(), ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const rc = new THREE.Raycaster(); rc.setFromCamera(ndc, camera);
    const meshes = []; B.group.traverse(o => { if (o.isMesh) meshes.push(o); });
    const hit = rc.intersectObjects(meshes, false)[0];
    if (!hit) return;
    let o = hit.object; while (o && o.userData.brickId === undefined) o = o.parent;
    const i = B.bricks.findIndex(b => b.id === o.userData.brickId);
    if (i >= 0) select(i);
  });
  window.addEventListener('keydown', (e) => {
    const tag = (e.target.tagName || '').toLowerCase(); if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && B.sel >= 0) { e.preventDefault(); removeSel(); }
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (k === 'g' || k === 'w') setMode('translate');
    if (k === 'r' || k === 'e') setMode('rotate');
    if (k === 'h') setHandlesHidden(!B.handlesHidden);
    if (k === 'Escape' && B.sel >= 0) { e.preventDefault(); select(-1); }
  });

  // ---------------- numeric panel / actions ----------------
  function updateNumeric() {
    const b = B.bricks[B.sel];
    $('selPanel').hidden = !b;
    if (!b) return;
    $('selName').textContent = b.file + ' - ' + b.desc;
    ['px', 'py', 'pz'].forEach((id, i) => { $(id).value = +b.pos[i].toFixed(3); });
    const eu = G.rotToEuler(b.rot);
    ['rx', 'ry', 'rz'].forEach((id, i) => { $(id).value = +eu[i].toFixed(2); });
    $('rotMatrix').textContent = [0, 1, 2].map(r => b.rot.slice(3*r, 3*r+3).map(v => (+v.toFixed(4))).join('  ')).join('\n');
  }
  function applyNumeric() {
    const b = B.bricks[B.sel]; if (!b) return;
    b.pos = ['px', 'py', 'pz'].map(id => +$(id).value || 0);
    b.rot = G.eulerToRot(['rx', 'ry', 'rz'].map(id => +$(id).value || 0));
    placeObject(b); attachGizmo(); updateNumeric(); renderList(); updateGap(); persist(); render();
  }
  for (const id of ['px', 'py', 'pz', 'rx', 'ry', 'rz']) $(id).addEventListener('change', applyNumeric);
  document.querySelectorAll('[data-turn]').forEach(btn => btn.onclick = () => {
    const b = B.bricks[B.sel]; if (!b) return;
    const [ax, sg] = [btn.dataset.turn[0], btn.dataset.turn[1] === '+' ? 1 : -1];
    const step = B.snapRot || 90;
    const R = G.rotAxis(ax, sg * step);
    b.rot = (B.space === 'local' ? G.mul3(b.rot, R) : G.mul3(R, b.rot)).map(v => Math.abs(v) < 1e-12 ? 0 : v);
    placeObject(b); updateNumeric(); renderList(); updateGap(); persist(); render();
  });
  function removeSel() {
    const b = B.bricks[B.sel]; if (!b) return;
    if (b.obj) B.group.remove(b.obj);
    B.bricks.splice(B.sel, 1); tc.detach();
    select(Math.min(B.sel, B.bricks.length - 1)); persist();
  }
  $('delBrick').onclick = removeSel;
  $('dupBrick').onclick = async () => {
    const b = B.bricks[B.sel]; if (!b) return;
    const off = B.snapXZ || 20;
    await addBrick(b.file, { desc: b.desc, color: b.color, pos: [b.pos[0] + off, b.pos[1], b.pos[2]], rot: b.rot.slice() });
  };
  $('clearBricks').onclick = () => { for (const b of B.bricks) if (b.obj) B.group.remove(b.obj); B.bricks = []; tc.detach(); select(-1); persist(); };

  // opacity
  function applyRefOpacity() {
    for (const m of ctx.partMeshes()) {
      const tr = $('translucent').checked;
      const op = tr ? Math.min(0.4, B.refOpacity) : B.refOpacity;
      m.material.transparent = op < 1; m.material.opacity = op; m.material.depthWrite = op >= 1; m.material.needsUpdate = true;
    }
  }
  B.applyRefOpacity = applyRefOpacity;
  $('brickOpacity').oninput = () => { B.brickOpacity = +$('brickOpacity').value; $('brickOpacityV').textContent = Math.round(B.brickOpacity * 100) + '%'; refreshAllMaterials(); highlight(); render(); };
  $('refOpacity').oninput = () => { B.refOpacity = +$('refOpacity').value; $('refOpacityV').textContent = Math.round(B.refOpacity * 100) + '%'; applyRefOpacity(); render(); };

  // ---------------- gap / overlap ----------------
  function refGrid() {
    const parts = S.parts || [];
    const key = parts.map(p => p.name + ':' + (p.ld ? p.ld.length : 0) + ':' + (p.bbox ? p.bbox.min.concat(p.bbox.max).map(v => v.toFixed(4)).join(',') : '')).join('|');
    if (key !== B.refKey) {
      const n = parts.reduce((a, p) => a + (p.ld ? p.ld.length : 0), 0);
      const all = new Float32Array(n); let o = 0;
      for (const p of parts) if (p.ld) { all.set(p.ld, o); o += p.ld.length; }
      B.refGrid = n ? new G.TriGrid(all) : null; B.refKey = key;
    }
    return B.refGrid;
  }
  function updateGap() {
    const b = B.bricks[B.sel];
    const grid = refGrid();
    if (!b || !b.geom) { $('gapInfo').textContent = b ? 'part geometry not loaded (pick the library)' : ''; B.gap = null; return; }
    if (!grid) { $('gapInfo').textContent = 'load a reference model (step 1) to measure gaps'; B.gap = null; return; }
    const t0 = performance.now();
    const r = G.gapOverlap(b.geom.tris, b.rot, b.pos, grid);
    B.gap = r;
    const s = r.signed;
    $('gapInfo').innerHTML = (s < -1e-4 ? '<span class="w">overlap</span> ' : s > 1e-4 ? '<span class="ok">gap</span> ' : 'touching ') + '<b>' + f1(Math.abs(s)) + ' LDU</b> (' + (Math.abs(s) / 20).toFixed(3) + ' studs)' +
      '<br><span class="hint">signed nearest-surface distance, sampled; ' + Math.round(performance.now() - t0) + ' ms</span>';
  }
  B.updateGap = updateGap;

  // ---------------- import / export ----------------
  function download(name, text) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  }
  function bricksForExport() { return B.bricks.map(b => ({ file: b.file, color: b.color, pos: b.pos, rot: b.rot.flat ? b.rot : [].concat(...b.rot) })); }
  function customParts() { return (S.parts || []).map(p => ({ name: p.name + '.dat', text: ctx.core.buildDat({ name: p.name, title: 'Reference ' + p.name, author: 'BrickFit', comments: ['Reference mesh exported by BrickFit'], tris: p.ld }) })); }
  B.exportLdr = (withRef) => L.exportLdr(bricksForExport(), { name: withRef ? 'reference_bricks_with_part.ldr' : 'reference_bricks.ldr', customParts: withRef ? customParts() : [] });
  $('exportLdr').onclick = () => { if (!B.bricks.length) { status('no reference bricks to export'); return; } download('reference_bricks.ldr', B.exportLdr(false)); };
  $('exportLdrRef').onclick = () => { if (!B.bricks.length && !(S.parts || []).length) { status('nothing to export'); return; } download('reference_bricks_with_part.ldr', B.exportLdr(true)); };
  $('saveScene').onclick = () => download('reference_bricks_scene.json', JSON.stringify({ type: 'brf-brick-scene', version: 1, bricks: bricksForExport() }, null, 1));
  $('importLdrBtn').onclick = () => $('importLdr').click();
  async function importText(name, text) {
    if (/\.json$/i.test(name)) {
      const j = JSON.parse(text); let n = 0;
      for (const b of j.bricks || []) { const r = await addBrick(b.file, { color: b.color, pos: b.pos, rot: b.rot, select: false }); if (r) n++; }
      $('importInfo').textContent = 'Loaded ' + n + ' brick(s) from ' + name; renderList(); return;
    }
    if (!B.lib.ready) { $('importInfo').innerHTML = '<span class="w">Pick your Stud.io library first so the parts can be resolved.</span>'; return; }
    const r = await L.importModel(B.lib, text);
    let n = 0;
    for (const p of r.placed) {
      const rot = [p.m[0], p.m[1], p.m[2], p.m[4], p.m[5], p.m[6], p.m[8], p.m[9], p.m[10]], pos = [p.m[3], p.m[7], p.m[11]];
      if (await addBrick(p.ref, { color: p.color, pos, rot, select: false })) n++;
    }
    let msg = 'Imported ' + n + ' brick(s) from ' + name + '.';
    if (r.embedded.length) msg += ' ' + r.embedded.length + ' embedded custom part reference(s) skipped (load the mesh in step 1 instead).';
    if (r.missing.length) msg += ' Not found in library: ' + [...new Set(r.missing)].join(', ') + '.';
    $('importInfo').textContent = msg;
    renderList(); render();
  }
  B.importText = importText;
  $('importLdr').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (f) { try { await importText(f.name, await f.text()); } catch (err) { $('importInfo').textContent = 'Import failed: ' + err.message; } }
  });

  // zip hook: add brick files to the export zip
  window.BRF.addExportFiles = ctx.addExportFiles = (files, strToU8) => {
    if (!B.bricks.length) return;
    files['reference_bricks.ldr'] = strToU8(B.exportLdr(false));
    if ((S.parts || []).length) files['reference_bricks_with_part.ldr'] = strToU8(B.exportLdr(true));
    files['reference_bricks_scene.json'] = strToU8(JSON.stringify({ type: 'brf-brick-scene', version: 1, bricks: bricksForExport() }, null, 1));
  };

  // called by main after the reference scene is rebuilt
  B.afterSceneBuild = () => { applyRefOpacity(); updateGap(); };

  (async () => {
    await restore();
    renderList();
    const h = await idb('readonly', st => st.get('library'));
    if (h) { $('reopenLib').hidden = false; $('reopenLib').textContent = 'reopen last folder (' + h.name + ')'; }
    if (isHosted && (location.protocol === 'http:' || location.protocol === 'https:')) {
      await useHostedLibrary();
    } else if (B.bricks.length) {
      $('importInfo').textContent = B.bricks.length + ' brick(s) restored from this session; pick the library to show them.';
    }
  })();
  return B;
}
