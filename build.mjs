// Build: bundle src/main.js and inline JS + CSS into ./brickfit.html (single offline file)
import * as esbuild from 'esbuild';
import fs from 'fs';
const r = await esbuild.build({ entryPoints: ['src/main.js'], bundle: true, format: 'iife', minify: true, write: false, target: ['es2020'], legalComments: 'eof', logLevel: 'warning', loader: { '.txt': 'text' } });
let js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const css = fs.readFileSync('src/style.css', 'utf8');
let html = fs.readFileSync('src/index.html', 'utf8');
html = html.replace('/*__CSS__*/', () => css).replace('/*__JS__*/', () => js);
fs.writeFileSync('brickfit.html', html);
console.log('brickfit.html', (html.length / 1024).toFixed(0), 'KB');
