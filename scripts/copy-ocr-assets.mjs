// Copies the self-hosted OCR engine (Tesseract.js worker + WASM core + English LSTM model)
// from node_modules into public/tesseract so the app reads labels fully offline.
import { cpSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const out = join(process.cwd(), 'public', 'tesseract');
const tjs = dirname(require.resolve('tesseract.js/package.json'));
const core = dirname(require.resolve('tesseract.js-core/package.json'));
const eng = dirname(require.resolve('@tesseract.js-data/eng/package.json'));

mkdirSync(join(out, 'core'), { recursive: true });
mkdirSync(join(out, 'lang'), { recursive: true });
cpSync(join(tjs, 'dist', 'worker.min.js'), join(out, 'worker.min.js'));
for (const f of ['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js']) {
  cpSync(join(core, f), join(out, 'core', f));
}
const lang = join(eng, '4.0.0_best_int', 'eng.traineddata.gz');
if (!existsSync(lang)) throw new Error('English OCR model not found: ' + lang);
cpSync(lang, join(out, 'lang', 'eng.traineddata.gz'));
console.log('[aerovue] OCR assets ready in public/tesseract');
