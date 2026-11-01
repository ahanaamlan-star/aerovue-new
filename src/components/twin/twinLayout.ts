/**
 * AEROVUE 3D Digital Twin — layout + flight-path geometry.
 *
 * Converts whatever bins are in the mission ledger (demo WH-01, a Live Vision
 * scan, or an imported inventory) into physical rack geometry, then plans the
 * UAV rack-face sweep using the camera-coverage model from the AEROVUE deck:
 *
 *   W = 2·D·tan(HFOV/2)      L = 2·D·tan(VFOV/2)      step = (1 − overlap)·W
 */

import type { WarehouseBin, DiscrepancyRecord } from '../../types';

export const DIM = {
  binW: 1.25, // m, slot width
  shelfH: 1.15, // m, shelf pitch
  depth: 1.0, // m, rack depth
  baseH: 0.25, // m, first beam height
  aisle: 4.2, // m, aisle width between rack rows
  rackGap: 0.9, // m, gap between neighbouring racks in a row
};

export interface Slot {
  key: string;
  rackKey: string;
  shelf: number; // 1-based
  col: number; // 1-based
  center: [number, number, number]; // world position of the slot centre
  bin: WarehouseBin | null; // ledger bin, or null for unmonitored slot
  disc: DiscrepancyRecord | null;
}

export interface RackLayout {
  key: string;
  zone: string;
  rack: string;
  shelves: number;
  cols: number;
  origin: [number, number, number]; // front-left-bottom corner
  width: number;
  height: number;
  faceZ: number; // z of the rack face (aisle side)
  slots: Slot[];
}

export interface TwinLayout {
  racks: RackLayout[];
  slots: Slot[];
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number; maxY: number };
}

const binIndex = (b: WarehouseBin) => {
  const m = String(b.binNumber).match(/(\d+)/);
  return m ? Math.max(1, parseInt(m[1], 10)) : 1;
};

export function buildLayout(bins: WarehouseBin[], discrepancies: DiscrepancyRecord[]): TwinLayout {
  const byRack = new Map<string, WarehouseBin[]>();
  bins.forEach((b) => {
    const k = `${b.zone}|${b.rack}`;
    if (!byRack.has(k)) byRack.set(k, []);
    byRack.get(k)!.push(b);
  });
  const zones = [...new Set(bins.map((b) => b.zone))].sort();
  const racks: RackLayout[] = [];
  const slots: Slot[] = [];
  const discByBin = new Map<string, DiscrepancyRecord>();
  discrepancies.forEach((d) => {
    const k = d.location?.binDisplay;
    if (k && !discByBin.has(k)) discByBin.set(k, d);
  });

  zones.forEach((zone, zi) => {
    const rackKeys = [...byRack.keys()].filter((k) => k.startsWith(`${zone}|`)).sort();
    let x = 0;
    rackKeys.forEach((rk) => {
      const rb = byRack.get(rk)!;
      const shelves = Math.max(3, ...rb.map((b) => b.shelf || 1));
      const cols = Math.max(4, ...rb.map(binIndex));
      const width = cols * DIM.binW;
      const height = DIM.baseH + shelves * DIM.shelfH;
      // zones are rack rows; every row faces +Z (the aisle the UAV flies in)
      const z = -zi * (DIM.depth + DIM.aisle);
      const rack: RackLayout = {
        key: rk,
        zone,
        rack: rb[0].rack,
        shelves,
        cols,
        origin: [x, 0, z - DIM.depth],
        width,
        height,
        faceZ: z,
        slots: [],
      };
      for (let s = 1; s <= shelves; s++) {
        for (let c = 1; c <= cols; c++) {
          const bin = rb.find((b) => (b.shelf || 1) === s && binIndex(b) === c) ?? null;
          const slot: Slot = {
            key: `${rk}|${s}|${c}`,
            rackKey: rk,
            shelf: s,
            col: c,
            center: [x + (c - 0.5) * DIM.binW, DIM.baseH + (s - 0.5) * DIM.shelfH, z - DIM.depth / 2],
            bin,
            disc: bin ? discByBin.get(bin.displayCode) ?? null : null,
          };
          rack.slots.push(slot);
          slots.push(slot);
        }
      }
      racks.push(rack);
      x += width + DIM.rackGap;
    });
  });

  // centre the facility on the origin
  const maxX = Math.max(1, ...racks.map((r) => r.origin[0] + r.width));
  const shiftX = -maxX / 2;
  const minZRaw = Math.min(0, ...racks.map((r) => r.origin[2]));
  const shiftZ = -minZRaw / 2;
  racks.forEach((r) => {
    r.origin = [r.origin[0] + shiftX, 0, r.origin[2] + shiftZ];
    r.faceZ += shiftZ;
  });
  slots.forEach((s) => (s.center = [s.center[0] + shiftX, s.center[1], s.center[2] + shiftZ]));
  return {
    racks,
    slots,
    bounds: {
      minX: shiftX - 2,
      maxX: maxX + shiftX + 2,
      minZ: minZRaw + shiftZ - 2,
      maxZ: shiftZ + DIM.aisle,
      maxY: Math.max(3, ...racks.map((r) => r.height)),
    },
  };
}

/* ------------------------------------------------------------ coverage */

export interface CoverageModel {
  standoff: number; // D, m
  hfov: number; // deg
  vfov: number; // deg
  W: number; // footprint width, m
  L: number; // footprint height, m
  area: number;
  gsdMmPx: number; // at 1920 px horizontal
  step: number; // advance per frame at overlap
}

export function coverage(standoff: number, hfov: number, overlap = 0.3, aspect = 9 / 16): CoverageModel {
  const h = (hfov * Math.PI) / 180;
  const v = 2 * Math.atan(Math.tan(h / 2) * aspect);
  const W = 2 * standoff * Math.tan(h / 2);
  const L = 2 * standoff * Math.tan(v / 2);
  return {
    standoff,
    hfov,
    vfov: (v * 180) / Math.PI,
    W,
    L,
    area: W * L,
    gsdMmPx: (W / 1920) * 1000,
    step: (1 - overlap) * W,
  };
}

/* ---------------------------------------------------------- flight path */

export interface Waypoint {
  p: [number, number, number];
  rackKey: string | null;
  shelf: number | null;
}

/**
 * Serpentine rack-face sweep: for every rack, fly one pass per shelf band the
 * camera footprint cannot cover in a single pass, alternating direction.
 */
export function planPath(layout: TwinLayout, cov: CoverageModel): Waypoint[] {
  const wps: Waypoint[] = [];
  const dock: [number, number, number] = [layout.bounds.minX + 0.5, 0.4, layout.bounds.maxZ - 0.6];
  wps.push({ p: dock, rackKey: null, shelf: null });
  let dir = 1;
  layout.racks.forEach((r) => {
    const z = r.faceZ + cov.standoff;
    const bands = Math.max(1, Math.ceil((r.height - DIM.baseH) / Math.max(0.4, cov.L * 0.85)));
    const x0 = r.origin[0] + Math.min(cov.W / 2, r.width / 2) * 0.6;
    const x1 = r.origin[0] + r.width - Math.min(cov.W / 2, r.width / 2) * 0.6;
    for (let b = 0; b < bands; b++) {
      const y = DIM.baseH + ((b + 0.5) * (r.height - DIM.baseH)) / bands;
      const a: [number, number, number] = [dir > 0 ? x0 : x1, y, z];
      const c: [number, number, number] = [dir > 0 ? x1 : x0, y, z];
      wps.push({ p: a, rackKey: r.key, shelf: b + 1 });
      wps.push({ p: c, rackKey: r.key, shelf: b + 1 });
      dir = -dir;
    }
  });
  wps.push({ p: [dock[0], 1.2, dock[2]], rackKey: null, shelf: null });
  wps.push({ p: dock, rackKey: null, shelf: null });
  return wps;
}

export function pathLength(wps: Waypoint[]) {
  let L = 0;
  for (let i = 1; i < wps.length; i++) {
    const [a, b] = [wps[i - 1].p, wps[i].p];
    L += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  }
  return L;
}

/** Position along the path at distance s (metres). */
export function sampleAt(wps: Waypoint[], s: number) {
  let acc = 0;
  for (let i = 1; i < wps.length; i++) {
    const a = wps[i - 1].p;
    const b = wps[i].p;
    const seg = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (acc + seg >= s || i === wps.length - 1) {
      const t = seg > 0 ? Math.min(1, Math.max(0, (s - acc) / seg)) : 1;
      return {
        p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t] as [number, number, number],
        heading: Math.atan2(b[0] - a[0], b[2] - a[2]),
        scanning: wps[i].rackKey !== null && wps[i - 1].rackKey === wps[i].rackKey,
        rackKey: wps[i].rackKey,
        segment: i,
      };
    }
    acc += seg;
  }
  const last = wps[wps.length - 1];
  return { p: last.p, heading: 0, scanning: false, rackKey: null, segment: wps.length - 1 };
}

/** Which slots are inside the camera footprint for a UAV at p looking at rack face. */
export function slotsInView(layout: TwinLayout, p: [number, number, number], cov: CoverageModel, rackKey: string | null) {
  if (!rackKey) return [] as Slot[];
  return layout.slots.filter(
    (s) => s.rackKey === rackKey && Math.abs(s.center[0] - p[0]) <= cov.W / 2 && Math.abs(s.center[1] - p[1]) <= cov.L / 2
  );
}

export const STATUS_COLOR: Record<string, string> = {
  NORMAL: '#39D98A',
  WARNING: '#F5B942',
  HIGH_RISK: '#FF8A3D',
  CRITICAL: '#FF5C6C',
};

export function skuColor(sku: string | null | undefined): string {
  if (!sku) return '#8FA4B8';
  if (/UNKNOWN|Extraneous/i.test(sku)) return '#F4F7FA';
  let h = 0;
  for (let i = 0; i < sku.length; i++) h = (h * 31 + sku.charCodeAt(i)) >>> 0;
  const hue = h % 360;
  return `hsl(${hue}, 55%, 52%)`;
}
