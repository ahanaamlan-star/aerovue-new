/**
 * Bridges the real CV pipeline to the AEROVUE engines and scores it against
 * ground truth (synthetic benchmark → measured precision / recall / F1).
 */

import type { InventoryItem, WarehouseBin, DetectedObject } from '../types';
import {
  RackScenario,
  FaultKind,
  FAULT_TO_ENGINE_TYPE,
  generateScenario,
  renderRack,
  rackGeometry,
  geometryToRoi,
} from './syntheticRack';
import { BinObservation, PipelineResult, PipelineOptions, runPipeline, SlotRef, GridSpec } from './cvPipeline';

export function scenarioInventory(scn: RackScenario): InventoryItem[] {
  return scn.slots
    .filter((s) => s.expectedSku)
    .map((s) => {
      const spec = scn.skus.find((k) => k.sku === s.expectedSku)!;
      return {
        sku: spec.sku,
        name: spec.name,
        category: spec.category,
        expectedQuantity: s.expectedQty,
        location: { warehouse: 'WH-01', zone: s.zone, rack: s.rack, shelf: s.shelf, bin: s.binNumber },
        criticality: spec.criticality,
        unitValueUsd: spec.unitValueUsd,
        reorderThreshold: 1,
        lastAuditedAt: new Date().toISOString().slice(0, 10),
      };
    });
}

export function scenarioSlots(scn: RackScenario): SlotRef[] {
  return scn.slots.map((s) => ({ binCode: s.binCode, row: s.row, col: s.col, expectedSku: s.expectedSku, expectedQty: s.expectedQty }));
}

/** Same classification precedence as the discrepancy engine (used for scoring + previews). */
export function predictType(o: BinObservation): string {
  if (o.expectedQty > 0 && o.observedQty === 0) return 'MISSING_ITEM';
  if (o.labelMismatch) return 'LABEL_MISMATCH';
  if (o.observedSku && o.observedSku !== 'UNKNOWN' && o.expectedSku && o.observedSku !== o.expectedSku) return 'WRONG_LOCATION';
  if (o.observedSku === 'UNKNOWN') return 'UNEXPECTED_ITEM';
  if (o.observedQty !== o.expectedQty) return 'QUANTITY_MISMATCH';
  return 'NO_DISCREPANCY';
}

export interface SlotMeta {
  binCode: string;
  zone: string;
  rack: string;
  shelf: number;
  binNumber: string;
  row: number;
  col: number;
  rows: number;
  cols: number;
}

export function observationsToBins(obs: BinObservation[], meta: SlotMeta[], frameId: string): WarehouseBin[] {
  return obs.map((o) => {
    const m = meta[o.index];
    let observedSku: string | null = o.observedSku;
    if (o.labelMismatch && o.observedQty > 0) observedSku = `LABEL MISMATCH (${o.labelText})`;
    else if (o.observedSku === 'UNKNOWN') observedSku = 'UNKNOWN ITEM (unregistered)';
    const boxes: DetectedObject[] = o.boxes.map((b, k) => ({
      id: `${o.binCode}-OBJ${k + 1}`,
      label: b.label,
      sku: b.label,
      confidence: b.conf,
      box: { x: b.x, y: b.y, width: b.w, height: b.h },
    }));
    return {
      id: `WH01-Z${m.zone}-R${m.rack}-S${m.shelf}-B${m.binNumber}`,
      displayCode: o.binCode,
      zone: m.zone,
      rack: m.rack,
      shelf: m.shelf,
      binNumber: m.binNumber,
      expectedSku: o.expectedSku,
      expectedQty: o.expectedQty,
      observedSku,
      observedQty: o.observedQty,
      currentStatus: 'NORMAL',
      spatialRegion: {
        normalizedX: (m.col / m.cols) * 100,
        normalizedY: (m.row / m.rows) * 100,
        normalizedW: 100 / m.cols,
        normalizedH: 100 / m.rows,
      },
      measurement: {
        source: 'LIVE_VISION',
        frameId,
        visionConfidence: o.visionConfidence,
        spatialConfidence: o.spatialConfidence,
        changeScore: o.changeScore,
        countMethod: o.countMethod,
        evidenceImage: o.evidenceCurrent,
        baselineImage: o.evidenceBaseline,
        boxes,
        labelText: o.labelText,
        labelConfidence: o.labelConfidence,
      },
    };
  });
}

/* ============================================== multi-frame confirmation */

export interface MultiFrameResult extends PipelineResult {
  frames: number;
  agreement: number[]; // per bin: fraction of frames agreeing with the final verdict
  overturned: number; // bins whose single-frame verdict was corrected by voting
}

/**
 * Runs the pipeline on several current frames of the same rack (re-scan passes),
 * then takes a per-bin majority vote on the discrepancy type and keeps the
 * least-occluded view as evidence. OCR runs once (on the first pass).
 */
export async function runMultiFrame(
  baseline: HTMLCanvasElement,
  currents: HTMLCanvasElement[],
  grid: GridSpec,
  slots: SlotRef[],
  opts: PipelineOptions
): Promise<MultiFrameResult> {
  const results: PipelineResult[] = [];
  for (let f = 0; f < currents.length; f++) {
    const sub: PipelineOptions = {
      ...opts,
      ocr: f === 0 ? opts.ocr : false,
      onProgress: opts.onProgress
        ? (p, st) => opts.onProgress!((f * 100 + p) / currents.length, `Pass ${f + 1}/${currents.length} · ${st}`)
        : undefined,
    };
    results.push(await runPipeline(baseline, currents[f], grid, slots, sub));
  }
  const first = results[0];
  if (results.length === 1) return { ...first, frames: 1, agreement: first.observations.map(() => 1), overturned: 0 };

  let overturned = 0;
  const agreement: number[] = [];
  const merged: BinObservation[] = first.observations.map((o0, i) => {
    const cands = results.map((r) => r.observations[i]);
    // label verdict comes from the OCR pass
    cands.forEach((c) => {
      c.labelText = o0.labelText;
      c.labelConfidence = o0.labelConfidence;
      c.labelMismatch = o0.labelMismatch;
    });
    const types = cands.map(predictType);
    const tally = new Map<string, number>();
    types.forEach((t) => tally.set(t, (tally.get(t) ?? 0) + 1));
    let best = types[0];
    tally.forEach((v, k) => {
      if (v > (tally.get(best) ?? 0)) best = k;
    });
    const agree = (tally.get(best) ?? 0) / cands.length;
    agreement.push(agree);
    if (types[0] !== best) overturned++;
    const pick = cands
      .map((c, k) => ({ c, k }))
      .filter(({ k }) => types[k] === best)
      .sort((a, b) => (a.c.nuisance ?? 0) - (b.c.nuisance ?? 0))[0].c;
    const out = { ...pick };
    out.visionConfidence = Math.max(0.5, Math.min(0.99, pick.visionConfidence * (0.75 + 0.25 * agree)));
    if (agree < 1) out.reasons = [...out.reasons, `${Math.round(agree * cands.length)}/${cands.length} passes agree`];
    out.flagged = best !== 'NO_DISCREPANCY';
    if (!out.flagged) out.reasons = [];
    return out;
  });

  return {
    ...first,
    observations: merged,
    timings: [
      ...first.timings,
      ...results.slice(1).map((r, k) => ({ stage: `Re-scan pass ${k + 2} (no OCR)`, ms: r.totalMs })),
    ],
    totalMs: results.reduce((a, r) => a + r.totalMs, 0),
    frames: results.length,
    agreement,
    overturned,
  };
}

/* ================================================================ scoring */

export interface ScoreRow {
  binCode: string;
  truth: FaultKind | null;
  truthType: string;
  predicted: string;
  detected: boolean;
  typeCorrect: boolean;
}

export interface Score {
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  precision: number;
  recall: number;
  f1: number;
  typeAccuracy: number;
  rows: ScoreRow[];
}

export function scoreAgainstTruth(scn: RackScenario, obs: BinObservation[], ocrEnabled: boolean): Score {
  const rows: ScoreRow[] = [];
  let tp = 0, fp = 0, fn = 0, tn = 0, typeOk = 0;
  for (const o of obs) {
    const f = scn.faults.find((x) => x.binCode === o.binCode) ?? null;
    // label faults are only observable when OCR is enabled
    const truth = f && (f.kind !== 'LABEL_MISMATCH' || ocrEnabled) ? f.kind : null;
    const truthType = truth ? FAULT_TO_ENGINE_TYPE[truth] : 'NO_DISCREPANCY';
    const predicted = predictType(o);
    const detected = predicted !== 'NO_DISCREPANCY';
    const typeCorrect = predicted === truthType;
    if (truth && detected) {
      tp++;
      if (typeCorrect) typeOk++;
    } else if (!truth && detected) fp++;
    else if (truth && !detected) fn++;
    else tn++;
    rows.push({ binCode: o.binCode, truth, truthType, predicted, detected, typeCorrect });
  }
  const precision = tp + fp ? tp / (tp + fp) : 1;
  const recall = tp + fn ? tp / (tp + fn) : 1;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  return { tp, fp, fn, tn, precision, recall, f1, typeAccuracy: tp ? typeOk / tp : 1, rows };
}

/* ============================================================== benchmark */

export interface BenchmarkRun {
  seed: number;
  noise: number;
  lighting: number;
  faults: number;
  score: Score;
  latencyMs: number;
}

export interface BenchmarkSummary {
  runs: BenchmarkRun[];
  precision: number;
  recall: number;
  f1: number;
  typeAccuracy: number;
  meanLatencyMs: number;
  binsEvaluated: number;
  faultsInjected: number;
  ocr: boolean;
  frames: number;
  stress: number;
}

export async function runBenchmark(
  n: number,
  opts: { rows: number; cols: number; faultCount: number; ocr: boolean; stress: number; frames?: number },
  onProgress?: (done: number, total: number, run?: BenchmarkRun) => void
): Promise<BenchmarkSummary> {
  const runs: BenchmarkRun[] = [];
  let tp = 0, fp = 0, fn = 0, typeOk = 0, bins = 0;
  for (let i = 0; i < n; i++) {
    const seed = 1000 + i * 7919;
    const scn = generateScenario({
      rows: opts.rows,
      cols: opts.cols,
      faultCount: opts.faultCount,
      seed,
      enabledFaults: opts.ocr ? undefined : ['MISSING', 'QTY_DROP', 'QTY_EXTRA', 'WRONG_LOCATION', 'UNEXPECTED'],
    });
    const noise = 0.08 + opts.stress * 0.3 * ((i % 5) / 4);
    const lighting = opts.stress * 0.45 * (((i * 37) % 9) / 4 - 1);
    const base = renderRack(scn, scn.baselineState, { noise: 0.1, seed });
    const frames = Math.max(1, opts.frames ?? 1);
    const curs = Array.from({ length: frames }, (_, f) =>
      renderRack(scn, scn.currentState, {
        noise,
        lighting,
        jitterPx: 3 * opts.stress,
        occlusion: opts.stress,
        blurPx: opts.stress > 0.6 ? 1.6 * opts.stress : 0,
        seed: seed + 1 + f * 104729,
      })
    );
    const g = rackGeometry(scn.rows, scn.cols);
    const grid: GridSpec = { roi: geometryToRoi(g), rows: scn.rows, cols: scn.cols, labelFrac: g.labelFrac };
    const res: PipelineResult = await runMultiFrame(base, curs, grid, scenarioSlots(scn), {
      mode: 'synthetic',
      ocr: opts.ocr,
      knownSkus: scn.skus.map((k) => k.sku),
    });
    const score = scoreAgainstTruth(scn, res.observations, opts.ocr);
    tp += score.tp;
    fp += score.fp;
    fn += score.fn;
    typeOk += score.typeAccuracy * score.tp;
    bins += res.observations.length;
    const run = { seed, noise, lighting, faults: scn.faults.length, score, latencyMs: res.totalMs };
    runs.push(run);
    onProgress?.(i + 1, n, run);
    await new Promise((r) => setTimeout(r, 0));
  }
  const precision = tp + fp ? tp / (tp + fp) : 1;
  const recall = tp + fn ? tp / (tp + fn) : 1;
  return {
    runs,
    precision,
    recall,
    f1: precision + recall ? (2 * precision * recall) / (precision + recall) : 0,
    typeAccuracy: tp ? typeOk / tp : 1,
    meanLatencyMs: runs.reduce((a, r) => a + r.latencyMs, 0) / Math.max(1, runs.length),
    binsEvaluated: bins,
    faultsInjected: runs.reduce((a, r) => a + r.faults, 0),
    ocr: opts.ocr,
    frames: Math.max(1, opts.frames ?? 1),
    stress: opts.stress,
  };
}
