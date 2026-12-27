// Copies the OCR engine and English model into public/ocr so OCR runs entirely
// from this site (no third-party CDN). Run automatically before dev and build.
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'public', 'ocr');
fs.mkdirSync(out, { recursive: true });
const copy = (from, to = path.basename(from)) => fs.copyFileSync(path.join(root, 'node_modules', from), path.join(out, to));
copy('tesseract.js/dist/worker.min.js');
for (const v of ['', 'simd-', 'relaxedsimd-']) copy(`tesseract.js-core/tesseract-core-${v}lstm.wasm.js`);
copy('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz');
console.log('OCR assets copied to', path.relative(root, out));
