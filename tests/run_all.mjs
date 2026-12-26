// BrickFit test runner: npm test
import { spawnSync } from 'child_process';
import fs from 'fs'; import path from 'path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = path.join(ROOT, 'tests');
if (!fs.existsSync(path.join(ROOT, 'brickfit.html'))) { console.error('brickfit.html not found: run npm run build first'); process.exit(1); }
let failed = 0;
const summary = [];
function run(label, cmd, args, opts = {}) {
  console.log('\n=== ' + label + ' ===');
  const r = spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', ...opts });
  const ok = r.status === 0;
  if (!ok && !opts.allowFail) failed++;
  summary.push((ok ? 'PASS ' : 'FAIL ') + label);
  return r.status;
}
run('core checks (synthetic samples, branding, export)', 'node', ['tests/core_check.mjs']);
run('served over HTTP', 'node', ['tests/http_check.mjs']);
run('export install package: generate zip', 'node', ['tests/export_install_gen.mjs']);
run('install package and macOS installer (fake HOME)', 'python3', ['tests/install_pkg_check.py']);
run('install directly into a folder', 'node', ['tests/install_direct_check.mjs']);

console.log('\n=== LDraw test library ===');
const f = spawnSync('python3', ['tests/fetch_ldraw.py'], { cwd: ROOT, stdio: 'inherit' });
if (f.status === 0) {
  run('reference bricks', 'node', ['tests/run_bricks_tests.mjs']);
  run('File System Access library handle', 'node', ['tests/fsa_handle_check.mjs']);
  run('folder upload buttons and large library', 'node', ['tests/picker_check.mjs']);
  run('gizmo handles and markers', 'node', ['tests/gizmo_check.mjs']);
  run('connection marker visibility', 'node', ['tests/marker_check.mjs']);
} else {
  const note = 'SKIP reference-brick tests: the public LDraw library could not be downloaded (tests/fetch_ldraw.py). No LDraw parts are stored in this repository.';
  console.log(note); summary.push(note);
}
console.log('\n===== summary =====\n' + summary.join('\n'));
console.log(failed ? failed + ' suite(s) FAILED' : 'ALL SUITES PASSED');
process.exit(failed ? 1 : 0);
