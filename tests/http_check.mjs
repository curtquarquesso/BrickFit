// Serve the folder over HTTP (as GitHub Pages would) and check the page boots and converts a sample.
import { chromium } from 'playwright';
import http from 'http'; import fs from 'fs'; import path from 'path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const srv = http.createServer((q, s) => { const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); if (fs.existsSync(f) && fs.statSync(f).isFile()) { s.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); s.end(fs.readFileSync(f)); } else { s.writeHead(404); s.end(); } }).listen(0);
const port = srv.address().port;
const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage(); const reqs = []; p.on('request', r => reqs.push(r.url())); const errs = []; p.on('pageerror', e => errs.push(e.message));
await p.goto('http://127.0.0.1:' + port + '/brickfit.html'); await p.waitForFunction(() => window.BRF);
await p.setInputFiles('#fileInput', [path.join(ROOT, 'tests/samples/cylinder.ply')]); await p.waitForTimeout(100); await p.evaluate(() => window.BRF.idle());
const n = await p.evaluate(() => window.BRF.S.parts.length);
const okHttp = (n === 1 && errs.length === 0 && reqs.length === 1);
console.log((okHttp ? 'PASS' : 'FAIL') + ' served over http (GitHub Pages style): parts=' + n + ' requests=' + reqs.length + ' errors=' + errs.length);
await b.close(); srv.close();
process.exit(okHttp ? 0 : 1);
