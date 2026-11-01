import React, { Component, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls, Line, Grid } from '@react-three/drei';
import * as THREE from 'three';
import {
  Play,
  Pause,
  RotateCcw,
  Box,
  Video,
  Eye,
  Route,
  Flame,
  Radar,
  AlertTriangle,
  Crosshair,
  Ruler,
  Battery,
  ArrowRight,
} from 'lucide-react';
import type { WarehouseBin, DiscrepancyRecord } from '../../types';
import {
  buildLayout,
  coverage,
  planPath,
  pathLength,
  sampleAt,
  slotsInView,
  DIM,
  STATUS_COLOR,
  skuColor,
  Slot,
  RackLayout,
  TwinLayout,
  CoverageModel,
  Waypoint,
} from './twinLayout';

interface Props {
  bins: WarehouseBin[];
  discrepancies: DiscrepancyRecord[];
  onOpenDiscrepancy: (d: DiscrepancyRecord) => void;
}

interface FlightEvent {
  t: number;
  code: string;
  label: string;
  color: string;
  disc: DiscrepancyRecord | null;
}

interface Hud {
  s: number;
  total: number;
  pos: [number, number, number];
  scanning: boolean;
  rack: string | null;
  coverage: number;
  battery: number;
  inView: number;
}

const panel = 'rounded-lg border border-[#24364A] bg-[#0D1B2A]';
const UAV_SPEED = 0.9; // m/s at 1×

/* =================================================================== PAGE */

export const DigitalTwin3D: React.FC<Props> = ({ bins, discrepancies, onOpenDiscrepancy }) => {
  const layout = useMemo(() => buildLayout(bins, discrepancies), [bins, discrepancies]);
  const [standoff, setStandoff] = useState(2.0);
  const [hfov, setHfov] = useState(66);
  const cov = useMemo(() => coverage(standoff, hfov), [standoff, hfov]);
  const path = useMemo(() => planPath(layout, cov), [layout, cov]);
  const total = useMemo(() => pathLength(path), [path]);

  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [showFrustum, setShowFrustum] = useState(true);
  const [showPath, setShowPath] = useState(true);
  const [follow, setFollow] = useState(false);
  const [heat, setHeat] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const labelRefs = useRef(new Map<string, HTMLDivElement>());
  const [scanned, setScanned] = useState<Set<string>>(new Set());
  const [events, setEvents] = useState<FlightEvent[]>([]);
  const [hud, setHud] = useState<Hud>({ s: 0, total, pos: path[0].p, scanning: false, rack: null, coverage: 0, battery: 100, inView: 0 });
  const sRef = useRef(0);
  const [resetToken, setResetToken] = useState(0);

  const reset = () => {
    sRef.current = 0;
    setScanned(new Set());
    setEvents([]);
    setPlaying(false);
    setResetToken((t) => t + 1);
  };
  useEffect(reset, [layout, cov]); // re-plan → restart mission

  const anchors = useMemo<LabelAnchor[]>(() => {
    const out: LabelAnchor[] = layout.racks.map((r) => ({
      id: `rack:${r.key}`,
      pos: [r.origin[0] + r.width / 2, r.height + 0.45, r.origin[2] + DIM.depth / 2] as [number, number, number],
    }));
    out.push({ id: 'dock', pos: [path[0].p[0], 0.4, path[0].p[2]] });
    layout.slots.forEach((sl) => {
      if (sl.bin) out.push({ id: `bin:${sl.key}`, pos: [sl.center[0], sl.center[1] + DIM.shelfH / 2 - 0.12, sl.center[2] + DIM.depth / 2 + 0.05] });
    });
    return out;
  }, [layout, path]);
  const setLabelRef = (id: string) => (el: HTMLDivElement | null) => {
    if (el) labelRefs.current.set(id, el);
    else labelRefs.current.delete(id);
  };

  const ledgerSlots = layout.slots.filter((s) => s.bin);
  const anomalies = ledgerSlots.filter((s) => s.bin && s.bin.currentStatus !== 'NORMAL');
  const sel = layout.slots.find((s) => s.key === selected) ?? null;
  const missionTime = total / UAV_SPEED;
  const passes = path.length - 3;

  return (
    <div className="space-y-4">
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-3 border-b border-[#24364A] pb-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl font-bold tracking-tight text-[#F4F7FA] font-display">3D DIGITAL TWIN</h1>
            <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-[#4DA3FF]/15 text-[#4DA3FF] border border-[#4DA3FF]/40">WEBGL · LIVE LEDGER</span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#122438] text-[#8FA4B8] border border-[#24364A]">UAV FLIGHT = SIMULATED</span>
          </div>
          <p className="text-xs text-[#8FA4B8] font-mono mt-1">
            {layout.racks.length} rack(s) · {ledgerSlots.length} ledger bins · {anomalies.length} anomalous · rack-face sweep planned from the camera-coverage model
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button onClick={() => setPlaying((p) => !p)} className="flex items-center gap-1.5 px-4 py-2 rounded bg-[#4DA3FF] hover:bg-[#6cb4ff] text-[#07111F] text-xs font-bold">
            {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {playing ? 'PAUSE MISSION' : hud.s > 0 ? 'RESUME MISSION' : 'LAUNCH UAV MISSION'}
          </button>
          <button onClick={reset} className="flex items-center gap-1.5 px-3 py-2 rounded border border-[#24364A] text-xs text-[#F4F7FA] hover:border-[#4DA3FF]">
            <RotateCcw className="h-3.5 w-3.5" /> RESET
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 2xl:grid-cols-12 gap-4 items-start">
        {/* ===== canvas */}
        <div className={`${panel} 2xl:col-span-9 overflow-hidden relative`}>
          <div className="relative h-[560px] lg:h-[640px] bg-[#050C17]">
            <TwinErrorBoundary>
              <Canvas shadows dpr={[1, 1.75]} camera={{ position: [0, 9, 15], fov: 45, near: 0.1, far: 200 }} gl={{ antialias: true, preserveDrawingBuffer: true }}>
                <color attach="background" args={['#050C17']} />
                <fog attach="fog" args={['#050C17', 28, 70]} />
                <Suspense fallback={null}>
                  <Scene
                    layout={layout}
                    cov={cov}
                    path={path}
                    total={total}
                    playing={playing}
                    speed={speed}
                    sRef={sRef}
                    showFrustum={showFrustum}
                    showPath={showPath}
                    follow={follow}
                    heat={heat}
                    selected={selected}
                    scanned={scanned}
                    resetToken={resetToken}
                    onSelect={setSelected}
                    onHover={setHovered}
                    anchors={anchors}
                    labelRefs={labelRefs}
                    onHud={setHud}
                    onScanned={(keys) =>
                      setScanned((prev) => {
                        let changed = false;
                        const next = new Set(prev);
                        keys.forEach((k) => {
                          if (!next.has(k)) {
                            next.add(k);
                            changed = true;
                          }
                        });
                        return changed ? next : prev;
                      })
                    }
                    onEvent={(e) => setEvents((ev) => (ev.some((x) => x.code === e.code) ? ev : [e, ...ev].slice(0, 40)))}
                    onComplete={() => setPlaying(false)}
                  />
                </Suspense>
              </Canvas>
            </TwinErrorBoundary>

            {/* projected 3D labels (single DOM layer, positioned every frame) */}
            <div className="absolute inset-0 pointer-events-none overflow-hidden">
              {layout.racks.map((r) => (
                <div key={r.key} ref={setLabelRef(`rack:${r.key}`)} className="absolute left-0 top-0 font-mono text-[11px] font-bold text-[#F4F7FA] whitespace-nowrap bg-[#07111F]/85 border border-[#24364A] px-1.5 py-0.5 rounded" style={{ willChange: 'transform' }}>
                  {r.zone} · {r.rack}
                </div>
              ))}
              <div ref={setLabelRef('dock')} className="absolute left-0 top-0 font-mono text-[10px] text-[#4DA3FF] whitespace-nowrap bg-[#07111F]/80 px-1 rounded">DOCK</div>
              {layout.slots.filter((sl) => sl.bin).map((sl) => {
                const b = sl.bin!;
                const anomalous = b.currentStatus !== 'NORMAL';
                const show = hovered === sl.key || selected === sl.key || (anomalous && !heat);
                const col = anomalous ? STATUS_COLOR[b.currentStatus] : '#4DA3FF';
                return (
                  <div key={sl.key} ref={setLabelRef(`bin:${sl.key}`)} className="absolute left-0 top-0" style={{ willChange: 'transform' }}>
                    <div className="font-mono text-[10px] whitespace-nowrap px-1.5 py-0.5 rounded border transition-opacity" style={{ background: '#07111Fdd', borderColor: col, color: '#F4F7FA', opacity: show ? 1 : 0 }}>
                      <b>{b.displayCode}</b>
                      {anomalous && sl.disc ? <span style={{ color: col }}> · {sl.disc.discrepancyType.replace(/_/g, ' ')}</span> : null}
                      {!anomalous ? <span className="text-[#8FA4B8]"> · {b.observedQty}/{b.expectedQty}</span> : null}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* HUD */}
            <div className="absolute top-3 left-3 pointer-events-none space-y-1.5">
              <div className="rounded bg-[#07111F]/85 border border-[#24364A] px-2 py-1.5 md:px-3 md:py-2 font-mono text-[9px] md:text-[10px] text-[#8FA4B8] backdrop-blur-sm min-w-[150px] md:min-w-[220px] scale-90 md:scale-100 origin-top-left">
                <div className="flex justify-between"><span>UAV</span><span className={hud.scanning ? 'text-[#39D98A] font-bold' : 'text-[#F4F7FA]'}>{hud.scanning ? '● SCANNING' : playing ? 'TRANSIT' : hud.s > 0 ? 'HOLD' : 'DOCKED'}</span></div>
                <div className="flex justify-between"><span>POS X/Y/Z</span><span className="text-[#F4F7FA]">{hud.pos.map((v) => v.toFixed(1)).join(' / ')} m</span></div>
                <div className="flex justify-between"><span>ALTITUDE</span><span className="text-[#F4F7FA]">{hud.pos[1].toFixed(2)} m</span></div>
                <div className="flex justify-between"><span>RACK</span><span className="text-[#F4F7FA]">{hud.rack ? hud.rack.split('|')[1] : '—'}</span></div>
                <div className="flex justify-between"><span>BINS IN VIEW</span><span className="text-[#4DA3FF]">{hud.inView}</span></div>
                <div className="flex justify-between"><span>COVERAGE</span><span className="text-[#39D98A] font-bold">{hud.coverage.toFixed(0)}%</span></div>
                <div className="flex justify-between items-center"><span className="flex items-center gap-1"><Battery className="h-3 w-3" /> BATTERY</span><span className={hud.battery < 30 ? 'text-[#FF5C6C]' : 'text-[#F4F7FA]'}>{hud.battery.toFixed(0)}%</span></div>
              </div>
            </div>
            <div className="hidden md:block absolute top-3 right-3 pointer-events-none rounded bg-[#07111F]/85 border border-[#24364A] px-3 py-2 font-mono text-[10px] text-[#8FA4B8] space-y-1">
              {Object.entries(STATUS_COLOR).map(([k, c]) => (
                <div key={k} className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: c }} />{k.replace('_', ' ')}</div>
              ))}
              <div className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-[#4DA3FF]" />SCANNED</div>
              <div className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-[#3A4A5E]" />NOT IN LEDGER</div>
            </div>
            {/* timeline */}
            <div className="absolute bottom-0 inset-x-0 px-3 py-2 bg-gradient-to-t from-[#050C17] to-transparent">
              <div className="flex items-center gap-3 font-mono text-[10px] text-[#8FA4B8]">
                <span>{(hud.s / UAV_SPEED).toFixed(0)}s</span>
                <div className="flex-1 h-1.5 bg-[#122438] rounded overflow-hidden">
                  <div className="h-full bg-gradient-to-r from-[#4DA3FF] to-[#39D98A]" style={{ width: `${(hud.s / Math.max(1, total)) * 100}%` }} />
                </div>
                <span>{missionTime.toFixed(0)}s @1×</span>
                <span className="text-[#F4F7FA] hidden sm:inline">drag to orbit · scroll to zoom · click a bin</span>
              </div>
            </div>
          </div>
        </div>

        {/* ===== side panel */}
        <div className="2xl:col-span-3 grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-1 gap-4 content-start">
          <div className={`${panel} p-3 space-y-2.5 text-[11px] text-[#8FA4B8]`}>
            <div className="text-[11px] font-bold text-[#F4F7FA] flex items-center gap-1.5"><Video className="h-3.5 w-3.5 text-[#4DA3FF]" /> MISSION & VIEW</div>
            <label className="block space-y-1">
              <div className="flex justify-between"><span>Replay speed</span><span className="font-mono text-[#F4F7FA]">{speed}×</span></div>
              <input type="range" min={1} max={8} step={1} value={speed} onChange={(e) => setSpeed(+e.target.value)} className="w-full accent-[#4DA3FF]" />
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              <Chip on={follow} onClick={() => setFollow((v) => !v)} icon={<Crosshair className="h-3 w-3" />} label="Follow UAV" />
              <Chip on={showFrustum} onClick={() => setShowFrustum((v) => !v)} icon={<Eye className="h-3 w-3" />} label="Camera cone" />
              <Chip on={showPath} onClick={() => setShowPath((v) => !v)} icon={<Route className="h-3 w-3" />} label="Flight path" />
              <Chip on={heat} onClick={() => setHeat((v) => !v)} icon={<Flame className="h-3 w-3" />} label="Risk heat" />
            </div>
          </div>

          <div className={`${panel} p-3 space-y-2 text-[11px] text-[#8FA4B8]`}>
            <div className="text-[11px] font-bold text-[#F4F7FA] flex items-center gap-1.5"><Ruler className="h-3.5 w-3.5 text-[#F5B942]" /> CAMERA COVERAGE MODEL</div>
            <label className="block space-y-1">
              <div className="flex justify-between"><span>Stand-off D</span><span className="font-mono text-[#F4F7FA]">{standoff.toFixed(1)} m</span></div>
              <input type="range" min={1} max={3.6} step={0.1} value={standoff} onChange={(e) => setStandoff(+e.target.value)} className="w-full accent-[#F5B942]" />
            </label>
            <label className="block space-y-1">
              <div className="flex justify-between"><span>Horizontal FOV</span><span className="font-mono text-[#F4F7FA]">{hfov}°</span></div>
              <input type="range" min={40} max={110} step={1} value={hfov} onChange={(e) => setHfov(+e.target.value)} className="w-full accent-[#F5B942]" />
            </label>
            <div className="rounded bg-[#07111F] border border-[#24364A] p-2 font-mono text-[10px] space-y-0.5">
              <div className="text-[#F5B942]">W = 2D·tan(HFOV/2) = <b className="text-[#F4F7FA]">{cov.W.toFixed(2)} m</b></div>
              <div className="text-[#F5B942]">L = 2D·tan(VFOV/2) = <b className="text-[#F4F7FA]">{cov.L.toFixed(2)} m</b> <span className="text-[#8FA4B8]">(VFOV {cov.vfov.toFixed(0)}°)</span></div>
              <div>A ≈ W×L = <b className="text-[#F4F7FA]">{cov.area.toFixed(2)} m²</b> · GSD <b className="text-[#F4F7FA]">{cov.gsdMmPx.toFixed(2)} mm/px</b></div>
              <div>Passes <b className="text-[#F4F7FA]">{Math.max(0, passes)}</b> · path <b className="text-[#F4F7FA]">{total.toFixed(0)} m</b> · est. <b className="text-[#F4F7FA]">{(missionTime / 60).toFixed(1)} min</b></div>
            </div>
            <p className="text-[10px]">Change D or FOV: the cone, footprint, number of passes and flight path re-plan live.</p>
          </div>

          <div className={`${panel} p-3 space-y-2`}>
            <div className="text-[11px] font-bold text-[#F4F7FA] flex items-center gap-1.5"><Box className="h-3.5 w-3.5 text-[#4DA3FF]" /> SELECTED BIN</div>
            {sel ? <SlotDetail slot={sel} scanned={scanned.has(sel.key)} onOpen={onOpenDiscrepancy} /> : <p className="text-[11px] text-[#8FA4B8]">Click any bin in the 3D view to inspect its ledger state, observation and linked discrepancy.</p>}
          </div>

          <div className={`${panel} p-3 space-y-2`}>
            <div className="text-[11px] font-bold text-[#F4F7FA] flex items-center gap-1.5"><Radar className="h-3.5 w-3.5 text-[#39D98A]" /> IN-FLIGHT DETECTIONS · {events.length}/{anomalies.length}</div>
            <div className="max-h-56 overflow-y-auto space-y-1">
              {events.length === 0 && <p className="text-[11px] text-[#8FA4B8]">Launch the mission — anomalies are reported the moment the camera footprint covers them.</p>}
              {events.map((e) => (
                <button key={e.code} onClick={() => e.disc && onOpenDiscrepancy(e.disc)} className="w-full text-left flex items-start gap-2 rounded border border-[#24364A] bg-[#07111F] px-2 py-1.5 hover:border-[#4DA3FF]">
                  <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" style={{ color: e.color }} />
                  <div className="flex-1 min-w-0">
                    <div className="text-[11px] font-mono font-bold text-[#F4F7FA]">{e.code} <span className="text-[#8FA4B8] font-normal">· t+{e.t.toFixed(0)}s</span></div>
                    <div className="text-[10px] truncate" style={{ color: e.color }}>{e.label}</div>
                  </div>
                  {e.disc && <ArrowRight className="h-3.5 w-3.5 text-[#8FA4B8] mt-0.5" />}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

const Chip: React.FC<{ on: boolean; onClick: () => void; icon: React.ReactNode; label: string }> = ({ on, onClick, icon, label }) => (
  <button onClick={onClick} className={`flex items-center gap-1.5 px-2 py-1.5 rounded border text-[10px] font-bold ${on ? 'border-[#4DA3FF] text-[#4DA3FF] bg-[#4DA3FF]/10' : 'border-[#24364A] text-[#8FA4B8]'}`}>
    {icon} {label}
  </button>
);

const SlotDetail: React.FC<{ slot: Slot; scanned: boolean; onOpen: (d: DiscrepancyRecord) => void }> = ({ slot, scanned, onOpen }) => {
  const b = slot.bin;
  if (!b) return <p className="text-[11px] text-[#8FA4B8]">Shelf {slot.shelf}, position {slot.col} — not part of the ledger (unmonitored slot).</p>;
  const d = slot.disc;
  return (
    <div className="space-y-2 text-[11px]">
      <div className="flex justify-between items-center">
        <span className="font-mono font-bold text-[#F4F7FA]">{b.displayCode}</span>
        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded" style={{ color: STATUS_COLOR[b.currentStatus], background: `${STATUS_COLOR[b.currentStatus]}22` }}>{b.currentStatus.replace('_', ' ')}</span>
      </div>
      <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px]">
        <div className="rounded bg-[#07111F] border border-[#24364A] p-1.5"><div className="text-[#8FA4B8]">EXPECTED</div><div className="text-[#F4F7FA] truncate">{b.expectedSku ?? '—'} ×{b.expectedQty}</div></div>
        <div className="rounded bg-[#07111F] border border-[#24364A] p-1.5"><div className="text-[#8FA4B8]">OBSERVED</div><div className="text-[#F4F7FA] truncate">{b.observedSku ?? '—'} ×{b.observedQty}</div></div>
      </div>
      <div className="text-[10px] text-[#8FA4B8]">{b.zone} · {b.rack} · shelf {b.shelf} · {scanned ? <span className="text-[#4DA3FF]">scanned this mission</span> : 'not yet scanned this mission'}{b.measurement ? ' · measured by Live Vision' : ''}</div>
      {b.measurement?.evidenceImage && <img src={b.measurement.evidenceImage} alt={`Evidence crop for ${b.displayCode}`} className="w-full rounded border border-[#24364A]" />}
      {d ? (
        <button onClick={() => onOpen(d)} className="w-full flex items-center justify-between rounded border border-[#4DA3FF]/50 bg-[#4DA3FF]/10 px-2 py-1.5 text-[#F4F7FA] hover:bg-[#4DA3FF]/20">
          <span><b>{d.id}</b> · {d.discrepancyType.replace(/_/g, ' ')} · risk {d.risk.score}</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      ) : (
        <div className="text-[10px] text-[#39D98A]">No open discrepancy for this bin.</div>
      )}
    </div>
  );
};

/* ================================================================= SCENE */

interface LabelAnchor {
  id: string;
  pos: [number, number, number];
}

const _v = new THREE.Vector3();

interface SceneProps {
  layout: TwinLayout;
  cov: CoverageModel;
  path: Waypoint[];
  total: number;
  playing: boolean;
  speed: number;
  sRef: React.MutableRefObject<number>;
  showFrustum: boolean;
  showPath: boolean;
  follow: boolean;
  heat: boolean;
  selected: string | null;
  scanned: Set<string>;
  resetToken: number;
  onSelect: (k: string | null) => void;
  onHover: (k: string | null) => void;
  anchors: LabelAnchor[];
  labelRefs: React.MutableRefObject<Map<string, HTMLDivElement>>;
  onHud: (h: Hud) => void;
  onScanned: (keys: string[]) => void;
  onEvent: (e: FlightEvent) => void;
  onComplete: () => void;
}

const Scene: React.FC<SceneProps> = (p) => {
  const drone = useRef<THREE.Group>(null);
  const controls = useRef<any>(null);
  const { camera } = useThree();
  const hudTimer = useRef(0);
  const ledgerKeys = useMemo(() => new Set(p.layout.slots.filter((s) => s.bin).map((s) => s.key)), [p.layout]);
  const seen = useRef<Set<string>>(new Set());
  const centre = useMemo(() => new THREE.Vector3((p.layout.bounds.minX + p.layout.bounds.maxX) / 2, 1.2, (p.layout.bounds.minZ + p.layout.bounds.maxZ) / 2), [p.layout]);

  useEffect(() => {
    seen.current = new Set();
  }, [p.resetToken]);

  useEffect(() => {
    // frame the whole facility
    const span = Math.max(p.layout.bounds.maxX - p.layout.bounds.minX, p.layout.bounds.maxZ - p.layout.bounds.minZ);
    const aspect = (camera as THREE.PerspectiveCamera).aspect || 1.6;
    const k = aspect < 1.2 ? 1.2 / aspect : 1; // pull back on portrait / phone screens
    camera.position.set(centre.x + span * 0.15, Math.max(6, span * 0.55) * k, centre.z + Math.max(10, span * 0.85) * k);
    controls.current?.target.copy(centre);
    controls.current?.update();
  }, [p.layout, camera, centre]);

  useFrame((state, dt) => {
    const step = Math.min(dt, 0.05);
    if (p.playing) {
      p.sRef.current = Math.min(p.total, p.sRef.current + UAV_SPEED * p.speed * step);
      if (p.sRef.current >= p.total) p.onComplete();
    }
    const pose = sampleAt(p.path, p.sRef.current);
    if (drone.current) {
      const bob = p.playing ? Math.sin(state.clock.elapsedTime * 3) * 0.03 : 0;
      drone.current.position.set(pose.p[0], pose.p[1] + bob, pose.p[2]);
    }
    const inView = pose.scanning ? slotsInView(p.layout, pose.p, p.cov, pose.rackKey) : [];
    if (inView.length) {
      const fresh = inView.filter((s) => !seen.current.has(s.key));
      if (fresh.length) {
        fresh.forEach((s) => seen.current.add(s.key));
        p.onScanned(fresh.map((s) => s.key));
        fresh.forEach((s) => {
          if (s.bin && s.bin.currentStatus !== 'NORMAL') {
            p.onEvent({
              t: p.sRef.current / UAV_SPEED,
              code: s.bin.displayCode,
              label: s.disc ? `${s.disc.discrepancyType.replace(/_/g, ' ')} · ${s.disc.risk.level} ${s.disc.risk.score}` : `${s.bin.currentStatus.replace('_', ' ')} bin`,
              color: STATUS_COLOR[s.bin.currentStatus],
              disc: s.disc,
            });
          }
        });
      }
    }
    if (p.follow && drone.current) {
      const target = new THREE.Vector3(pose.p[0], pose.p[1], pose.p[2] - p.cov.standoff);
      const desired = new THREE.Vector3(pose.p[0] + 0.6, pose.p[1] + 1.4, pose.p[2] + 3.4);
      camera.position.lerp(desired, 0.06);
      controls.current?.target.lerp(target, 0.08);
    }
    controls.current?.update();

    // project label anchors into screen space
    const { width, height } = state.size;
    for (const a of p.anchors) {
      const el = p.labelRefs.current.get(a.id);
      if (!el) continue;
      _v.set(a.pos[0], a.pos[1], a.pos[2]).project(state.camera);
      const visible = _v.z < 1 && _v.x > -1.2 && _v.x < 1.2 && _v.y > -1.2 && _v.y < 1.2;
      const x = ((_v.x + 1) / 2) * width;
      const y = ((1 - _v.y) / 2) * height;
      const dist = state.camera.position.distanceTo(_v.set(a.pos[0], a.pos[1], a.pos[2]));
      const scale = Math.max(0.55, Math.min(1.15, 12 / dist));
      el.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px) scale(${scale})`;
      el.style.display = visible ? 'block' : 'none';
    }
    hudTimer.current += dt;
    if (hudTimer.current > 0.15) {
      hudTimer.current = 0;
      const covPct = ledgerKeys.size ? ([...seen.current].filter((k) => ledgerKeys.has(k)).length / ledgerKeys.size) * 100 : 0;
      p.onHud({
        s: p.sRef.current,
        total: p.total,
        pos: pose.p,
        scanning: pose.scanning && p.playing,
        rack: pose.rackKey,
        coverage: covPct,
        battery: 100 - (p.sRef.current / Math.max(1, p.total)) * 62,
        inView: inView.length,
      });
    }
  });

  return (
    <>
      <hemisphereLight args={['#bcd7ff', '#0b1622', 0.55]} />
      <ambientLight intensity={0.25} />
      <directionalLight position={[8, 14, 10]} intensity={1.15} castShadow shadow-mapSize={[1024, 1024]} shadow-camera-left={-25} shadow-camera-right={25} shadow-camera-top={20} shadow-camera-bottom={-20} />
      <pointLight position={[0, 6, 4]} intensity={8} distance={30} color="#4DA3FF" />

      {/* floor */}
      <mesh rotation-x={-Math.PI / 2} position={[centre.x, 0, centre.z]} receiveShadow onPointerMissed={() => p.onSelect(null)}>
        <planeGeometry args={[120, 120]} />
        <meshStandardMaterial color="#0A1524" roughness={0.95} />
      </mesh>
      <Grid position={[centre.x, 0.005, centre.z]} args={[60, 60]} cellSize={1} cellThickness={0.6} cellColor="#16304b" sectionSize={5} sectionThickness={1} sectionColor="#24507a" fadeDistance={55} fadeStrength={1.5} infiniteGrid />
      {/* aisle safety markings */}
      {p.layout.racks.map((r) => (
        <group key={`aisle-${r.key}`}>
          {[0.25, DIM.aisle - 0.25].map((dz) => (
            <mesh key={dz} rotation-x={-Math.PI / 2} position={[r.origin[0] + r.width / 2, 0.01, r.faceZ + dz]}>
              <planeGeometry args={[r.width, 0.08]} />
              <meshBasicMaterial color="#F5B942" transparent opacity={0.55} />
            </mesh>
          ))}
        </group>
      ))}

      {p.layout.racks.map((r) => (
        <Rack key={r.key} rack={r} heat={p.heat} selected={p.selected} scanned={p.scanned} onSelect={p.onSelect} onHover={p.onHover} />
      ))}

      {p.showPath && <Line points={p.path.map((w) => w.p)} color="#4DA3FF" lineWidth={1.4} dashed dashSize={0.35} gapSize={0.22} transparent opacity={0.7} />}

      <Drone ref={drone} cov={p.cov} showFrustum={p.showFrustum} playing={p.playing} />

      {/* dock */}
      <mesh position={[p.path[0].p[0], 0.05, p.path[0].p[2]]} receiveShadow>
        <cylinderGeometry args={[0.55, 0.6, 0.1, 32]} />
        <meshStandardMaterial color="#122438" emissive="#4DA3FF" emissiveIntensity={0.25} />
      </mesh>


      <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.08} maxPolarAngle={Math.PI / 2.05} minDistance={2} maxDistance={70} />
    </>
  );
};

/* ================================================================== RACK */

const Rack: React.FC<{ rack: RackLayout; heat: boolean; selected: string | null; scanned: Set<string>; onSelect: (k: string) => void; onHover: (k: string | null) => void }> = ({ rack, heat, selected, scanned, onSelect, onHover }) => {
  const [ox, , oz] = rack.origin;
  const uprightXs = Array.from({ length: rack.cols + 1 }, (_, i) => ox + i * DIM.binW);
  const levels = Array.from({ length: rack.shelves + 1 }, (_, i) => DIM.baseH + i * DIM.shelfH);
  return (
    <group>
      {uprightXs.map((x, i) =>
        [oz + 0.04, oz + DIM.depth - 0.04].map((z) => (
          <mesh key={`${i}-${z}`} position={[x, rack.height / 2, z]} castShadow>
            <boxGeometry args={[0.08, rack.height + 0.1, 0.08]} />
            <meshStandardMaterial color="#1F5FA8" metalness={0.6} roughness={0.35} />
          </mesh>
        ))
      )}
      {levels.map((y, i) => (
        <group key={i}>
          {[oz + 0.04, oz + DIM.depth - 0.04].map((z) => (
            <mesh key={z} position={[ox + rack.width / 2, y, z]} castShadow>
              <boxGeometry args={[rack.width, 0.1, 0.06]} />
              <meshStandardMaterial color="#E07B2A" metalness={0.3} roughness={0.5} />
            </mesh>
          ))}
          <mesh position={[ox + rack.width / 2, y - 0.02, oz + DIM.depth / 2]} receiveShadow>
            <boxGeometry args={[rack.width, 0.02, DIM.depth - 0.08]} />
            <meshStandardMaterial color="#2B3747" roughness={0.9} />
          </mesh>
        </group>
      ))}

      {rack.slots.map((s) => (
        <SlotView key={s.key} slot={s} heat={heat} selected={selected === s.key} scanned={scanned.has(s.key)} onSelect={onSelect} onHover={onHover} />
      ))}
    </group>
  );
};

/* ================================================================== SLOT */

const BOX = { w: 0.3, h: 0.34, d: 0.55 };

function seeded(n: number) {
  const x = Math.sin(n * 9301 + 49297) * 233280;
  return x - Math.floor(x);
}

const SlotView: React.FC<{ slot: Slot; heat: boolean; selected: boolean; scanned: boolean; onSelect: (k: string) => void; onHover: (k: string | null) => void }> = ({ slot, heat, selected, scanned, onSelect, onHover }) => {
  const [hover, setHover] = useState(false);
  const glow = useRef<THREE.MeshStandardMaterial>(null);
  const b = slot.bin;
  const status = b?.currentStatus ?? 'NORMAL';
  const anomalous = !!b && status !== 'NORMAL';
  const [cx, cy, cz] = slot.center;
  const floorY = cy - DIM.shelfH / 2 + 0.01;

  // boxes on the shelf
  const boxes = useMemo(() => {
    const out: { pos: [number, number, number]; color: string; opacity: number }[] = [];
    let n: number;
    let color: string;
    let opacity = 1;
    if (b) {
      n = Math.min(b.observedQty, 6);
      color = skuColor(b.observedSku ?? b.expectedSku);
    } else {
      n = Math.floor(seeded(cx * 7 + cy * 13 + cz) * 4);
      color = '#3A4A5E';
      opacity = 0.75;
    }
    for (let i = 0; i < n; i++) {
      const layer = Math.floor(i / 3);
      const k = i % 3;
      const perRow = Math.min(3, n - layer * 3);
      const x = cx + (k - (perRow - 1) / 2) * (BOX.w + 0.06);
      out.push({ pos: [x, floorY + BOX.h / 2 + layer * (BOX.h + 0.01), cz + 0.05], color, opacity });
    }
    return out;
  }, [b, cx, cy, cz, floorY]);

  useFrame((st) => {
    if (glow.current) {
      const base = heat ? 0.35 : anomalous ? 0.22 : 0;
      const pulse = status === 'CRITICAL' ? 0.25 * (0.5 + 0.5 * Math.sin(st.clock.elapsedTime * 4)) : 0;
      glow.current.opacity = Math.min(0.75, base + pulse + (selected ? 0.25 : 0) + (hover ? 0.12 : 0));
    }
  });

  const riskScore = slot.disc?.risk.score ?? (anomalous ? 50 : 0);
  const heatColor = new THREE.Color().setHSL((1 - Math.min(1, riskScore / 90)) * 0.33, 0.85, 0.5);
  const frameColor = heat ? `#${heatColor.getHexString()}` : anomalous ? STATUS_COLOR[status] : scanned && b ? '#4DA3FF' : '#2E4560';
  const missing = b && b.expectedQty > 0 && b.observedQty === 0;

  return (
    <group>
      {boxes.map((bx, i) => (
        <mesh key={i} position={bx.pos} castShadow receiveShadow>
          <boxGeometry args={[BOX.w, BOX.h, BOX.d]} />
          <meshStandardMaterial color={bx.color} roughness={0.75} transparent={bx.opacity < 1} opacity={bx.opacity} />
        </mesh>
      ))}
      {/* ghost of expected stock when missing */}
      {missing && (
        <mesh position={[cx, floorY + BOX.h / 2, cz + 0.05]}>
          <boxGeometry args={[BOX.w * 3 + 0.12, BOX.h, BOX.d]} />
          <meshBasicMaterial color="#FF5C6C" wireframe transparent opacity={0.6} />
        </mesh>
      )}
      {/* label plate on the beam */}
      {b && (
        <mesh position={[cx, floorY - 0.03, cz + DIM.depth / 2 - 0.005]}>
          <planeGeometry args={[0.6, 0.07]} />
          <meshBasicMaterial color={b.observedSku?.includes('MISMATCH') ? '#FF5C6C' : '#F4F7FA'} />
        </mesh>
      )}
      {/* status / heat glow on the slot face */}
      {(b || heat) && (
        <mesh position={[cx, cy, cz + DIM.depth / 2 + 0.02]}>
          <planeGeometry args={[DIM.binW - 0.12, DIM.shelfH - 0.14]} />
          <meshStandardMaterial ref={glow} color={frameColor} emissive={frameColor} emissiveIntensity={0.8} transparent opacity={0} depthWrite={false} />
        </mesh>
      )}
      {b && <SlotFrame center={[cx, cy, cz]} color={selected ? '#FFFFFF' : frameColor} opacity={anomalous || selected || scanned ? 1 : 0.35} />}
      {/* hit box */}
      <mesh
        position={[cx, cy, cz]}
        onClick={(e) => {
          e.stopPropagation();
          onSelect(slot.key);
        }}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHover(true);
          onHover(slot.key);
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => {
          setHover(false);
          onHover(null);
          document.body.style.cursor = 'auto';
        }}
      >
        <boxGeometry args={[DIM.binW - 0.06, DIM.shelfH - 0.06, DIM.depth]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>

    </group>
  );
};

const SlotFrame: React.FC<{ center: [number, number, number]; color: string; opacity: number }> = ({ center, color, opacity }) => {
  const geo = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(DIM.binW - 0.1, DIM.shelfH - 0.12, DIM.depth - 0.04)), []);
  return (
    <lineSegments geometry={geo} position={center}>
      <lineBasicMaterial color={color} transparent opacity={opacity} />
    </lineSegments>
  );
};

/* ================================================================= DRONE */

const Drone = React.forwardRef<THREE.Group, { cov: CoverageModel; showFrustum: boolean; playing: boolean }>(({ cov, showFrustum, playing }, ref) => {
  const rotors = useRef<THREE.Group[]>([]);
  const led = useRef<THREE.MeshStandardMaterial>(null);
  const frustum = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const D = cov.standoff - 0.12;
    const w = cov.W / 2;
    const h = cov.L / 2;
    const v = new Float32Array([0, 0, 0, -w, -h, -D, w, -h, -D, w, h, -D, -w, h, -D]);
    g.setAttribute('position', new THREE.BufferAttribute(v, 3));
    g.setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 1]);
    g.computeVertexNormals();
    return g;
  }, [cov]);
  const edges = useMemo(() => new THREE.EdgesGeometry(frustum), [frustum]);

  useFrame((st, dt) => {
    rotors.current.forEach((r, i) => r && (r.rotation.y += (playing ? 40 : 4) * dt * (i % 2 ? 1 : -1)));
    if (led.current) led.current.emissiveIntensity = 1 + Math.sin(st.clock.elapsedTime * 6) * 0.8;
  });

  const arms: [number, number][] = [
    [0.22, 0.22],
    [-0.22, 0.22],
    [0.22, -0.22],
    [-0.22, -0.22],
  ];
  return (
    <group ref={ref}>
      {/* body */}
      <mesh castShadow>
        <boxGeometry args={[0.2, 0.07, 0.26]} />
        <meshStandardMaterial color="#E8EEF5" metalness={0.4} roughness={0.35} />
      </mesh>
      <mesh position={[0, 0.045, 0]}>
        <boxGeometry args={[0.12, 0.03, 0.14]} />
        <meshStandardMaterial color="#1B2438" />
      </mesh>
      {arms.map(([x, z], i) => (
        <group key={i}>
          <mesh position={[x / 2, 0, z / 2]} rotation={[0, Math.atan2(x, z), 0]}>
            <boxGeometry args={[0.025, 0.02, 0.33]} />
            <meshStandardMaterial color="#2D3A54" />
          </mesh>
          <mesh position={[x, 0.02, z]}>
            <cylinderGeometry args={[0.025, 0.03, 0.05, 12]} />
            <meshStandardMaterial color="#1B2438" />
          </mesh>
          <group position={[x, 0.05, z]} ref={(el) => el && (rotors.current[i] = el)}>
            <mesh>
              <boxGeometry args={[0.2, 0.004, 0.025]} />
              <meshStandardMaterial color="#8FA4B8" transparent opacity={0.85} />
            </mesh>
          </group>
          <mesh position={[x, 0.05, z]} rotation-x={-Math.PI / 2}>
            <ringGeometry args={[0.1, 0.112, 24]} />
            <meshBasicMaterial color="#E8793A" side={THREE.DoubleSide} />
          </mesh>
        </group>
      ))}
      {/* gimbal camera (faces −Z, the rack face) */}
      <mesh position={[0, -0.06, -0.12]}>
        <sphereGeometry args={[0.04, 16, 16]} />
        <meshStandardMaterial color="#1B2438" metalness={0.8} roughness={0.2} />
      </mesh>
      <mesh position={[0.09, 0.01, -0.13]}>
        <sphereGeometry args={[0.014, 8, 8]} />
        <meshStandardMaterial ref={led} color="#39D98A" emissive="#39D98A" emissiveIntensity={1.5} />
      </mesh>
      {showFrustum && (
        <group position={[0, -0.06, -0.12]}>
          <mesh geometry={frustum}>
            <meshBasicMaterial color="#4DA3FF" transparent opacity={0.1} side={THREE.DoubleSide} depthWrite={false} />
          </mesh>
          <lineSegments geometry={edges}>
            <lineBasicMaterial color="#4DA3FF" transparent opacity={0.8} />
          </lineSegments>
          {/* footprint on the rack face */}
          <mesh position={[0, 0, -(cov.standoff - 0.12) + 0.01]}>
            <planeGeometry args={[cov.W, cov.L]} />
            <meshBasicMaterial color="#4DA3FF" transparent opacity={0.16} depthWrite={false} />
          </mesh>
        </group>
      )}
    </group>
  );
});
Drone.displayName = 'Drone';

/* ======================================================== error boundary */

class TwinErrorBoundary extends Component<{ children: React.ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(e: Error) {
    return { error: e.message };
  }
  render() {
    if (this.state.error)
      return (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-6 gap-2">
          <div className="text-sm font-bold text-[#FF5C6C]">3D view unavailable</div>
          <div className="text-xs text-[#8FA4B8] max-w-md">WebGL could not start in this browser ({this.state.error}). Enable hardware acceleration or try Chrome / Edge — the rest of AEROVUE works without it.</div>
        </div>
      );
    return this.props.children;
  }
}

export default DigitalTwin3D;
