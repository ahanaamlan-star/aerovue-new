import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Aperture,
  Play,
  RefreshCw,
  Upload,
  Camera,
  Eye,
  EyeOff,
  Cpu,
  ScanText,
  Layers,
  CheckCircle2,
  XCircle,
  Send,
  Gauge,
  FlaskConical,
  Grid3x3,
  Image as ImageIcon,
  Brain,
  FileDown,
  Info,
  Wand2,
} from 'lucide-react';
import type { InventoryItem, WarehouseBin } from '../../types';
import {
  generateScenario,
  renderRack,
  rackGeometry,
  geometryToRoi,
  RackScenario,
  FAULT_LABEL,
  FaultKind,
} from '../../vision/syntheticRack';
import {
  GridSpec,
  SlotRef,
  loadImageToCanvas,
  matchSize,
  countObjectsPerCell,
  loadNeuralDetector,
  detectNeural,
  NeuralDetection,
  cellRects,
} from '../../vision/cvPipeline';
import {
  runMultiFrame,
  MultiFrameResult,
  scoreAgainstTruth,
  Score,
  predictType,
  scenarioSlots,
  scenarioInventory,
  observationsToBins,
  SlotMeta,
  runBenchmark,
  BenchmarkSummary,
} from '../../vision/visionScan';

import { CameraCapture } from './CameraCapture';
import type { BinObservation } from '../../vision/cvPipeline';
import type { InjectedFault } from '../../vision/syntheticRack';

type Source = 'synthetic' | 'photo';
type View = 'baseline' | 'current' | 'heatmap';

export const TYPE_COLOR: Record<string, string> = {
  MISSING_ITEM: '#FF5C6C',
  QUANTITY_MISMATCH: '#F5B942',
  WRONG_LOCATION: '#B07CFF',
  UNEXPECTED_ITEM: '#4DA3FF',
  LABEL_MISMATCH: '#39D9C8',
  NO_DISCREPANCY: '#39D98A',
};
const TYPE_SHORT: Record<string, string> = {
  MISSING_ITEM: 'MISSING',
  QUANTITY_MISMATCH: 'QTY',
  WRONG_LOCATION: 'WRONG LOC',
  UNEXPECTED_ITEM: 'UNEXPECTED',
  LABEL_MISMATCH: 'LABEL',
};

interface Props {
  onCommit: (bins: WarehouseBin[], inventory: InventoryItem[], meta: { label: string; frames: number }) => Promise<void>;
  onOpenDiscrepancies: () => void;
  onOpenTwin?: () => void;
}

interface LedgerCell {
  sku: string;
  qty: number;
}

const panel = 'rounded-lg border border-[#24364A] bg-[#0D1B2A]';
const h3 = 'text-[11px] font-bold text-[#F4F7FA] uppercase tracking-wider flex items-center gap-1.5';

export const LiveVisionLab: React.FC<Props> = ({ onCommit, onOpenDiscrepancies, onOpenTwin }) => {
  /* ------------------------------------------------------------- state */
  const [source, setSource] = useState<Source>('synthetic');
  const [view, setView] = useState<View>('current');
  const [showOverlay, setShowOverlay] = useState(true);

  // synthetic
  const [rows, setRows] = useState(3);
  const [cols, setCols] = useState(6);
  const [faultCount, setFaultCount] = useState(5);
  const [stress, setStress] = useState(0.35);
  const [scenario, setScenario] = useState<RackScenario | null>(null);
  const [revealTruth, setRevealTruth] = useState(false);

  // photo
  const [photoBase, setPhotoBase] = useState<string | null>(null);
  const [photoCur, setPhotoCur] = useState<string | null>(null);
  const [roi, setRoi] = useState({ x0: 0.04, y0: 0.06, x1: 0.96, y1: 0.94 });
  const [pRows, setPRows] = useState(2);
  const [pCols, setPCols] = useState(3);
  const [labelFrac, setLabelFrac] = useState(0.18);
  const [ledger, setLedger] = useState<LedgerCell[]>([]);
  const [camTarget, setCamTarget] = useState<null | 'baseline' | 'current'>(null);
  const [photoDims, setPhotoDims] = useState<{ w: number; h: number } | null>(null);

  // pipeline options
  const [ocr, setOcr] = useState(true);
  const [frames, setFrames] = useState(3);
  const [neural, setNeural] = useState(false);

  // run state
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState('Idle');
  const [logs, setLogs] = useState<string[]>([]);
  const [result, setResult] = useState<MultiFrameResult | null>(null);
  const [score, setScore] = useState<Score | null>(null);
  const [neuralDets, setNeuralDets] = useState<NeuralDetection[] | null>(null);
  const [committed, setCommitted] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);

  // benchmark
  const [benchN, setBenchN] = useState(12);
  const [benchStress, setBenchStress] = useState(0.5);
  const [benchFrames, setBenchFrames] = useState(3);
  const [benchOcr, setBenchOcr] = useState(false);
  const [benchProgress, setBenchProgress] = useState<string | null>(null);
  const [bench, setBench] = useState<BenchmarkSummary[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('aerovue.benchmarks') || '[]');
    } catch {
      return [];
    }
  });

  // canvases + display urls
  const canv = useRef<{ base: HTMLCanvasElement | null; cur: HTMLCanvasElement[] }>({ base: null, cur: [] });
  const [imgs, setImgs] = useState<{ base: string; cur: string[]; w: number; h: number } | null>(null);

  const log = useCallback((m: string) => {
    const t = new Date().toLocaleTimeString([], { hour12: false });
    setLogs((l) => [...l.slice(-120), `${t}  ${m}`]);
  }, []);

  /* ---------------------------------------------------- synthetic scene */
  const buildScene = useCallback(
    (seed?: number) => {
      const scn = generateScenario({ rows, cols, faultCount, seed: seed ?? Math.floor(Math.random() * 1e9) });
      const base = renderRack(scn, scn.baselineState, { noise: 0.1, seed: scn.seed });
      const cur = Array.from({ length: 3 }, (_, f) =>
        renderRack(scn, scn.currentState, {
          noise: 0.08 + stress * 0.3,
          lighting: stress * 0.4 * (f % 2 ? -0.6 : 1),
          jitterPx: 3 * stress,
          occlusion: stress,
          blurPx: stress > 0.6 ? 1.6 * stress : 0,
          seed: scn.seed + 1 + f * 104729,
        })
      );
      canv.current = { base, cur };
      setImgs({ base: base.toDataURL('image/jpeg', 0.86), cur: cur.map((c) => c.toDataURL('image/jpeg', 0.86)), w: base.width, h: base.height });
      setScenario(scn);
      setResult(null);
      setScore(null);
      setCommitted(false);
      setSelected(null);
      setNeuralDets(null);
      log(`SENSE · synthetic rack ${scn.id} rendered (${rows}×${cols} bins, ${scn.faults.length} hidden faults, stress ${Math.round(stress * 100)}%)`);
    },
    [rows, cols, faultCount, stress, log]
  );

  useEffect(() => {
    if (source === 'synthetic') buildScene(20261011);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* --------------------------------------------------------- photo mode */
  const photoGrid: GridSpec = useMemo(() => ({ roi, rows: pRows, cols: pCols, labelFrac }), [roi, pRows, pCols, labelFrac]);

  useEffect(() => {
    setLedger((old) => {
      const n = pRows * pCols;
      return Array.from({ length: n }, (_, i) => old[i] ?? { sku: `SKU-P${Math.floor(i / pCols) + 1}${(i % pCols) + 1}`, qty: 0 });
    });
  }, [pRows, pCols]);

  useEffect(() => {
    if (!photoBase) return;
    const im = new Image();
    im.onload = () => setPhotoDims({ w: im.naturalWidth, h: im.naturalHeight });
    im.src = photoBase;
  }, [photoBase]);

  const readFile = (f: File, cb: (url: string) => void) => {
    const r = new FileReader();
    r.onload = () => cb(String(r.result));
    r.readAsDataURL(f);
  };

  const learnLedger = async () => {
    if (!photoBase) return;
    const c = await loadImageToCanvas(photoBase);
    const counts = countObjectsPerCell(c, photoGrid);
    setLedger((l) => l.map((cell, i) => ({ ...cell, qty: counts[i] ?? cell.qty })));
    log(`CORRELATE · ledger bootstrapped from reference photo: ${counts.reduce((a, b) => a + b, 0)} objects across ${counts.length} bins`);
  };

  const loadSamplePair = () => {
    // a synthetic pair exported as photos — lets judges try photo mode instantly
    const scn = generateScenario({ rows: 2, cols: 3, faultCount: 2, seed: 777, enabledFaults: ['MISSING', 'QTY_DROP', 'UNEXPECTED'] });
    const b = renderRack(scn, scn.baselineState, { noise: 0.12, seed: 777 });
    const c = renderRack(scn, scn.currentState, { noise: 0.18, lighting: 0.15, seed: 778 });
    const g = rackGeometry(2, 3);
    setRoi(geometryToRoi(g));
    setPRows(2);
    setPCols(3);
    setLabelFrac(g.labelFrac);
    setLedger(scn.slots.map((s) => ({ sku: s.expectedSku ?? '', qty: s.expectedQty })));
    setPhotoBase(b.toDataURL('image/jpeg', 0.9));
    setPhotoCur(c.toDataURL('image/jpeg', 0.9));
    log('SENSE · sample photo pair loaded (2×3 rack). Ledger pre-filled from the reference scan.');
  };

  /* ------------------------------------------------------------ RUN */
  const run = async () => {
    if (running) return;
    setRunning(true);
    setResult(null);
    setScore(null);
    setCommitted(false);
    setSelected(null);
    setProgress(0);
    log('━━━━━━━━ AEROVUE pipeline started ━━━━━━━━');
    try {
      let base: HTMLCanvasElement;
      let curs: HTMLCanvasElement[];
      let grid: GridSpec;
      let slots: SlotRef[];
      let known: string[];
      if (source === 'synthetic') {
        if (!scenario || !canv.current.base) throw new Error('Generate a rack scene first.');
        base = canv.current.base;
        curs = canv.current.cur.slice(0, frames);
        const g = rackGeometry(scenario.rows, scenario.cols);
        grid = { roi: geometryToRoi(g), rows: scenario.rows, cols: scenario.cols, labelFrac: g.labelFrac };
        slots = scenarioSlots(scenario);
        known = scenario.skus.map((k) => k.sku);
      } else {
        if (!photoBase || !photoCur) throw new Error('Add a reference photo and a current photo first.');
        base = await loadImageToCanvas(photoBase);
        curs = [matchSize(await loadImageToCanvas(photoCur), base)];
        canv.current = { base, cur: curs };
        setImgs({ base: photoBase, cur: [photoCur], w: base.width, h: base.height });
        grid = photoGrid;
        slots = ledger.map((l, i) => ({
          binCode: `P0${Math.floor(i / pCols) + 1}-${String((i % pCols) + 1).padStart(2, '0')}`,
          row: Math.floor(i / pCols),
          col: i % pCols,
          expectedSku: l.qty > 0 && l.sku ? l.sku.toUpperCase() : null,
          expectedQty: l.qty,
        }));
        known = slots.map((s) => s.expectedSku).filter(Boolean) as string[];
      }

      let neuralPair: { baseline: NeuralDetection[]; current: NeuralDetection[] } | null = null;
      if (source === 'photo' && neural) {
        try {
          setStage('Loading neural detector');
          const model = await loadNeuralDetector(log);
          const nb = await detectNeural(model, base);
          const nc = await detectNeural(model, curs[0]);
          neuralPair = { baseline: nb, current: nc };
          setNeuralDets(nc);
          log(`DETECT · COCO-SSD found ${nb.length} objects (reference) / ${nc.length} (current)`);
        } catch (e: any) {
          log(`NEURAL · detector unavailable (${e?.message ?? e}) — falling back to classical CV`);
        }
      }

      const res = await runMultiFrame(base, curs, grid, slots, {
        mode: source,
        ocr,
        knownSkus: known,
        neural: neuralPair,
        onLog: log,
        onProgress: (p, st) => {
          setProgress(p);
          setStage(st);
        },
      });
      setResult(res);
      const flagged = res.observations.filter((o) => o.flagged).length;
      log(`ASSESS · ${flagged} bins flagged · ${res.frames} pass(es) · ${res.overturned} single-frame verdict(s) corrected by voting · ${res.totalMs.toFixed(0)} ms`);
      if (source === 'synthetic' && scenario) {
        const sc = scoreAgainstTruth(scenario, res.observations, ocr);
        setScore(sc);
        log(`VALIDATE · vs ground truth → precision ${(sc.precision * 100).toFixed(0)}% · recall ${(sc.recall * 100).toFixed(0)}% · F1 ${(sc.f1 * 100).toFixed(0)}%`);
      }
      setStage('Complete');
      setView('current');
    } catch (e: any) {
      log(`ERROR · ${e?.message ?? e}`);
      setStage('Error');
    } finally {
      setRunning(false);
      setProgress(100);
    }
  };

  /* --------------------------------------------------------- COMMIT */
  const commit = async () => {
    if (!result) return;
    let meta: SlotMeta[];
    let inventory: InventoryItem[];
    let label: string;
    if (source === 'synthetic' && scenario) {
      meta = scenario.slots.map((s) => ({ binCode: s.binCode, zone: s.zone, rack: s.rack, shelf: s.shelf, binNumber: s.binNumber, row: s.row, col: s.col, rows: scenario.rows, cols: scenario.cols }));
      inventory = scenarioInventory(scenario);
      label = scenario.id;
    } else {
      meta = ledger.map((_, i) => {
        const r = Math.floor(i / pCols);
        const c = i % pCols;
        return { binCode: `P0${r + 1}-${String(c + 1).padStart(2, '0')}`, zone: 'P', rack: 'P01', shelf: r + 1, binNumber: String(c + 1).padStart(2, '0'), row: r, col: c, rows: pRows, cols: pCols };
      });
      inventory = ledger
        .map((l, i) => ({ l, m: meta[i] }))
        .filter(({ l }) => l.qty > 0 && l.sku)
        .map(({ l, m }) => ({
          sku: l.sku.toUpperCase(),
          name: `Photo-audited item ${l.sku.toUpperCase()}`,
          category: 'Field audit',
          expectedQuantity: l.qty,
          location: { warehouse: 'WH-01', zone: 'P', rack: m.rack, shelf: m.shelf, bin: m.binNumber },
          criticality: 'HIGH' as const,
          unitValueUsd: 100,
          reorderThreshold: 1,
        }));
      label = 'Photo audit';
    }
    const frameId = `LV-${Date.now().toString(36).toUpperCase()}`;
    const bins = observationsToBins(result.observations, meta, frameId);
    await onCommit(bins, inventory, { label, frames: result.frames });
    setCommitted(true);
    log(`DECIDE · scan committed to mission ledger → discrepancy queue updated (${bins.length} bins)`);
  };

  /* ------------------------------------------------------- BENCHMARK */
  const doBenchmark = async () => {
    setBenchProgress('Starting…');
    const t = performance.now();
    const res = await runBenchmark(
      benchN,
      { rows: 3, cols: 6, faultCount: 5, ocr: benchOcr, stress: benchStress, frames: benchFrames },
      (d, n) => setBenchProgress(`Scenario ${d}/${n}`)
    );
    const slim = { ...res, runs: res.runs.map((r) => ({ ...r, score: { ...r.score, rows: [] } })) };
    const next = [slim, ...bench].slice(0, 6);
    setBench(next);
    try {
      localStorage.setItem('aerovue.benchmarks', JSON.stringify(next));
    } catch {
      /* ignore */
    }
    setBenchProgress(null);
    log(`BENCHMARK · ${benchN} scenarios in ${((performance.now() - t) / 1000).toFixed(1)} s → F1 ${(res.f1 * 100).toFixed(1)}%`);
  };

  /* --------------------------------------------------------- derived */
  const grid: GridSpec | null = useMemo(() => {
    if (source === 'synthetic' && scenario) {
      const g = rackGeometry(scenario.rows, scenario.cols);
      return { roi: geometryToRoi(g), rows: scenario.rows, cols: scenario.cols, labelFrac: g.labelFrac };
    }
    if (source === 'photo') return photoGrid;
    return null;
  }, [source, scenario, photoGrid]);

  const dims = source === 'photo' && !result ? (photoDims ? { w: photoDims.w, h: photoDims.h } : null) : imgs ? { w: imgs.w, h: imgs.h } : null;
  const rects = grid && dims ? cellRects(grid, dims.w, dims.h) : [];
  const displayImg =
    source === 'photo' && !result
      ? view === 'baseline'
        ? photoBase
        : photoCur ?? photoBase
      : imgs
      ? view === 'baseline'
        ? imgs.base
        : imgs.cur[0]
      : null;

  const flagged = result ? result.observations.filter((o) => o.flagged) : [];
  const stageIdx = !running && result ? 5 : progress < 25 ? 1 : progress < 55 ? 2 : progress < 92 ? 3 : 4;
  const truthFor = (bin: string) => scenario?.faults.find((f) => f.binCode === bin);

  /* ============================================================ RENDER */
  return (
    <div className="space-y-4">
      {/* Title */}
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-3 border-b border-[#24364A] pb-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl font-bold tracking-tight text-[#F4F7FA] font-display">LIVE VISION LAB</h1>
            <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-[#39D98A]/15 text-[#39D98A] border border-[#39D98A]/40">REAL IN-BROWSER INFERENCE</span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#122438] text-[#8FA4B8] border border-[#24364A]">NO SERVER · NO MOCK DATA</span>
          </div>
          <p className="text-xs text-[#8FA4B8] font-mono mt-1">
            Segmentation · object counting · appearance matching · shelf-label OCR · multi-frame confirmation → AEROVUE discrepancy engine
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={run}
            disabled={running}
            className="flex items-center gap-1.5 px-4 py-2 rounded bg-[#4DA3FF] hover:bg-[#6cb4ff] text-[#07111F] text-xs font-bold disabled:opacity-50"
          >
            {running ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            {running ? `RUNNING · ${Math.round(progress)}%` : 'RUN AEROVUE PIPELINE'}
          </button>
          <button
            onClick={commit}
            disabled={!result || committed || running}
            className="flex items-center gap-1.5 px-3 py-2 rounded border border-[#39D98A]/60 text-[#39D98A] hover:bg-[#39D98A]/10 text-xs font-bold disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5" /> {committed ? 'COMMITTED' : 'COMMIT TO MISSION LEDGER'}
          </button>
          {committed && (
            <button onClick={onOpenDiscrepancies} className="px-3 py-2 rounded bg-[#122438] border border-[#24364A] text-xs text-[#F4F7FA] font-bold hover:border-[#4DA3FF]">
              OPEN DISCREPANCY QUEUE →
            </button>
          )}
          {committed && onOpenTwin && (
            <button onClick={onOpenTwin} className="px-3 py-2 rounded bg-[#4DA3FF]/15 border border-[#4DA3FF]/50 text-xs text-[#4DA3FF] font-bold hover:bg-[#4DA3FF]/25">
              VIEW IN 3D TWIN →
            </button>
          )}
        </div>
      </div>

      {/* Stage rail */}
      <div className={`${panel} px-4 py-3`}>
        <div className="grid grid-cols-5 gap-2">
          {[
            ['SENSE', 'Reference + current frames'],
            ['DETECT', 'Segment · count · OCR'],
            ['CORRELATE', 'Objects → bins → SKUs'],
            ['ASSESS', 'Confidence · multi-frame vote'],
            ['DECIDE', 'Commit → risk + evidence'],
          ].map(([n, d], i) => {
            const active = running ? i + 1 === stageIdx : !!result && i < 4;
            const done = result ? i < 4 || committed : running && i + 1 < stageIdx;
            return (
              <div key={n} className={`rounded border px-2 py-1.5 ${done ? 'border-[#39D98A]/50 bg-[#39D98A]/5' : active ? 'border-[#4DA3FF] bg-[#4DA3FF]/10' : 'border-[#24364A]'}`}>
                <div className={`text-[11px] font-bold font-mono ${done ? 'text-[#39D98A]' : active ? 'text-[#4DA3FF]' : 'text-[#8FA4B8]'}`}>
                  {i + 1}. {n}
                </div>
                <div className="text-[10px] text-[#8FA4B8] hidden md:block">{d}</div>
              </div>
            );
          })}
        </div>
        <div className="mt-2 h-1.5 rounded bg-[#07111F] overflow-hidden">
          <div className="h-full bg-gradient-to-r from-[#4DA3FF] to-[#39D98A] transition-all" style={{ width: `${running || result ? progress : 0}%` }} />
        </div>
        <div className="mt-1 text-[10px] font-mono text-[#8FA4B8]">{stage}</div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* ============================ LEFT: controls */}
        <div className="xl:col-span-3 space-y-4">
          <div className={`${panel} p-3 space-y-3`}>
            <div className={h3}>
              <Aperture className="h-3.5 w-3.5 text-[#4DA3FF]" /> 1 · Sensor input
            </div>
            <div className="grid grid-cols-2 gap-1 p-1 bg-[#07111F] rounded">
              {(['synthetic', 'photo'] as Source[]).map((s) => (
                <button
                  key={s}
                  onClick={() => {
                    setSource(s);
                    setResult(null);
                    setScore(null);
                    setCommitted(false);
                    setSelected(null);
                  }}
                  className={`py-1.5 rounded text-[11px] font-bold ${source === s ? 'bg-[#4DA3FF] text-[#07111F]' : 'text-[#8FA4B8] hover:text-white'}`}
                >
                  {s === 'synthetic' ? 'SYNTHETIC RACK' : 'PHOTO / CAMERA'}
                </button>
              ))}
            </div>

            {source === 'synthetic' ? (
              <div className="space-y-2.5 text-[11px] text-[#8FA4B8]">
                <p className="text-[10px] leading-relaxed">
                  Procedurally rendered rack with <b className="text-[#F4F7FA]">hidden, seeded faults</b>. Ground truth is known, so every run is scored automatically.
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span>Shelves</span>
                    <select value={rows} onChange={(e) => setRows(+e.target.value)} className="w-full bg-[#07111F] border border-[#24364A] rounded px-2 py-1 text-[#F4F7FA]">
                      {[2, 3, 4].map((n) => <option key={n}>{n}</option>)}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span>Bins / shelf</span>
                    <select value={cols} onChange={(e) => setCols(+e.target.value)} className="w-full bg-[#07111F] border border-[#24364A] rounded px-2 py-1 text-[#F4F7FA]">
                      {[4, 5, 6, 7, 8].map((n) => <option key={n}>{n}</option>)}
                    </select>
                  </label>
                </div>
                <label className="block space-y-1">
                  <div className="flex justify-between"><span>Injected faults</span><span className="text-[#F4F7FA] font-mono">{faultCount}</span></div>
                  <input type="range" min={1} max={10} value={faultCount} onChange={(e) => setFaultCount(+e.target.value)} className="w-full accent-[#4DA3FF]" />
                </label>
                <label className="block space-y-1">
                  <div className="flex justify-between"><span>Field stress (noise · glare · cables · blur)</span><span className="text-[#F4F7FA] font-mono">{Math.round(stress * 100)}%</span></div>
                  <input type="range" min={0} max={1} step={0.05} value={stress} onChange={(e) => setStress(+e.target.value)} className="w-full accent-[#F5B942]" />
                </label>
                <button onClick={() => buildScene()} className="w-full flex items-center justify-center gap-1.5 py-2 rounded bg-[#122438] border border-[#24364A] hover:border-[#4DA3FF] text-[#F4F7FA] font-bold">
                  <Wand2 className="h-3.5 w-3.5 text-[#4DA3FF]" /> GENERATE NEW RACK SCENE
                </button>
                {scenario && (
                  <div className="rounded border border-[#24364A] bg-[#07111F] p-2">
                    <button onClick={() => setRevealTruth((v) => !v)} className="w-full flex items-center justify-between text-[10px] font-bold text-[#8FA4B8] hover:text-white">
                      <span>GROUND TRUTH · {scenario.faults.length} FAULTS</span>
                      {revealTruth ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                    {revealTruth && (
                      <ul className="mt-1.5 space-y-1">
                        {scenario.faults.map((f) => (
                          <li key={f.binCode} className="text-[10px] font-mono">
                            <span className="text-[#F4F7FA]">{f.binCode}</span> · <span style={{ color: TYPE_COLOR[predictKind(f.kind)] }}>{FAULT_LABEL[f.kind]}</span>
                            <div className="text-[#8FA4B8]">{f.detail}</div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2.5 text-[11px] text-[#8FA4B8]">
                <p className="text-[10px] leading-relaxed">
                  Photograph the same rack face twice from the same spot: a <b className="text-[#F4F7FA]">reference</b> (matches the ledger) and a <b className="text-[#F4F7FA]">current</b> view.
                </p>
                {(['baseline', 'current'] as const).map((k) => {
                  const val = k === 'baseline' ? photoBase : photoCur;
                  return (
                    <div key={k} className="flex items-center gap-2">
                      <div className="w-14 h-10 rounded border border-[#24364A] bg-[#07111F] overflow-hidden shrink-0">
                        {val ? <img src={val} alt={`${k} frame`} className="w-full h-full object-cover" /> : <ImageIcon className="h-4 w-4 m-3 text-[#24364A]" />}
                      </div>
                      <div className="flex-1">
                        <div className="text-[10px] font-bold text-[#F4F7FA]">{k === 'baseline' ? 'REFERENCE FRAME' : 'CURRENT FRAME'}</div>
                        <div className="flex gap-1 mt-0.5">
                          <label className="cursor-pointer flex items-center gap-1 px-1.5 py-0.5 rounded border border-[#24364A] hover:border-[#4DA3FF] text-[10px]">
                            <Upload className="h-3 w-3" /> Upload
                            <input type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && readFile(e.target.files[0], k === 'baseline' ? setPhotoBase : setPhotoCur)} />
                          </label>
                          <button onClick={() => setCamTarget(k)} className="flex items-center gap-1 px-1.5 py-0.5 rounded border border-[#24364A] hover:border-[#4DA3FF] text-[10px]">
                            <Camera className="h-3 w-3" /> Camera
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
                <button onClick={loadSamplePair} className="w-full py-1.5 rounded border border-dashed border-[#24364A] hover:border-[#4DA3FF] text-[10px] font-bold">
                  LOAD SAMPLE PHOTO PAIR
                </button>
                <div className="pt-2 border-t border-[#24364A] space-y-2">
                  <div className="text-[10px] font-bold text-[#F4F7FA] flex items-center gap-1"><Grid3x3 className="h-3 w-3" /> GRID CALIBRATION</div>
                  <div className="grid grid-cols-2 gap-2">
                    <label>Shelves <input type="number" min={1} max={6} value={pRows} onChange={(e) => setPRows(Math.max(1, Math.min(6, +e.target.value)))} className="w-full bg-[#07111F] border border-[#24364A] rounded px-2 py-0.5 text-[#F4F7FA]" /></label>
                    <label>Bins <input type="number" min={1} max={10} value={pCols} onChange={(e) => setPCols(Math.max(1, Math.min(10, +e.target.value)))} className="w-full bg-[#07111F] border border-[#24364A] rounded px-2 py-0.5 text-[#F4F7FA]" /></label>
                  </div>
                  {(
                    [
                      ['x0', 'Left', 0, 0.5],
                      ['x1', 'Right', 0.5, 1],
                      ['y0', 'Top', 0, 0.5],
                      ['y1', 'Bottom', 0.5, 1],
                    ] as const
                  ).map(([k, n, mn, mx]) => (
                    <label key={k} className="flex items-center gap-2">
                      <span className="w-12">{n}</span>
                      <input type="range" min={mn} max={mx} step={0.005} value={roi[k]} onChange={(e) => setRoi((r) => ({ ...r, [k]: +e.target.value }))} className="flex-1 accent-[#4DA3FF]" />
                    </label>
                  ))}
                  <label className="flex items-center gap-2">
                    <span className="w-12">Label</span>
                    <input type="range" min={0} max={0.4} step={0.01} value={labelFrac} onChange={(e) => setLabelFrac(+e.target.value)} className="flex-1 accent-[#39D9C8]" />
                  </label>
                </div>
                <div className="pt-2 border-t border-[#24364A] space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold text-[#F4F7FA]">EXPECTED LEDGER (SKU × QTY)</span>
                    <button onClick={learnLedger} disabled={!photoBase} className="text-[10px] text-[#4DA3FF] hover:underline disabled:opacity-40">
                      Learn from reference
                    </button>
                  </div>
                  <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${pCols}, minmax(0,1fr))` }}>
                    {ledger.map((l, i) => (
                      <div key={i} className="rounded border border-[#24364A] bg-[#07111F] p-1">
                        <input value={l.sku} onChange={(e) => setLedger((x) => x.map((c, j) => (j === i ? { ...c, sku: e.target.value } : c)))} className="w-full bg-transparent text-[9px] font-mono text-[#F4F7FA] outline-none" aria-label={`SKU bin ${i + 1}`} />
                        <input type="number" min={0} max={20} value={l.qty} onChange={(e) => setLedger((x) => x.map((c, j) => (j === i ? { ...c, qty: Math.max(0, +e.target.value) } : c)))} className="w-full bg-transparent text-[11px] font-mono font-bold text-[#4DA3FF] outline-none" aria-label={`Quantity bin ${i + 1}`} />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className={`${panel} p-3 space-y-2 text-[11px] text-[#8FA4B8]`}>
            <div className={h3}>
              <Cpu className="h-3.5 w-3.5 text-[#4DA3FF]" /> 2 · Pipeline options
            </div>
            <Toggle checked={ocr} onChange={setOcr} icon={<ScanText className="h-3.5 w-3.5" />} label="Shelf-label OCR" hint="Tesseract LSTM · self-hosted WASM" />
            {source === 'synthetic' && (
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5"><Layers className="h-3.5 w-3.5" /> Multi-frame confirmation</span>
                <div className="flex gap-1">
                  {[1, 3].map((n) => (
                    <button key={n} onClick={() => setFrames(n)} className={`px-2 py-0.5 rounded text-[10px] font-bold border ${frames === n ? 'border-[#4DA3FF] text-[#4DA3FF]' : 'border-[#24364A]'}`}>
                      {n === 1 ? '1 PASS' : '3 PASSES'}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {source === 'photo' && (
              <Toggle checked={neural} onChange={setNeural} icon={<Brain className="h-3.5 w-3.5" />} label="Neural detector (COCO-SSD)" hint="TensorFlow.js · downloads ~6 MB weights" />
            )}
          </div>
        </div>

        {/* ============================ CENTER: viewer */}
        <div className="xl:col-span-6 space-y-4">
          <div className={`${panel} overflow-hidden`}>
            <div className="px-3 py-2 bg-[#07111F] border-b border-[#24364A] flex items-center justify-between gap-2 flex-wrap">
              <div className="flex gap-1">
                {(['baseline', 'current', 'heatmap'] as View[]).map((v) => (
                  <button key={v} onClick={() => setView(v)} className={`px-2.5 py-1 rounded text-[10px] font-bold ${view === v ? 'bg-[#4DA3FF] text-[#07111F]' : 'text-[#8FA4B8] hover:text-white'}`}>
                    {v === 'baseline' ? 'REFERENCE' : v === 'current' ? 'CURRENT' : 'CHANGE HEATMAP'}
                  </button>
                ))}
              </div>
              <label className="flex items-center gap-1.5 text-[10px] text-[#8FA4B8] cursor-pointer">
                <input type="checkbox" checked={showOverlay} onChange={(e) => setShowOverlay(e.target.checked)} className="accent-[#4DA3FF]" /> OVERLAY
              </label>
            </div>
            <div className="relative bg-[#07111F] min-h-[260px]">
              {displayImg && dims ? (
                <>
                  <img src={displayImg} alt={`${view} rack frame`} className="w-full block" />
                  {showOverlay && (
                    <svg viewBox={`0 0 ${dims.w} ${dims.h}`} className="absolute inset-0 w-full h-full" preserveAspectRatio="none">
                      {rects.map((r, i) => {
                        const o = result?.observations[i];
                        const t = o ? predictType(o) : 'NO_DISCREPANCY';
                        const col = TYPE_COLOR[t];
                        const hm = result?.heatmap[i] ?? 0;
                        return (
                          <g key={i} onClick={() => o && setSelected(i)} style={{ cursor: o ? 'pointer' : 'default' }}>
                            {view === 'heatmap' && result && <rect x={r.x} y={r.y} width={r.w} height={r.h} fill={`rgba(255,92,108,${Math.min(0.75, hm * 0.9)})`} />}
                            <rect x={r.x + 2} y={r.y + 2} width={r.w - 4} height={r.h - 4} fill="none" stroke={o?.flagged ? col : 'rgba(77,163,255,0.45)'} strokeWidth={o?.flagged ? 5 : 1.5} strokeDasharray={o?.flagged ? undefined : '8 6'} />
                            {grid && <line x1={r.x} x2={r.x + r.w} y1={r.y + r.h * (1 - grid.labelFrac)} y2={r.y + r.h * (1 - grid.labelFrac)} stroke="rgba(57,217,200,0.35)" strokeDasharray="4 6" />}
                            {o?.flagged && (
                              <>
                                <rect x={r.x + 6} y={r.y + 6} width={Math.min(r.w - 12, 150)} height={26} rx={4} fill={col} />
                                <text x={r.x + 12} y={r.y + 24} fontSize={15} fontWeight={700} fill="#07111F" fontFamily="JetBrains Mono, monospace">
                                  {TYPE_SHORT[t] ?? t}
                                </text>
                              </>
                            )}
                            {view === 'heatmap' && result && (
                              <text x={r.x + r.w - 10} y={r.y + 24} fontSize={14} textAnchor="end" fill="#F4F7FA" fontFamily="JetBrains Mono, monospace">
                                Δ{(hm * 100).toFixed(0)}
                              </text>
                            )}
                            {selected === i && <rect x={r.x} y={r.y} width={r.w} height={r.h} fill="none" stroke="#fff" strokeWidth={3} />}
                          </g>
                        );
                      })}
                      {neuralDets && view === 'current' && neuralDets.map((n, k) => <rect key={`n${k}`} x={n.x} y={n.y} width={n.w} height={n.h} fill="none" stroke="#4DA3FF" strokeDasharray="6 4" strokeWidth={2} />)}
                    </svg>
                  )}
                </>
              ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-6 text-xs text-[#8FA4B8] gap-2">
                  <Camera className="h-6 w-6 text-[#24364A]" />
                  {source === 'photo' ? 'Upload or capture a reference photo, or load the sample pair.' : 'Generate a rack scene to begin.'}
                </div>
              )}
            </div>
            <div className="px-3 py-2 border-t border-[#24364A] flex flex-wrap gap-3 text-[10px] font-mono text-[#8FA4B8]">
              {Object.entries(TYPE_SHORT).map(([k, v]) => (
                <span key={k} className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm" style={{ background: TYPE_COLOR[k] }} />{v}</span>
              ))}
              <span className="ml-auto">click a flagged bin for evidence</span>
            </div>
          </div>

          {/* Findings */}
          <div className={`${panel} overflow-hidden`}>
            <div className="px-3 py-2 border-b border-[#24364A] flex items-center justify-between">
              <div className={h3}><Eye className="h-3.5 w-3.5 text-[#4DA3FF]" /> Findings {result && `· ${flagged.length} flagged of ${result.observations.length} bins`}</div>
              {result && source === 'synthetic' && <span className="text-[10px] font-mono text-[#8FA4B8]">✓/✗ = checked against hidden ground truth</span>}
            </div>
            {!result ? (
              <div className="p-6 text-center text-xs text-[#8FA4B8]">Run the pipeline to produce measured findings.</div>
            ) : flagged.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#39D98A]">No discrepancies detected — rack matches the ledger.</div>
            ) : (
              <div className="divide-y divide-[#24364A]">
                {flagged.map((o) => {
                  const t = predictType(o);
                  const tr = source === 'synthetic' ? score?.rows.find((r) => r.binCode === o.binCode) : null;
                  return (
                    <button key={o.binCode} onClick={() => setSelected(o.index)} className={`w-full text-left px-3 py-2 grid grid-cols-12 gap-2 items-center hover:bg-[#122438] ${selected === o.index ? 'bg-[#122438]' : ''}`}>
                      <div className="col-span-2">
                        <div className="text-xs font-bold font-mono text-[#F4F7FA]">{o.binCode}</div>
                        <div className="text-[10px] font-bold" style={{ color: TYPE_COLOR[t] }}>{t.replace(/_/g, ' ')}</div>
                      </div>
                      <div className="col-span-3 text-[10px] font-mono text-[#8FA4B8]">
                        <div>EXP <span className="text-[#F4F7FA]">{o.expectedSku ?? '—'} ×{o.expectedQty}</span></div>
                        <div>OBS <span className="text-[#F4F7FA]">{o.observedSku ?? '—'} ×{o.observedQty}</span></div>
                      </div>
                      <div className="col-span-4 text-[10px] text-[#8FA4B8]">{o.reasons.join(' · ')}</div>
                      <div className="col-span-2 text-[10px] font-mono">
                        <div className="text-[#F4F7FA]">{Math.round(o.visionConfidence * 100)}% vis</div>
                        {o.labelText && <div className="text-[#39D9C8] truncate">OCR {o.labelText}</div>}
                      </div>
                      <div className="col-span-1 text-right">
                        {tr && (tr.typeCorrect ? <CheckCircle2 className="h-4 w-4 text-[#39D98A] inline" /> : tr.truth ? <span className="text-[10px] text-[#F5B942] font-bold">TYPE?</span> : <XCircle className="h-4 w-4 text-[#FF5C6C] inline" />)}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Evidence detail */}
          {result && selected !== null && result.observations[selected] && (
            <EvidenceDetail o={result.observations[selected]} truth={source === 'synthetic' ? truthFor(result.observations[selected].binCode) : undefined} />
          )}
        </div>

        {/* ============================ RIGHT: metrics */}
        <div className="xl:col-span-3 space-y-4">
          <div className={`${panel} p-3 space-y-3`}>
            <div className={h3}><Gauge className="h-3.5 w-3.5 text-[#4DA3FF]" /> Measured run metrics</div>
            {result ? (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <Stat label="Bins analysed" value={result.observations.length} />
                  <Stat label="Objects detected" value={result.objectsDetected} />
                  <Stat label="Flagged bins" value={flagged.length} accent="#F5B942" />
                  <Stat label="Labels read (OCR)" value={ocr ? result.ocrReads : '—'} accent="#39D9C8" />
                  <Stat label="Passes / overturned" value={`${result.frames} / ${result.overturned}`} />
                  <Stat label="Total latency" value={`${result.totalMs.toFixed(0)} ms`} accent="#39D98A" />
                </div>
                <div className="space-y-1">
                  {result.timings.map((t) => (
                    <div key={t.stage} className="text-[10px] font-mono">
                      <div className="flex justify-between text-[#8FA4B8]"><span className="truncate pr-2">{t.stage}</span><span className="text-[#F4F7FA]">{t.ms.toFixed(0)} ms</span></div>
                      <div className="h-1 bg-[#07111F] rounded"><div className="h-1 bg-[#4DA3FF] rounded" style={{ width: `${Math.max(2, (t.ms / result.totalMs) * 100)}%` }} /></div>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <p className="text-[11px] text-[#8FA4B8]">Metrics appear after a run. Every value is timed and counted live in your browser.</p>
            )}
          </div>

          {score && (
            <div className={`${panel} p-3 space-y-2`}>
              <div className={h3}><CheckCircle2 className="h-3.5 w-3.5 text-[#39D98A]" /> Accuracy vs ground truth</div>
              <div className="grid grid-cols-3 gap-2">
                <Stat label="Precision" value={`${(score.precision * 100).toFixed(0)}%`} accent="#39D98A" />
                <Stat label="Recall" value={`${(score.recall * 100).toFixed(0)}%`} accent="#39D98A" />
                <Stat label="F1" value={`${(score.f1 * 100).toFixed(0)}%`} accent="#4DA3FF" />
              </div>
              <div className="text-[10px] font-mono text-[#8FA4B8]">
                TP {score.tp} · FP {score.fp} · FN {score.fn} · TN {score.tn} · type accuracy {(score.typeAccuracy * 100).toFixed(0)}%
              </div>
              <p className="text-[10px] text-[#8FA4B8]">Single synthetic run. Use the benchmark below for statistically meaningful numbers.</p>
            </div>
          )}

          {result && result.skuSignatures.length > 0 && (
            <div className={`${panel} p-3 space-y-2`}>
              <div className={h3}><Layers className="h-3.5 w-3.5 text-[#4DA3FF]" /> Learned appearance signatures</div>
              <div className="flex flex-wrap gap-1.5">
                {result.skuSignatures.map((s) => (
                  <span key={s.sku} className="flex items-center gap-1 text-[10px] font-mono text-[#F4F7FA] bg-[#07111F] border border-[#24364A] rounded px-1.5 py-0.5">
                    <span className="h-2.5 w-2.5 rounded-sm" style={{ background: `rgb(${s.color.map(Math.round).join(',')})` }} />
                    {s.sku} <span className="text-[#8FA4B8]">n={s.samples}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className={`${panel} p-3`}>
            <div className={`${h3} mb-2`}><Info className="h-3.5 w-3.5 text-[#4DA3FF]" /> Pipeline console</div>
            <div className="h-56 overflow-y-auto bg-[#07111F] rounded p-2 font-mono text-[10px] leading-relaxed text-[#8FA4B8] space-y-0.5">
              {logs.map((l, i) => (
                <div key={i} className={l.includes('ERROR') ? 'text-[#FF5C6C]' : l.includes('VALIDATE') || l.includes('DECIDE') ? 'text-[#39D98A]' : ''}>{l}</div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* ============================ BENCHMARK */}
      <div className={`${panel} p-4 space-y-3`}>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <div className={h3}><FlaskConical className="h-3.5 w-3.5 text-[#F5B942]" /> Synthetic validation benchmark (measured, reproducible seeds)</div>
            <p className="text-[11px] text-[#8FA4B8] mt-1">Runs the full pipeline over many randomly faulted racks and scores every bin against ground truth. Results are saved in this browser and shown on the Validation page.</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap text-[11px] text-[#8FA4B8]">
            <label>Scenarios <select value={benchN} onChange={(e) => setBenchN(+e.target.value)} className="bg-[#07111F] border border-[#24364A] rounded px-1 py-0.5 text-[#F4F7FA]">{[6, 12, 24, 48].map((n) => <option key={n}>{n}</option>)}</select></label>
            <label>Stress <select value={benchStress} onChange={(e) => setBenchStress(+e.target.value)} className="bg-[#07111F] border border-[#24364A] rounded px-1 py-0.5 text-[#F4F7FA]">{[0, 0.25, 0.5, 0.75, 1].map((n) => <option key={n} value={n}>{n * 100}%</option>)}</select></label>
            <label>Passes <select value={benchFrames} onChange={(e) => setBenchFrames(+e.target.value)} className="bg-[#07111F] border border-[#24364A] rounded px-1 py-0.5 text-[#F4F7FA]">{[1, 3].map((n) => <option key={n}>{n}</option>)}</select></label>
            <label className="flex items-center gap-1"><input type="checkbox" checked={benchOcr} onChange={(e) => setBenchOcr(e.target.checked)} className="accent-[#39D9C8]" /> OCR (slower)</label>
            <button onClick={doBenchmark} disabled={!!benchProgress || running} className="px-3 py-1.5 rounded bg-[#F5B942] text-[#07111F] font-bold disabled:opacity-50">
              {benchProgress ?? 'RUN BENCHMARK'}
            </button>
          </div>
        </div>
        {bench.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px] font-mono">
              <thead>
                <tr className="text-[#8FA4B8] text-left border-b border-[#24364A]">
                  <th className="py-1.5">Config</th><th>Bins</th><th>Faults</th><th>Precision</th><th>Recall</th><th>F1</th><th>Type acc.</th><th>Latency / rack</th>
                </tr>
              </thead>
              <tbody>
                {bench.map((b, i) => (
                  <tr key={i} className="border-b border-[#24364A]/50 text-[#F4F7FA]">
                    <td className="py-1.5 text-[#8FA4B8]">{b.runs.length} racks · stress {Math.round((b.stress ?? 0) * 100)}% · {b.frames ?? 1} pass{(b.frames ?? 1) > 1 ? 'es' : ''}{b.ocr ? ' · OCR' : ''}</td>
                    <td>{b.binsEvaluated}</td>
                    <td>{b.faultsInjected}</td>
                    <td><Bar v={b.precision} /></td>
                    <td><Bar v={b.recall} /></td>
                    <td><Bar v={b.f1} color="#4DA3FF" /></td>
                    <td>{(b.typeAccuracy * 100).toFixed(0)}%</td>
                    <td>{b.meanLatencyMs.toFixed(0)} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <CameraCaptureLazy
        target={camTarget}
        onClose={() => setCamTarget(null)}
        onCapture={(url) => (camTarget === 'baseline' ? setPhotoBase(url) : setPhotoCur(url))}
      />
    </div>
  );
};

/* ------------------------------------------------------------- pieces */

function predictKind(k: FaultKind): string {
  return { MISSING: 'MISSING_ITEM', QTY_DROP: 'QUANTITY_MISMATCH', QTY_EXTRA: 'QUANTITY_MISMATCH', WRONG_LOCATION: 'WRONG_LOCATION', UNEXPECTED: 'UNEXPECTED_ITEM', LABEL_MISMATCH: 'LABEL_MISMATCH' }[k];
}

const Stat: React.FC<{ label: string; value: React.ReactNode; accent?: string }> = ({ label, value, accent }) => (
  <div className="rounded border border-[#24364A] bg-[#07111F] px-2 py-1.5">
    <div className="text-[9px] uppercase tracking-wider text-[#8FA4B8]">{label}</div>
    <div className="text-sm font-bold font-mono" style={{ color: accent ?? '#F4F7FA' }}>{value}</div>
  </div>
);

const Bar: React.FC<{ v: number; color?: string }> = ({ v, color = '#39D98A' }) => (
  <div className="flex items-center gap-1.5">
    <div className="w-14 h-1.5 bg-[#07111F] rounded"><div className="h-1.5 rounded" style={{ width: `${v * 100}%`, background: color }} /></div>
    <span>{(v * 100).toFixed(1)}%</span>
  </div>
);

const Toggle: React.FC<{ checked: boolean; onChange: (v: boolean) => void; icon: React.ReactNode; label: string; hint: string }> = ({ checked, onChange, icon, label, hint }) => (
  <button onClick={() => onChange(!checked)} className="w-full flex items-center justify-between gap-2 text-left">
    <span className="flex items-start gap-1.5">
      <span className="mt-0.5">{icon}</span>
      <span>
        <span className="block text-[#F4F7FA]">{label}</span>
        <span className="block text-[9px]">{hint}</span>
      </span>
    </span>
    <span className={`w-8 h-4 rounded-full relative transition-colors ${checked ? 'bg-[#4DA3FF]' : 'bg-[#24364A]'}`}>
      <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all ${checked ? 'left-4' : 'left-0.5'}`} />
    </span>
  </button>
);


const CameraCaptureLazy: React.FC<{ target: null | 'baseline' | 'current'; onClose: () => void; onCapture: (u: string) => void }> = ({ target, onClose, onCapture }) => (
  <CameraCapture open={!!target} title={target === 'baseline' ? 'Capture reference frame' : 'Capture current frame'} onClose={onClose} onCapture={onCapture} />
);

const EvidenceDetail: React.FC<{ o: BinObservation; truth?: InjectedFault }> = ({ o, truth }) => {
  const t = predictType(o);
  return (
    <div className={`${panel} p-3 space-y-3`}>
      <div className="flex items-center justify-between">
        <div className={h3}><FileDown className="h-3.5 w-3.5 text-[#4DA3FF]" /> Evidence · bin {o.binCode}</div>
        <span className="text-[10px] font-bold px-2 py-0.5 rounded" style={{ background: `${TYPE_COLOR[t]}22`, color: TYPE_COLOR[t] }}>{t.replace(/_/g, ' ')}</span>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {[['REFERENCE', o.evidenceBaseline], ['CURRENT · ANNOTATED', o.evidenceCurrent]].map(([n, src]) => (
          <figure key={n} className="space-y-1">
            {src ? <img src={src} alt={`${n} crop of ${o.binCode}`} className="w-full rounded border border-[#24364A]" /> : <div className="aspect-video rounded border border-dashed border-[#24364A]" />}
            <figcaption className="text-[10px] font-mono text-[#8FA4B8]">{n}</figcaption>
          </figure>
        ))}
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-[10px] font-mono">
        <Stat label="Count (ref → now)" value={`${o.baselineCount} → ${o.observedQty}`} />
        <Stat label="Vision conf." value={`${Math.round(o.visionConfidence * 100)}%`} />
        <Stat label="Spatial conf." value={`${Math.round(o.spatialConfidence * 100)}%`} />
        <Stat label="Change score" value={`${Math.round(o.changeScore * 100)}`} />
      </div>
      <div className="text-[11px] text-[#8FA4B8] space-y-0.5">
        <div><b className="text-[#F4F7FA]">Method:</b> {o.countMethod} counting{o.labelText ? ` · label OCR "${o.labelText}"` : ''}{o.nuisance ? ` · ${o.nuisance} occluder/glare region(s) rejected` : ''}</div>
        <div><b className="text-[#F4F7FA]">Reasoning:</b> {o.reasons.join(' · ') || 'no deviation'}</div>
        {truth && <div><b className="text-[#39D98A]">Ground truth:</b> {FAULT_LABEL[truth.kind]} — {truth.detail}</div>}
      </div>
    </div>
  );
};
