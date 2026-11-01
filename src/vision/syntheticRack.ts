/**
 * AEROVUE Synthetic Rack Generator
 *
 * Renders photorealistic-enough rack-face images (baseline + current) with
 * KNOWN, seeded discrepancies. Because the ground truth is known exactly, the
 * real computer-vision pipeline can be scored with measured precision / recall.
 *
 * This is the "simulation-first" validation layer described in the AEROVUE deck.
 */

import type { ItemCriticality } from '../types';

export type FaultKind =
  | 'MISSING'
  | 'QTY_DROP'
  | 'QTY_EXTRA'
  | 'WRONG_LOCATION'
  | 'UNEXPECTED'
  | 'LABEL_MISMATCH';

export const FAULT_LABEL: Record<FaultKind, string> = {
  MISSING: 'Missing item',
  QTY_DROP: 'Quantity shortfall',
  QTY_EXTRA: 'Quantity surplus',
  WRONG_LOCATION: 'Wrong location',
  UNEXPECTED: 'Unexpected item',
  LABEL_MISMATCH: 'Label mismatch',
};

/** Engine discrepancy type expected for each injected fault (for scoring). */
export const FAULT_TO_ENGINE_TYPE: Record<FaultKind, string> = {
  MISSING: 'MISSING_ITEM',
  QTY_DROP: 'QUANTITY_MISMATCH',
  QTY_EXTRA: 'QUANTITY_MISMATCH',
  WRONG_LOCATION: 'WRONG_LOCATION',
  UNEXPECTED: 'UNEXPECTED_ITEM',
  LABEL_MISMATCH: 'LABEL_MISMATCH',
};

export interface SkuSpec {
  sku: string;
  name: string;
  category: string;
  color: [number, number, number];
  criticality: ItemCriticality;
  unitValueUsd: number;
}

export interface RackSlot {
  binCode: string; // e.g. V01-03
  row: number;
  col: number;
  zone: string;
  rack: string;
  shelf: number;
  binNumber: string;
  expectedSku: string | null;
  expectedQty: number;
}

export interface PhysicalBinState {
  sku: string | null; // what is physically in the bin (or 'UNKNOWN')
  qty: number;
  label: string | null; // what the shelf label says
}

export interface InjectedFault {
  kind: FaultKind;
  binCode: string;
  detail: string;
}

export interface RackScenario {
  id: string;
  seed: number;
  rows: number;
  cols: number;
  skus: SkuSpec[];
  slots: RackSlot[];
  baselineState: PhysicalBinState[];
  currentState: PhysicalBinState[];
  faults: InjectedFault[];
}

export interface RenderOptions {
  width?: number;
  height?: number;
  noise?: number; // 0..1 sensor noise
  lighting?: number; // -1..1 global exposure shift
  jitterPx?: number; // camera shake in px
  occlusion?: number; // 0..1 probability-scale of cables / glare / partial occluders
  blurPx?: number; // motion / focus blur
  seed?: number;
}

/* ------------------------------------------------------------------ RNG */
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PALETTE: [number, number, number][] = [
  [214, 69, 65], // red
  [46, 134, 222], // blue
  [39, 174, 96], // green
  [241, 196, 15], // yellow
  [142, 68, 173], // purple
  [230, 126, 34], // orange
  [26, 188, 156], // teal
  [236, 112, 160], // pink
  [127, 140, 141], // grey
  [52, 73, 94], // slate
];
const UNKNOWN_COLOR: [number, number, number] = [250, 250, 245]; // white foreign package

const NAMES = [
  ['Servo Actuator Kit', 'Avionics'],
  ['Li-Po Battery 6S', 'Power'],
  ['Carbon Prop Set', 'Airframe'],
  ['GNSS Module', 'Avionics'],
  ['Thermal Camera Core', 'Sensors'],
  ['Motor 2207 KV1750', 'Propulsion'],
  ['ESC 45A BLHeli', 'Propulsion'],
  ['Telemetry Radio', 'Comms'],
  ['LiDAR Range Unit', 'Sensors'],
  ['Fastener Pack M3', 'Hardware'],
];
const CRIT: ItemCriticality[] = ['MISSION_CRITICAL', 'HIGH', 'MEDIUM', 'HIGH', 'MISSION_CRITICAL', 'MEDIUM', 'HIGH', 'MEDIUM', 'HIGH', 'LOW'];
const VALUE = [180, 95, 40, 120, 650, 55, 48, 160, 420, 6];

/* ------------------------------------------------------------- Scenario */
export function generateScenario(opts: {
  rows?: number;
  cols?: number;
  faultCount?: number;
  seed?: number;
  enabledFaults?: FaultKind[];
}): RackScenario {
  const rows = opts.rows ?? 3;
  const cols = opts.cols ?? 6;
  const seed = opts.seed ?? Math.floor(Math.random() * 1e9);
  const rnd = mulberry32(seed);
  const enabled: FaultKind[] = opts.enabledFaults?.length
    ? opts.enabledFaults
    : ['MISSING', 'QTY_DROP', 'QTY_EXTRA', 'WRONG_LOCATION', 'UNEXPECTED', 'LABEL_MISMATCH'];

  const skuCount = Math.min(PALETTE.length, Math.max(4, Math.round((rows * cols) / 2.2)));
  const skus: SkuSpec[] = Array.from({ length: skuCount }, (_, i) => ({
    sku: `SKU-V${String(101 + i)}`,
    name: NAMES[i % NAMES.length][0],
    category: NAMES[i % NAMES.length][1],
    color: PALETTE[i],
    criticality: CRIT[i % CRIT.length],
    unitValueUsd: VALUE[i % VALUE.length],
  }));

  const slots: RackSlot[] = [];
  const baselineState: PhysicalBinState[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const binCode = `V0${r + 1}-${String(c + 1).padStart(2, '0')}`;
      const empty = rnd() < 0.12;
      const sku = empty ? null : skus[Math.floor(rnd() * skus.length)].sku;
      const qty = empty ? 0 : 2 + Math.floor(rnd() * 3); // 2..4
      slots.push({
        binCode,
        row: r,
        col: c,
        zone: 'V',
        rack: 'V01', // one rack face, shelves = rows
        shelf: r + 1,
        binNumber: String(c + 1).padStart(2, '0'),
        expectedSku: sku,
        expectedQty: qty,
      });
      baselineState.push({ sku, qty, label: sku });
    }
  }
  // make sure at least one empty bin exists (for unexpected-item faults)
  if (!slots.some((s) => s.expectedQty === 0)) {
    const i = Math.floor(rnd() * slots.length);
    slots[i].expectedSku = null;
    slots[i].expectedQty = 0;
    baselineState[i] = { sku: null, qty: 0, label: null };
  }

  const currentState: PhysicalBinState[] = baselineState.map((s) => ({ ...s }));
  const faults: InjectedFault[] = [];
  const used = new Set<number>();
  const target = opts.faultCount ?? 5;
  let guard = 0;
  while (faults.length < target && guard++ < 400) {
    const kind = enabled[Math.floor(rnd() * enabled.length)];
    const i = Math.floor(rnd() * slots.length);
    if (used.has(i)) continue;
    const slot = slots[i];
    const st = currentState[i];
    if (kind === 'UNEXPECTED') {
      if (slot.expectedQty !== 0) continue;
      st.sku = 'UNKNOWN';
      st.qty = 1;
      faults.push({ kind, binCode: slot.binCode, detail: 'Unregistered package placed in empty bin' });
    } else {
      if (slot.expectedQty === 0) continue;
      if (kind === 'MISSING') {
        st.qty = 0;
        st.sku = null;
        faults.push({ kind, binCode: slot.binCode, detail: `All ${slot.expectedQty} units of ${slot.expectedSku} removed` });
      } else if (kind === 'QTY_DROP') {
        if (slot.expectedQty < 2) continue;
        const drop = 1 + Math.floor(rnd() * (slot.expectedQty - 1));
        st.qty = slot.expectedQty - drop;
        faults.push({ kind, binCode: slot.binCode, detail: `${drop} unit(s) removed (${slot.expectedQty} → ${st.qty})` });
      } else if (kind === 'QTY_EXTRA') {
        if (slot.expectedQty >= 4) continue;
        st.qty = slot.expectedQty + 1;
        faults.push({ kind, binCode: slot.binCode, detail: `1 surplus unit (${slot.expectedQty} → ${st.qty})` });
      } else if (kind === 'WRONG_LOCATION') {
        // only SKUs that physically exist elsewhere on the rack can be "misplaced" here
        const stocked = new Set(baselineState.map((b) => b.sku).filter(Boolean) as string[]);
        const others = skus.filter((k) => k.sku !== slot.expectedSku && stocked.has(k.sku));
        if (!others.length) continue;
        const other = others[Math.floor(rnd() * others.length)];
        st.sku = other.sku;
        faults.push({ kind, binCode: slot.binCode, detail: `${other.sku} stocked where ${slot.expectedSku} belongs` });
      } else if (kind === 'LABEL_MISMATCH') {
        const others = skus.filter((k) => k.sku !== slot.expectedSku);
        const other = others[Math.floor(rnd() * others.length)];
        st.label = other.sku;
        faults.push({ kind, binCode: slot.binCode, detail: `Shelf label reads ${other.sku}, ledger expects ${slot.expectedSku}` });
      }
    }
    used.add(i);
  }

  return {
    id: `SCN-${seed.toString(36).toUpperCase()}`,
    seed,
    rows,
    cols,
    skus,
    slots,
    baselineState,
    currentState,
    faults,
  };
}

/* ------------------------------------------------------------ Geometry */
export interface RackGeometry {
  width: number;
  height: number;
  marginX: number;
  marginY: number;
  rows: number;
  cols: number;
  labelFrac: number; // fraction of each shelf cell used by the label beam
}

export function rackGeometry(rows: number, cols: number, width = 1280, height = 760): RackGeometry {
  return { width, height, marginX: 40, marginY: 36, rows, cols, labelFrac: 0.2 };
}

/** ROI in normalized coordinates — what the pipeline calibrates to. */
export function geometryToRoi(g: RackGeometry) {
  return {
    x0: g.marginX / g.width,
    y0: g.marginY / g.height,
    x1: (g.width - g.marginX) / g.width,
    y1: (g.height - g.marginY) / g.height,
  };
}

/* -------------------------------------------------------------- Render */
export function renderRack(
  scenario: RackScenario,
  state: PhysicalBinState[],
  opts: RenderOptions = {}
): HTMLCanvasElement {
  const g = rackGeometry(scenario.rows, scenario.cols, opts.width, opts.height);
  const rnd = mulberry32((opts.seed ?? scenario.seed) ^ 0x5f3759df);
  const canvas = document.createElement('canvas');
  canvas.width = g.width;
  canvas.height = g.height;
  const ctx = canvas.getContext('2d')!;

  // Warehouse wall / back panel
  const grad = ctx.createLinearGradient(0, 0, 0, g.height);
  grad.addColorStop(0, '#2b3442');
  grad.addColorStop(1, '#1d2430');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, g.width, g.height);

  const jx = (rnd() - 0.5) * 2 * (opts.jitterPx ?? 0);
  const jy = (rnd() - 0.5) * 2 * (opts.jitterPx ?? 0);
  ctx.save();
  ctx.translate(jx, jy);

  const innerW = g.width - 2 * g.marginX;
  const innerH = g.height - 2 * g.marginY;
  const cellW = innerW / g.cols;
  const cellH = innerH / g.rows;
  const labelH = cellH * g.labelFrac;

  // back panel of rack
  ctx.fillStyle = '#3a4556';
  ctx.fillRect(g.marginX, g.marginY, innerW, innerH);

  scenario.slots.forEach((slot, idx) => {
    const st = state[idx];
    const x = g.marginX + slot.col * cellW;
    const y = g.marginY + slot.row * cellH;
    const itemH = cellH - labelH;

    // items
    if (st.qty > 0) {
      const spec = scenario.skus.find((k) => k.sku === st.sku);
      const color = st.sku === 'UNKNOWN' || !spec ? UNKNOWN_COLOR : spec.color;
      const n = st.qty;
      const pad = cellW * 0.08;
      const gap = Math.max(10, cellW * 0.05);
      const bw = Math.min(cellW * 0.2, (cellW - 2 * pad - gap * (n - 1)) / n);
      const total = n * bw + (n - 1) * gap;
      let bx = x + (cellW - total) / 2;
      for (let k = 0; k < n; k++) {
        const bh = itemH * (0.55 + rnd() * 0.15);
        const by = y + itemH - bh - 4;
        // box body
        ctx.fillStyle = `rgb(${color[0]},${color[1]},${color[2]})`;
        ctx.fillRect(bx, by, bw, bh);
        // shading
        ctx.fillStyle = 'rgba(0,0,0,0.18)';
        ctx.fillRect(bx + bw * 0.78, by, bw * 0.22, bh);
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.fillRect(bx, by, bw, bh * 0.1);
        // tape
        ctx.fillStyle = 'rgba(0,0,0,0.12)';
        ctx.fillRect(bx + bw * 0.42, by, bw * 0.16, bh);
        // sticker
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.fillRect(bx + bw * 0.15, by + bh * 0.55, bw * 0.55, bh * 0.16);
        ctx.strokeStyle = 'rgba(0,0,0,0.35)';
        ctx.lineWidth = 1;
        ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
        bx += bw + gap;
      }
    }

    // beam with label
    const beamY = y + itemH;
    ctx.fillStyle = '#e07b2a';
    ctx.fillRect(x, beamY, cellW, labelH);
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(x, beamY + labelH - 4, cellW, 4);
    if (st.label) {
      const lw = cellW * 0.78;
      const lh = labelH * 0.66;
      const lx = x + (cellW - lw) / 2;
      const ly = beamY + (labelH - lh) / 2;
      ctx.fillStyle = '#fbfbf7';
      ctx.fillRect(lx, ly, lw, lh);
      ctx.fillStyle = '#111';
      const fs = Math.floor(lh * 0.62);
      ctx.font = `700 ${fs}px "Courier New", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(st.label, lx + lw / 2, ly + lh / 2 + 1);
    }
  });

  // uprights
  ctx.fillStyle = '#1f5fa8';
  for (let c = 0; c <= g.cols; c++) {
    ctx.fillRect(g.marginX + c * cellW - 5, g.marginY - 10, 10, innerH + 20);
  }

  // real-world nuisances: hanging cables, specular glare, partial occluders
  const occ = opts.occlusion ?? 0;
  if (occ > 0) {
    scenario.slots.forEach((slot) => {
      const x = g.marginX + slot.col * cellW;
      const y = g.marginY + slot.row * cellH;
      const r = rnd();
      if (r < occ * 0.12) {
        // dark cable crossing the bin
        ctx.strokeStyle = 'rgba(15,15,18,0.85)';
        ctx.lineWidth = 6 + rnd() * 6;
        ctx.beginPath();
        ctx.moveTo(x + rnd() * cellW, y);
        ctx.quadraticCurveTo(x + cellW / 2, y + cellH * 0.6, x + rnd() * cellW, y + cellH * 0.8);
        ctx.stroke();
      } else if (r < occ * 0.24) {
        // specular glare blob
        const gx = x + cellW * (0.2 + rnd() * 0.6);
        const gy = y + cellH * (0.3 + rnd() * 0.4);
        const rad = cellW * (0.18 + rnd() * 0.15);
        const gr = ctx.createRadialGradient(gx, gy, 2, gx, gy, rad);
        gr.addColorStop(0, 'rgba(255,255,250,0.85)');
        gr.addColorStop(1, 'rgba(255,255,250,0)');
        ctx.fillStyle = gr;
        ctx.fillRect(gx - rad, gy - rad, rad * 2, rad * 2);
      } else if (r < occ * 0.32) {
        // partial occluder (pallet wrap / passing trolley) covering one side
        ctx.fillStyle = 'rgba(70,70,74,0.95)';
        ctx.fillRect(x + cellW * (rnd() < 0.5 ? 0 : 0.62), y + cellH * 0.15, cellW * 0.38, cellH * 0.6);
      }
    });
  }
  ctx.restore();

  if (opts.blurPx && opts.blurPx > 0) {
    const tmp = document.createElement('canvas');
    tmp.width = g.width;
    tmp.height = g.height;
    const t2 = tmp.getContext('2d')!;
    t2.filter = `blur(${opts.blurPx}px)`;
    t2.drawImage(canvas, 0, 0);
    ctx.clearRect(0, 0, g.width, g.height);
    ctx.drawImage(tmp, 0, 0);
  }

  // lighting + sensor noise
  const light = opts.lighting ?? 0;
  const noise = opts.noise ?? 0.15;
  if (light !== 0 || noise > 0) {
    const img = ctx.getImageData(0, 0, g.width, g.height);
    const d = img.data;
    const gain = 1 + light * 0.25;
    const amp = noise * 26;
    for (let i = 0; i < d.length; i += 4) {
      const n = (rnd() - 0.5) * 2 * amp;
      d[i] = clamp(d[i] * gain + n);
      d[i + 1] = clamp(d[i + 1] * gain + n);
      d[i + 2] = clamp(d[i + 2] * gain + n);
    }
    // vignette
    const cx = g.width / 2;
    const cy = g.height / 2;
    const maxD = Math.hypot(cx, cy);
    for (let y = 0; y < g.height; y += 1) {
      for (let x = 0; x < g.width; x += 1) {
        const f = 1 - 0.18 * Math.pow(Math.hypot(x - cx, y - cy) / maxD, 2);
        const i = (y * g.width + x) * 4;
        d[i] *= f;
        d[i + 1] *= f;
        d[i + 2] *= f;
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  return canvas;
}

function clamp(v: number) {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}
