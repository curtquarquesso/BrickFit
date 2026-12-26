// Build: bundle src/main.js and inline JS + CSS into ./brickfit.html (single offline file)
// With --site: also emit hosted site/index.html, site/credits.html, site/LICENSE.txt.
import * as esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';

const wantSite = process.argv.includes('--site');
const CSP_OFFLINE = "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; connect-src data: blob:; worker-src blob:; font-src data:";
const CSP_HOSTED = "default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' data: blob:; worker-src blob:; font-src 'self' data:";

const r = await esbuild.build({
  entryPoints: ['src/main.js'],
  bundle: true,
  format: 'iife',
  minify: true,
  write: false,
  target: ['es2020'],
  legalComments: 'eof',
  logLevel: 'warning',
  loader: { '.txt': 'text' },
});
let js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const css = fs.readFileSync('src/style.css', 'utf8');
const tmpl = fs.readFileSync('src/index.html', 'utf8');

function renderHtml(hosted) {
  return tmpl
    .replace('/*__CSP__*/', () => (hosted ? CSP_HOSTED : CSP_OFFLINE))
    .replace('<!--__HOSTED_META__-->', () => (hosted ? '<meta name="brickfit-hosted" content="1">' : ''))
    .replace('/*__CSS__*/', () => css)
    .replace('/*__JS__*/', () => js);
}

const offlineHtml = renderHtml(false);
fs.writeFileSync('brickfit.html', offlineHtml);
console.log('brickfit.html', (offlineHtml.length / 1024).toFixed(0), 'KB');

if (wantSite) {
  fs.mkdirSync('site', { recursive: true });
  const hostedHtml = renderHtml(true);
  fs.writeFileSync(path.join('site', 'index.html'), hostedHtml);
  fs.copyFileSync(path.join('src', 'credits.html'), path.join('site', 'credits.html'));
  fs.copyFileSync('LICENSE', path.join('site', 'LICENSE.txt'));
  console.log('site/index.html', (hostedHtml.length / 1024).toFixed(0), 'KB (+ credits.html, LICENSE.txt)');
}
