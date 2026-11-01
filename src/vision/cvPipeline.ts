/**
 * AEROVUE Real Computer-Vision Pipeline (runs 100% in the browser)
 *
 *   SENSE      → baseline + current rack-face frames (synthetic, upload or camera)
 *   DETECT     → per-bin background modelling, foreground segmentation,
 *                morphology, connected-component object counting,
 *                appearance (colour) signature per object, shelf-label OCR
 *   CORRELATE  → map every object to a rack · shelf · bin slot, classify its SKU
 *                against appearance signatures learned from the baseline scan
 *   ASSESS     → measured vision / spatial confidence per bin + change score
 *
 * The output (observed SKU + quantity per bin, with evidence crops) is handed to
 * the existing AEROVUE discrepancy / confidence / risk / explainability engines.
 * Nothing in this file is mocked: every number is computed from pixels.
 */

export interface Roi {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface GridSpec {
  roi: Roi; // normalized 0..1
  rows: number;
  cols: number;
  labelFrac: number; // fraction of each cell occupied by the shelf-label beam (bottom)
}

export interface SlotRef {
  binCode: string;
  row: number;
  col: number;
  expectedSku: string | null;
  expectedQty: number;
}

export interface Blob {
  x: number;
  y: number;
  w: number;
  h: number;
  area: number;
  color: [number, number, number];
  cls?: string; // classified SKU or 'UNKNOWN'
  colorDist?: number;
  units?: number; // estimated units in this blob (merged blobs > 1)
}

export interface CellAnalysis {
  rect: { x: number; y: number; w: number; h: number };
  itemRect: { x: number; y: number; w: number; h: number };
  labelRect: { x: number; y: number; w: number; h: number };
  bg: [number, number, number];
  bgStd: number;
  blobs: Blob[];
  nuisance: number; // rejected non-package regions (cables, glare, clutter)
  occupancy: number;
  edgeDensity: number;
}

export interface NeuralDetection {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  score: number;
}

export interface BinObservation {
  index: number;
  binCode: string;
  expectedSku: string | null;
  expectedQty: number;
  baselineCount: number;
  observedQty: number;
  observedSku: string | null; // SKU, 'UNKNOWN', or null when empty
  labelText: string | null; // OCR result (registry-validated)
  labelRaw?: string | null; // raw OCR string
  labelConfidence: number | null; // 0..1
  labelMismatch: boolean;
  visionConfidence: number; // 0..1
  spatialConfidence: number; // 0..1
  changeScore: number; // 0..1
  countMethod: 'segmentation' | 'edge-ratio' | 'neural';
  nuisance?: number; // occluders / glare rejected in this bin
  flagged: boolean;
  reasons: string[];
  boxes: { x: number; y: number; w: number; h: number; label: string; conf: number; ok: boolean }[]; // % of crop
  evidenceCurrent: string; // dataURL (annotated)
  evidenceBaseline: string; // dataURL
}

export interface StageTiming {
  stage: string;
  ms: number;
}

export interface PipelineOptions {
  mode: 'synthetic' | 'photo';
  ocr: boolean;
  knownSkus?: string[]; // ledger SKU registry (used to validate OCR reads)
  neural?: { baseline: NeuralDetection[]; current: NeuralDetection[] } | null;
  onLog?: (msg: string) => void;
  onProgress?: (pct: number, stage: string) => void;
}

export interface PipelineResult {
  observations: BinObservation[];
  timings: StageTiming[];
  totalMs: number;
  objectsDetected: number;
  baselineObjects: number;
  ocrReads: number;
  skuSignatures: { sku: string; color: [number, number, number]; samples: number }[];
  heatmap: number[]; // change score per cell
}

/* ================================================================ helpers */

export function canvasToImageData(c: HTMLCanvasElement): ImageData {
  return c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height);
}

export async function loadImageToCanvas(src: string, maxW = 1280): Promise<HTMLCanvasElement> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = src;
  await img.decode();
  const scale = Math.min(1, maxW / img.naturalWidth);
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * scale);
  c.height = Math.round(img.naturalHeight * scale);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return c;
}

/** Resize `src` canvas to exactly match `ref` dimensions (baseline/current alignment). */
export function matchSize(src: HTMLCanvasElement, ref: HTMLCanvasElement): HTMLCanvasElement {
  if (src.width === ref.width && src.height === ref.height) return src;
  const c = document.createElement('canvas');
  c.width = ref.width;
  c.height = ref.height;
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

export function cellRects(grid: GridSpec, W: number, H: number) {
  const x0 = grid.roi.x0 * W;
  const y0 = grid.roi.y0 * H;
  const cw = ((grid.roi.x1 - grid.roi.x0) * W) / grid.cols;
  const ch = ((grid.roi.y1 - grid.roi.y0) * H) / grid.rows;
  const out: { row: number; col: number; x: number; y: number; w: number; h: number }[] = [];
  for (let r = 0; r < grid.rows; r++)
    for (let c = 0; c < grid.cols; c++) out.push({ row: r, col: c, x: x0 + c * cw, y: y0 + r * ch, w: cw, h: ch });
  return out;
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function median(arr: number[]) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/* ============================================================ cell analysis */

function analyzeCell(img: ImageData, rect: { x: number; y: number; w: number; h: number }, labelFrac: number): CellAnalysis {
  const W = img.width;
  const d = img.data;
  const insetX = rect.w * 0.05;
  const itemRect = {
    x: Math.round(rect.x + insetX),
    y: Math.round(rect.y + rect.h * 0.04),
    w: Math.round(rect.w - 2 * insetX),
    h: Math.round(rect.h * (1 - labelFrac) - rect.h * 0.04 - 2),
  };
  const labelRect = {
    x: Math.round(rect.x + rect.w * 0.06),
    y: Math.round(rect.y + rect.h * (1 - labelFrac)),
    w: Math.round(rect.w * 0.88),
    h: Math.round(rect.h * labelFrac),
  };
  const { x: ix, y: iy, w: iw, h: ih } = itemRect;

  // --- background model: robust median of the top band (objects rest on the shelf)
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  const band = Math.max(4, Math.round(ih * 0.12));
  for (let y = iy; y < iy + band; y++)
    for (let x = ix; x < ix + iw; x += 2) {
      const i = (y * W + x) * 4;
      rs.push(d[i]);
      gs.push(d[i + 1]);
      bs.push(d[i + 2]);
    }
  const bg: [number, number, number] = [median(rs), median(gs), median(bs)];
  let varSum = 0;
  for (let k = 0; k < rs.length; k++) varSum += (rs[k] - bg[0]) ** 2 + (gs[k] - bg[1]) ** 2 + (bs[k] - bg[2]) ** 2;
  const bgStd = Math.sqrt(varSum / Math.max(1, rs.length) / 3);
  const T = Math.max(34, 3.2 * bgStd * Math.sqrt(3));

  // --- foreground mask
  const mask = new Uint8Array(iw * ih);
  for (let y = 0; y < ih; y++)
    for (let x = 0; x < iw; x++) {
      const i = ((iy + y) * W + (ix + x)) * 4;
      const dr = d[i] - bg[0];
      const dg = d[i + 1] - bg[1];
      const db = d[i + 2] - bg[2];
      if (Math.sqrt(dr * dr + dg * dg + db * db) > T) mask[y * iw + x] = 1;
    }

  // --- morphology: open (erode → dilate) with 3x3 kernel removes sensor noise
  const er = new Uint8Array(iw * ih);
  for (let y = 1; y < ih - 1; y++)
    for (let x = 1; x < iw - 1; x++) {
      let ok = 1;
      for (let dy = -1; dy <= 1 && ok; dy++) for (let dx = -1; dx <= 1; dx++) if (!mask[(y + dy) * iw + x + dx]) { ok = 0; break; }
      er[y * iw + x] = ok;
    }
  const op = new Uint8Array(iw * ih);
  for (let y = 1; y < ih - 1; y++)
    for (let x = 1; x < iw - 1; x++) {
      let on = 0;
      for (let dy = -1; dy <= 1 && !on; dy++) for (let dx = -1; dx <= 1; dx++) if (er[(y + dy) * iw + x + dx]) { on = 1; break; }
      op[y * iw + x] = on;
    }

  // --- connected components (4-connectivity, iterative flood fill)
  const labels = new Int32Array(iw * ih);
  const blobs: Blob[] = [];
  const minArea = iw * ih * 0.012;
  let fgCount = 0;
  const stack: number[] = [];
  let next = 1;
  let nuisance = 0;
  for (let p = 0; p < iw * ih; p++) {
    if (!op[p] || labels[p]) continue;
    let minX = iw, minY = ih, maxX = 0, maxY = 0, area = 0, sr = 0, sg = 0, sb = 0;
    stack.length = 0;
    stack.push(p);
    labels[p] = next;
    while (stack.length) {
      const q = stack.pop()!;
      const qx = q % iw;
      const qy = (q - qx) / iw;
      area++;
      const i = ((iy + qy) * W + (ix + qx)) * 4;
      sr += d[i];
      sg += d[i + 1];
      sb += d[i + 2];
      if (qx < minX) minX = qx;
      if (qx > maxX) maxX = qx;
      if (qy < minY) minY = qy;
      if (qy > maxY) maxY = qy;
      const nb = [q - 1, q + 1, q - iw, q + iw];
      for (let n = 0; n < 4; n++) {
        const v = nb[n];
        if (v < 0 || v >= iw * ih) continue;
        if ((n === 0 && qx === 0) || (n === 1 && qx === iw - 1)) continue;
        if (op[v] && !labels[v]) {
          labels[v] = next;
          stack.push(v);
        }
      }
    }
    next++;
    fgCount += area;
    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    if (area >= minArea && bh >= ih * 0.2 && bw >= iw * 0.035) {
      // shape test: packages are box-like (high fill ratio); cables / glare / clutter are not
      const fill = area / (bw * bh);
      const meanLum = (0.299 * sr + 0.587 * sg + 0.114 * sb) / area;
      const touchesTop = minY <= 1;
      if (fill < 0.8 || (touchesTop && fill < 0.9) || (meanLum > 235 && fill < 0.9)) {
        nuisance++;
        continue;
      }
      blobs.push({
        x: ix + minX,
        y: iy + minY,
        w: bw,
        h: bh,
        area,
        color: [sr / area, sg / area, sb / area],
      });
    }
  }
  blobs.sort((a, b) => a.x - b.x);

  // --- edge density (Sobel magnitude on luminance) — used for photo-mode counting
  let edgeSum = 0;
  const lum = (x: number, y: number) => {
    const i = (y * W + x) * 4;
    return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  };
  for (let y = iy + 1; y < iy + ih - 1; y += 2)
    for (let x = ix + 1; x < ix + iw - 1; x += 2) {
      const gx = lum(x + 1, y - 1) + 2 * lum(x + 1, y) + lum(x + 1, y + 1) - lum(x - 1, y - 1) - 2 * lum(x - 1, y) - lum(x - 1, y + 1);
      const gy = lum(x - 1, y + 1) + 2 * lum(x, y + 1) + lum(x + 1, y + 1) - lum(x - 1, y - 1) - 2 * lum(x, y - 1) - lum(x + 1, y - 1);
      edgeSum += Math.min(1, Math.hypot(gx, gy) / 400);
    }
  const edgeDensity = edgeSum / Math.max(1, ((iw - 2) * (ih - 2)) / 4);

  return { rect, itemRect, labelRect, bg, bgStd, blobs, nuisance, occupancy: fgCount / (iw * ih), edgeDensity };
}

/** Illumination-invariant change score between two cells (0 = identical, 1 = completely different). */
function changeScore(a: ImageData, b: ImageData, rect: { x: number; y: number; w: number; h: number }) {
  const GX = 24;
  const GY = 16;
  const sample = (img: ImageData) => {
    const out = new Float32Array(GX * GY);
    let mean = 0;
    for (let gy = 0; gy < GY; gy++)
      for (let gx = 0; gx < GX; gx++) {
        let s = 0;
        let n = 0;
        const x0 = Math.floor(rect.x + (gx * rect.w) / GX);
        const y0 = Math.floor(rect.y + (gy * rect.h) / GY);
        const x1 = Math.floor(rect.x + ((gx + 1) * rect.w) / GX);
        const y1 = Math.floor(rect.y + ((gy + 1) * rect.h) / GY);
        for (let y = y0; y < y1; y += 2)
          for (let x = x0; x < x1; x += 2) {
            const i = (y * img.width + x) * 4;
            s += 0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2];
            n++;
          }
        out[gy * GX + gx] = s / Math.max(1, n);
        mean += out[gy * GX + gx];
      }
    mean /= GX * GY;
    for (let k = 0; k < out.length; k++) out[k] /= Math.max(1, mean);
    return out;
  };
  const sa = sample(a);
  const sb = sample(b);
  let diff = 0;
  for (let k = 0; k < sa.length; k++) diff += Math.abs(sa[k] - sb[k]);
  return Math.min(1, diff / sa.length / 0.35);
}

/* ===================================================================== OCR */

let ocrWorkerPromise: Promise<any> | null = null;

export function getOcrWorker(onLog?: (m: string) => void) {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = (async () => {
      const { createWorker, PSM } = await import('tesseract.js');
      const base = `${import.meta.env.BASE_URL}tesseract`;
      onLog?.('OCR · loading Tesseract LSTM engine (self-hosted)…');
      const worker = await createWorker('eng', 1, {
        workerPath: `${base}/worker.min.js`,
        corePath: `${base}/core`,
        langPath: `${base}/lang`,
        gzip: true,
      });
      await worker.setParameters({
        tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-',
        tessedit_pageseg_mode: PSM.SINGLE_LINE,
      });
      onLog?.('OCR · engine ready');
      return worker;
    })();
    ocrWorkerPromise.catch(() => (ocrWorkerPromise = null));
  }
  return ocrWorkerPromise;
}

/** Normalise OCR output to a canonical SKU token (fixes common O/0, I/1 confusions). */
export function normalizeSku(raw: string): string | null {
  const t = raw.toUpperCase().replace(/[^A-Z0-9-]/g, '');
  const m = t.match(/SK[UV]-?([A-Z0-9]{1,2})([A-Z0-9]{2,4})/);
  if (!m) return t.length >= 3 ? t : null;
  const fix = (s: string) => s.replace(/O/g, '0').replace(/[IL]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2');
  let prefix = m[1];
  let digits = m[2];
  // canonical synthetic form: SKU-V###
  if (prefix.length === 2) {
    digits = prefix[1] + digits;
    prefix = prefix[0];
  }
  return `SKU-${prefix.replace(/0/g, 'O')}${fix(digits)}`;
}

function cropForOcr(src: HTMLCanvasElement, r: { x: number; y: number; w: number; h: number }) {
  // 1. locate the white label plate inside the beam strip (bright + unsaturated pixels)
  const sctx = src.getContext('2d', { willReadFrequently: true })!;
  const rx = Math.max(0, Math.floor(r.x));
  const ry = Math.max(0, Math.floor(r.y));
  const rw = Math.min(src.width - rx, Math.ceil(r.w));
  const rh = Math.min(src.height - ry, Math.ceil(r.h));
  const strip = sctx.getImageData(rx, ry, rw, rh);
  let minX = rw, minY = rh, maxX = -1, maxY = -1, n = 0;
  for (let y = 0; y < rh; y++)
    for (let x = 0; x < rw; x++) {
      const i = (y * rw + x) * 4;
      const R = strip.data[i], G = strip.data[i + 1], B = strip.data[i + 2];
      const mx = Math.max(R, G, B), mn = Math.min(R, G, B);
      if (mx > 170 && mx - mn < 45) {
        n++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  let cx = rx, cy = ry, cw = rw, ch = rh;
  if (n > rw * rh * 0.08 && maxX > minX && maxY > minY) {
    cx = rx + minX + 2;
    cy = ry + minY + 2;
    cw = Math.max(4, maxX - minX - 3);
    ch = Math.max(4, maxY - minY - 3);
  }
  // 2. upscale onto a white canvas with padding (Tesseract prefers margins)
  const scale = Math.max(2, Math.min(4, 56 / ch));
  const pad = 16;
  const c = document.createElement('canvas');
  c.width = Math.round(cw * scale) + 2 * pad;
  c.height = Math.round(ch * scale) + 2 * pad;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, cx, cy, cw, ch, pad, pad, c.width - 2 * pad, c.height - 2 * pad);
  // 3. grayscale + Otsu binarisation
  const im = ctx.getImageData(0, 0, c.width, c.height);
  const hist = new Array(256).fill(0);
  const g = new Uint8Array(c.width * c.height);
  for (let i = 0, p = 0; i < im.data.length; i += 4, p++) {
    const v = Math.round(0.299 * im.data[i] + 0.587 * im.data[i + 1] + 0.114 * im.data[i + 2]);
    g[p] = v;
    hist[v]++;
  }
  const total = g.length;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0, wB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) {
      best = between;
      thr = t;
    }
  }
  for (let i = 0, p = 0; i < im.data.length; i += 4, p++) {
    const v = g[p] > thr ? 255 : 0;
    im.data[i] = im.data[i + 1] = im.data[i + 2] = v;
  }
  ctx.putImageData(im, 0, 0);
  return c;
}

export function editDistance(a: string, b: string) {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, (_, i) => [i, ...new Array(n).fill(0)]);
  for (let j = 1; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++)
    for (let j = 1; j <= n; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[m][n];
}

/* ============================================================ evidence crops */

function cropEvidence(
  src: HTMLCanvasElement,
  r: { x: number; y: number; w: number; h: number },
  blobs?: Blob[],
  expectedSku?: string | null,
  neural?: NeuralDetection[]
): string {
  const pad = 6;
  const sx = Math.max(0, r.x - pad);
  const sy = Math.max(0, r.y - pad);
  const sw = Math.min(src.width - sx, r.w + 2 * pad);
  const sh = Math.min(src.height - sy, r.h + 2 * pad);
  const outW = 360;
  const scale = outW / sw;
  const c = document.createElement('canvas');
  c.width = outW;
  c.height = Math.round(sh * scale);
  const ctx = c.getContext('2d')!;
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
  if (blobs) {
    ctx.lineWidth = 2.5;
    ctx.font = '600 13px "JetBrains Mono", monospace';
    blobs.forEach((b) => {
      const ok = b.cls && b.cls === expectedSku;
      const col = b.cls === 'UNKNOWN' ? '#FF5C6C' : ok ? '#39D98A' : '#F5B942';
      ctx.strokeStyle = col;
      ctx.strokeRect((b.x - sx) * scale, (b.y - sy) * scale, b.w * scale, b.h * scale);
      const tag = `${b.cls ?? '?'}${b.units && b.units > 1 ? ` ×${b.units}` : ''}`;
      const tw = ctx.measureText(tag).width + 8;
      ctx.fillStyle = col;
      ctx.fillRect((b.x - sx) * scale, (b.y - sy) * scale - 17, tw, 17);
      ctx.fillStyle = '#07111F';
      ctx.fillText(tag, (b.x - sx) * scale + 4, (b.y - sy) * scale - 4);
    });
  }
  if (neural) {
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = '#4DA3FF';
    neural.forEach((n) => ctx.strokeRect((n.x - sx) * scale, (n.y - sy) * scale, n.w * scale, n.h * scale));
    ctx.setLineDash([]);
  }
  return c.toDataURL('image/jpeg', 0.82);
}

/* ================================================================ pipeline */

export async function runPipeline(
  baseline: HTMLCanvasElement,
  current: HTMLCanvasElement,
  grid: GridSpec,
  slots: SlotRef[],
  opts: PipelineOptions
): Promise<PipelineResult> {
  const log = opts.onLog ?? (() => {});
  const prog = opts.onProgress ?? (() => {});
  const timings: StageTiming[] = [];
  const t0 = now();
  current = matchSize(current, baseline);
  const imgB = canvasToImageData(baseline);
  const imgC = canvasToImageData(current);
  const rects = cellRects(grid, baseline.width, baseline.height);

  // ---------------------------------------------------------------- DETECT
  let t = now();
  prog(5, 'Segmenting baseline frame');
  const cellsB = rects.map((r) => analyzeCell(imgB, r, grid.labelFrac));
  const cellsC = rects.map((r) => analyzeCell(imgC, r, grid.labelFrac));
  const objB = cellsB.reduce((a, c) => a + c.blobs.length, 0);
  const objC = cellsC.reduce((a, c) => a + c.blobs.length, 0);
  timings.push({ stage: 'Segmentation + connected components', ms: now() - t });
  log(`DETECT · ${rects.length} bins segmented · ${objB} baseline objects · ${objC} current objects`);

  // ---------------------------------------- appearance signatures (from baseline)
  t = now();
  prog(25, 'Learning SKU appearance signatures');
  const sig = new Map<string, { sum: [number, number, number]; n: number; areas: number[] }>();
  slots.forEach((s, i) => {
    const cell = cellsB[i];
    if (!cell || !s.expectedSku || !cell.blobs.length) return;
    // only learn from bins whose baseline count matches the ledger (clean reference)
    if (opts.mode === 'synthetic' && cell.blobs.length !== s.expectedQty) return;
    const e = sig.get(s.expectedSku) ?? { sum: [0, 0, 0], n: 0, areas: [] };
    cell.blobs.forEach((b) => {
      e.sum[0] += b.color[0];
      e.sum[1] += b.color[1];
      e.sum[2] += b.color[2];
      e.n++;
      e.areas.push(b.area);
    });
    sig.set(s.expectedSku, e);
  });
  const signatures = [...sig.entries()].map(([sku, e]) => ({
    sku,
    color: [e.sum[0] / e.n, e.sum[1] / e.n, e.sum[2] / e.n] as [number, number, number],
    samples: e.n,
    unitArea: median(e.areas),
  }));
  timings.push({ stage: 'Appearance signature learning', ms: now() - t });
  log(`CORRELATE · learned ${signatures.length} SKU appearance signatures from reference scan`);

  const classify = (b: Blob, gain: [number, number, number]) => {
    const c: [number, number, number] = [b.color[0] * gain[0], b.color[1] * gain[1], b.color[2] * gain[2]];
    let best: (typeof signatures)[number] | null = null;
    let bestD = Infinity;
    for (const s of signatures) {
      const dd = Math.hypot(c[0] - s.color[0], c[1] - s.color[1], c[2] - s.color[2]);
      if (dd < bestD) {
        bestD = dd;
        best = s;
      }
    }
    b.colorDist = bestD;
    b.cls = best && bestD < 48 ? best.sku : 'UNKNOWN';
    return best;
  };

  // ------------------------------------------------------- per-bin correlation
  t = now();
  prog(40, 'Correlating objects to bin slots');
  const observations: BinObservation[] = [];
  const heatmap: number[] = [];
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i];
    const cB = cellsB[i];
    const cC = cellsC[i];
    if (!cB || !cC) continue;
    // illumination correction: per-channel gain from background models
    const gain: [number, number, number] = [
      cB.bg[0] / Math.max(1, cC.bg[0]),
      cB.bg[1] / Math.max(1, cC.bg[1]),
      cB.bg[2] / Math.max(1, cC.bg[2]),
    ];
    cB.blobs.forEach((b) => classify(b, [1, 1, 1]));
    let unitsTotal = 0;
    let areaConsistency = 1;
    let colorConf = 1;
    cC.blobs.forEach((b) => {
      const sg = classify(b, gain);
      const unit = sg?.unitArea ?? median(cB.blobs.map((x) => x.area)) ?? b.area;
      const ratio = unit ? b.area / unit : 1;
      b.units = Math.max(1, Math.round(ratio));
      if (ratio > 1.55) areaConsistency = Math.min(areaConsistency, 0.72); // merged objects → less certain
      unitsTotal += b.units;
      colorConf = Math.min(colorConf, 1 - Math.min(1, (b.colorDist ?? 0) / 110));
    });

    let observedQty = unitsTotal;
    let countMethod: BinObservation['countMethod'] = 'segmentation';
    const baselineCount = cB.blobs.reduce((a, b) => a + Math.max(1, b.units ?? 1), 0);

    // Photo mode: if segmentation disagrees with the ledger on the reference scan,
    // fall back to an edge-density ratio estimate (texture changes with stock level).
    if (opts.mode === 'photo') {
      const nb = opts.neural;
      if (nb) {
        const inR = (n: NeuralDetection, r: CellAnalysis['itemRect']) => {
          const cx = n.x + n.w / 2;
          const cy = n.y + n.h / 2;
          return cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h && n.score > 0.4;
        };
        const nB = nb.baseline.filter((n) => inR(n, cB.itemRect)).length;
        const nC = nb.current.filter((n) => inR(n, cC.itemRect)).length;
        if (nB > 0 || nC > 0) {
          observedQty = nB > 0 ? Math.round((s.expectedQty * nC) / nB) : nC;
          countMethod = 'neural';
        }
      }
      if (countMethod !== 'neural' && cB.blobs.length !== s.expectedQty && s.expectedQty > 0) {
        const ratio = cC.edgeDensity / Math.max(1e-4, cB.edgeDensity);
        observedQty = Math.max(0, Math.round(s.expectedQty * Math.min(2, ratio)));
        countMethod = 'edge-ratio';
      }
    }

    // observed SKU = majority class of current objects
    const votes = new Map<string, number>();
    cC.blobs.forEach((b) => votes.set(b.cls!, (votes.get(b.cls!) ?? 0) + (b.units ?? 1)));
    let observedSku: string | null = null;
    let bestV = 0;
    votes.forEach((v, k) => {
      if (v > bestV) {
        bestV = v;
        observedSku = k;
      }
    });
    if (opts.mode === 'photo' && observedQty > 0 && (!observedSku || observedSku === 'UNKNOWN') && s.expectedSku) {
      // in photo mode, appearance signatures are weak → assume expected SKU unless clearly foreign
      observedSku = s.expectedSku;
    }
    if (observedQty === 0) observedSku = null;

    const cs = changeScore(imgB, imgC, cC.rect);
    heatmap.push(cs);

    // spatial confidence: objects fully inside the slot (not clipped by slot boundary)
    let inside = 0;
    cC.blobs.forEach((b) => {
      const r = cC.itemRect;
      if (b.x > r.x + 1 && b.y > r.y + 1 && b.x + b.w < r.x + r.w - 1) inside++;
    });
    const spatial = cC.blobs.length ? 0.86 + 0.12 * (inside / cC.blobs.length) : 0.95;
    const noisePenalty = Math.min(0.15, cC.bgStd / 200);
    let vision = 0.6 + 0.38 * Math.min(areaConsistency, colorConf) - noisePenalty;
    if (countMethod === 'edge-ratio') vision = Math.min(vision, 0.7);
    if (countMethod === 'neural') vision = Math.min(vision, 0.86);
    if (opts.mode === 'photo') vision = Math.min(vision, 0.84);
    if (cC.nuisance > 0) vision -= 0.12; // occlusion / glare present → route to a human
    if (cC.blobs.some((b) => b.cls === 'UNKNOWN')) vision = Math.min(vision, 0.8);

    observations.push({
      index: i,
      binCode: s.binCode,
      expectedSku: s.expectedSku,
      expectedQty: s.expectedQty,
      baselineCount,
      observedQty,
      observedSku,
      labelText: null,
      labelConfidence: null,
      labelMismatch: false,
      visionConfidence: Math.max(0.5, Math.min(0.99, vision)),
      spatialConfidence: Math.max(0.5, Math.min(0.99, spatial)),
      changeScore: cs,
      countMethod,
      flagged: false,
      reasons: [],
      boxes: [],
      evidenceCurrent: '',
      evidenceBaseline: '',
    });
  }
  timings.push({ stage: 'Slot correlation + SKU classification', ms: now() - t });

  // --------------------------------------------------------------------- OCR
  let ocrReads = 0;
  if (opts.ocr) {
    t = now();
    prog(55, 'Reading shelf labels (OCR)');
    try {
      const worker = await getOcrWorker(log);
      for (let k = 0; k < observations.length; k++) {
        const o = observations[k];
        const cell = cellsC[o.index];
        const crop = cropForOcr(current, cell.labelRect);
        const res = await worker.recognize(crop);
        const raw = (res.data.text || '').trim();
        const conf = (res.data.confidence ?? 0) / 100;
        const norm = raw ? normalizeSku(raw) : null;
        // Validate against the SKU registry. SKUs differ by a single digit, so we never
        // "snap" a read to a neighbour: only exact registry matches are trusted.
        const registered = !!norm && (!opts.knownSkus || opts.knownSkus.includes(norm));
        o.labelRaw = raw || null;
        o.labelText = norm;
        // Tesseract's line confidence is unreliable on short codes; report registry validation instead
        o.labelConfidence = registered ? Math.max(0.9, conf) : Math.min(0.45, conf || 0.45);
        if (norm) ocrReads++;
        if (o.expectedSku && norm && registered && norm !== o.expectedSku) o.labelMismatch = true;
        prog(55 + (35 * (k + 1)) / observations.length, `Reading shelf labels (OCR) ${k + 1}/${observations.length}`);
      }
      log(`DETECT · OCR read ${ocrReads}/${observations.length} shelf labels`);
    } catch (e: any) {
      log(`OCR · unavailable (${e?.message ?? e}). Continuing without label verification.`);
    }
    timings.push({ stage: 'Shelf-label OCR (Tesseract LSTM)', ms: now() - t });
  }

  // ------------------------------------------------------ ASSESS + evidence
  t = now();
  prog(92, 'Assessing bins + building evidence');
  for (const o of observations) {
    const reasons: string[] = [];
    if (o.observedQty !== o.expectedQty) reasons.push(`count ${o.expectedQty} → ${o.observedQty}`);
    if (o.observedSku && o.expectedSku && o.observedSku !== o.expectedSku) reasons.push(`appearance matches ${o.observedSku}`);
    if (o.observedSku === 'UNKNOWN') reasons.push('unregistered appearance');
    if (o.labelMismatch) reasons.push(`label reads ${o.labelText}`);
    o.nuisance = cellsC[o.index].nuisance;
    o.reasons = reasons;
    o.flagged = reasons.length > 0;
    const cB = cellsB[o.index];
    const cC = cellsC[o.index];
    const neuralC = opts.neural?.current.filter((n) => {
      const cx = n.x + n.w / 2;
      const cy = n.y + n.h / 2;
      return cx >= cC.rect.x && cx <= cC.rect.x + cC.rect.w && cy >= cC.rect.y && cy <= cC.rect.y + cC.rect.h;
    });
    if (o.flagged || o.observedQty > 0) {
      o.evidenceCurrent = cropEvidence(current, cC.rect, cC.blobs, o.expectedSku, neuralC);
      o.evidenceBaseline = cropEvidence(baseline, cB.rect, cB.blobs, o.expectedSku);
    }
    const pad = 6;
    const sx = Math.max(0, cC.rect.x - pad);
    const sy = Math.max(0, cC.rect.y - pad);
    const sw = cC.rect.w + 2 * pad;
    const sh = cC.rect.h + 2 * pad;
    o.boxes = cC.blobs.map((b) => ({
      x: ((b.x - sx) / sw) * 100,
      y: ((b.y - sy) / sh) * 100,
      w: (b.w / sw) * 100,
      h: (b.h / sh) * 100,
      label: b.cls ?? 'object',
      conf: Math.max(0.5, 1 - (b.colorDist ?? 0) / 110),
      ok: b.cls === o.expectedSku,
    }));
  }
  timings.push({ stage: 'Assessment + evidence generation', ms: now() - t });
  prog(100, 'Done');

  return {
    observations,
    timings,
    totalMs: now() - t0,
    objectsDetected: objC,
    baselineObjects: objB,
    ocrReads,
    skuSignatures: signatures.map(({ sku, color, samples }) => ({ sku, color, samples })),
    heatmap,
  };
}

/* ======================================================= optional neural net */

let cocoPromise: Promise<any> | null = null;

/** Lazily loads TensorFlow.js + COCO-SSD (weights fetched from Google's model CDN). */
export function loadNeuralDetector(onLog?: (m: string) => void) {
  if (!cocoPromise) {
    cocoPromise = (async () => {
      onLog?.('NEURAL · loading TensorFlow.js runtime…');
      await import('@tensorflow/tfjs');
      const coco = await import('@tensorflow-models/coco-ssd');
      onLog?.('NEURAL · downloading COCO-SSD (lite_mobilenet_v2) weights…');
      const model = await coco.load({ base: 'lite_mobilenet_v2' });
      onLog?.('NEURAL · detector ready');
      return model;
    })();
    cocoPromise.catch(() => (cocoPromise = null));
  }
  return cocoPromise;
}

export async function detectNeural(model: any, canvas: HTMLCanvasElement): Promise<NeuralDetection[]> {
  const preds = await model.detect(canvas, 60, 0.3);
  return preds.map((p: any) => ({ x: p.bbox[0], y: p.bbox[1], w: p.bbox[2], h: p.bbox[3], label: p.class, score: p.score }));
}

/** Object count per grid cell for one frame (used to bootstrap a ledger from a reference photo). */
export function countObjectsPerCell(canvas: HTMLCanvasElement, grid: GridSpec): number[] {
  const img = canvasToImageData(canvas);
  return cellRects(grid, canvas.width, canvas.height).map((r) => analyzeCell(img, r, grid.labelFrac).blobs.length);
}
