// Copy the pdfjs-dist worker into public/ so it can be served at /pdf.worker.min.mjs.
// Runs automatically on `npm install` via the package.json postinstall script.
const fs = require('fs');
const path = require('path');

const candidates = [
  'node_modules/pdfjs-dist/build/pdf.worker.min.mjs',
  'node_modules/pdfjs-dist/build/pdf.worker.mjs',
  'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs',
];

const dest = 'public/pdf.worker.min.mjs';

const src = candidates.find((p) => fs.existsSync(p));
if (!src) {
  console.warn('[copy-pdf-worker] pdfjs-dist not installed yet; skipping.');
  process.exit(0);
}

fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.copyFileSync(src, dest);
console.log(`[copy-pdf-worker] copied ${src} -> ${dest}`);