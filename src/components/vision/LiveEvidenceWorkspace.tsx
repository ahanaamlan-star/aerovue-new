import React, { useState } from 'react';
import { CheckCircle2, XCircle, RotateCcw, ShieldAlert, Aperture, ScanText, FileText, ArrowLeftRight } from 'lucide-react';
import type { DiscrepancyRecord } from '../../types';
import { openHtmlReport } from '../../services/reportExport';

interface Props {
  discrepancy: DiscrepancyRecord;
  all: DiscrepancyRecord[];
  onSelect: (d: DiscrepancyRecord) => void;
  onUpdateVerification: (id: string, status: DiscrepancyRecord['verification']['status'], notes?: string) => void;
  onOpenDemoWorkspace: () => void;
}

const RISK: Record<string, string> = { CRITICAL: '#FF5C6C', HIGH: '#F5B942', MEDIUM: '#4DA3FF', LOW: '#39D98A' };
const panel = 'rounded-lg border border-[#24364A] bg-[#0D1B2A]';

export const LiveEvidenceWorkspace: React.FC<Props> = ({ discrepancy: d, all, onSelect, onUpdateVerification, onOpenDemoWorkspace }) => {
  const [notes, setNotes] = useState('');
  const live = all.filter((x) => x.evidence.source === 'LIVE_VISION');
  const c = d.confidence;
  const vs = d.verification.status;

  const Bar = ({ label, v, w, color }: { label: string; v: number; w: number; color: string }) => (
    <div>
      <div className="flex justify-between text-[11px]"><span className="text-[#F4F7FA]">{label}</span><span className="font-mono text-[#F4F7FA]">{Math.round(v * 100)}% <span className="text-[#8FA4B8]">· w {w.toFixed(2)}</span></span></div>
      <div className="h-1.5 rounded bg-[#07111F] mt-1"><div className="h-1.5 rounded" style={{ width: `${v * 100}%`, background: color }} /></div>
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 border-b border-[#24364A] pb-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl font-bold tracking-tight text-[#F4F7FA] font-display">EVIDENCE WORKSPACE</h1>
            <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-[#39D98A]/15 text-[#39D98A] border border-[#39D98A]/40">MEASURED · LIVE VISION</span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#122438] text-[#8FA4B8] border border-[#24364A]">{d.id} · {d.scanId}</span>
          </div>
          <p className="text-xs text-[#8FA4B8] font-mono mt-1">Every value below was computed from image pixels — reference vs current frame of bin {d.location.binDisplay}.</p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => openHtmlReport([d], { title: `Evidence dossier · ${d.id}`, scanId: d.scanId })} className="flex items-center gap-1.5 px-3 py-2 rounded border border-[#24364A] text-xs font-bold text-[#F4F7FA] hover:border-[#4DA3FF]">
            <FileText className="h-3.5 w-3.5 text-[#4DA3FF]" /> EXPORT DOSSIER
          </button>
          <button onClick={onOpenDemoWorkspace} className="flex items-center gap-1.5 px-3 py-2 rounded border border-[#24364A] text-xs text-[#8FA4B8] hover:text-white">
            <ArrowLeftRight className="h-3.5 w-3.5" /> Demo perception workspace
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* queue */}
        <div className={`${panel} xl:col-span-2 p-2 space-y-1 h-fit`}>
          <div className="text-[10px] font-bold text-[#8FA4B8] px-1 py-1">LIVE FINDINGS · {live.length}</div>
          {live.map((x) => (
            <button key={x.id} onClick={() => onSelect(x)} className={`w-full text-left px-2 py-1.5 rounded border ${x.id === d.id ? 'border-[#4DA3FF] bg-[#122438]' : 'border-transparent hover:bg-[#122438]'}`}>
              <div className="text-[11px] font-mono font-bold text-[#F4F7FA]">{x.location.binDisplay}</div>
              <div className="text-[10px] font-bold" style={{ color: RISK[x.risk.level] }}>{x.discrepancyType.replace(/_/g, ' ')}</div>
            </button>
          ))}
        </div>

        {/* imagery */}
        <div className="xl:col-span-6 space-y-4">
          <div className={`${panel} p-3`}>
            <div className="flex items-center justify-between mb-2">
              <div className="text-[11px] font-bold text-[#F4F7FA] flex items-center gap-1.5"><Aperture className="h-3.5 w-3.5 text-[#4DA3FF]" /> REFERENCE vs CURRENT · BIN {d.location.binDisplay}</div>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded" style={{ color: RISK[d.risk.level], background: `${RISK[d.risk.level]}22` }}>
                {d.risk.level} · RISK {d.risk.score}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {[['REFERENCE SCAN', d.evidence.baselineImageSrc], ['CURRENT SCAN · ANNOTATED', d.evidence.imageSrc]].map(([n, src]) => (
                <figure key={n as string} className="space-y-1">
                  {src ? <img src={src as string} alt={`${n} for ${d.location.binDisplay}`} className="w-full max-h-[420px] object-contain rounded border border-[#24364A] bg-[#07111F]" /> : <div className="aspect-square rounded border border-dashed border-[#24364A]" />}
                  <figcaption className="text-[10px] font-mono text-[#8FA4B8]">{n}</figcaption>
                </figure>
              ))}
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-3">
              {[
                ['Expected', `${d.expectedSku ?? '—'} ×${d.expectedQuantity}`],
                ['Observed', `${d.observedSku ?? '—'} ×${d.observedQuantity}`],
                ['Δ quantity', `${d.quantityDelta > 0 ? '+' : ''}${d.quantityDelta}`],
                ['Change score', d.evidence.changeScore !== undefined ? `${Math.round(d.evidence.changeScore * 100)}/100` : '—'],
              ].map(([k, v]) => (
                <div key={k} className="rounded border border-[#24364A] bg-[#07111F] px-2 py-1.5">
                  <div className="text-[9px] uppercase tracking-wider text-[#8FA4B8]">{k}</div>
                  <div className="text-xs font-bold font-mono text-[#F4F7FA] truncate">{v}</div>
                </div>
              ))}
            </div>
          </div>

          <div className={`${panel} p-3`}>
            <div className="text-[11px] font-bold text-[#F4F7FA] mb-2 flex items-center gap-1.5"><ScanText className="h-3.5 w-3.5 text-[#39D9C8]" /> DETECTED OBJECTS & LABEL</div>
            <div className="flex flex-wrap gap-1.5">
              {d.evidence.detectedBoxes.map((b) => (
                <span key={b.id} className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-[#24364A] bg-[#07111F] text-[#F4F7FA]">
                  {b.id.split('-').pop()} · {b.label} · {Math.round(b.confidence * 100)}%
                </span>
              ))}
              {d.evidence.detectedBoxes.length === 0 && <span className="text-[11px] text-[#8FA4B8]">No objects detected in this bin.</span>}
            </div>
            <div className="text-[11px] text-[#8FA4B8] mt-2">
              Shelf label (OCR): <span className="font-mono text-[#39D9C8]">{d.evidence.labelText ?? 'not read'}</span> · counting method: <span className="font-mono text-[#F4F7FA]">{d.evidence.countMethod}</span>
            </div>
          </div>
        </div>

        {/* reasoning */}
        <div className="xl:col-span-4 space-y-4">
          <div className={`${panel} p-3 space-y-2.5`}>
            <div className="flex justify-between items-center">
              <div className="text-[11px] font-bold text-[#F4F7FA]">CONFIDENCE STACK</div>
              <div className="text-sm font-bold font-mono text-[#4DA3FF]">{c.overall}%</div>
            </div>
            <Bar label="Vision (measured)" v={c.visionConfidence} w={c.weights.vision} color="#4DA3FF" />
            <Bar label="Spatial (measured)" v={c.spatialConfidence} w={c.weights.spatial} color="#39D98A" />
            <Bar label="Temporal persistence" v={c.temporalConfidence} w={c.weights.temporal} color="#F5B942" />
            {d.requiresHumanVerification && (
              <div className="flex items-start gap-2 text-[11px] text-[#F5B942] bg-[#F5B942]/10 border border-[#F5B942]/40 rounded p-2">
                <ShieldAlert className="h-4 w-4 shrink-0" /> Below the 85% autonomy threshold — operator confirmation required.
              </div>
            )}
          </div>

          <div className={`${panel} p-3 space-y-1.5 text-[11px]`}>
            <div className="text-[11px] font-bold text-[#F4F7FA] mb-1">EXPLAINABILITY DOSSIER</div>
            {(
              [
                ['What', d.explanation.what],
                ['Where', d.explanation.where],
                ['Why', d.explanation.why],
                ['Evidence', d.evidence.notes ?? d.explanation.evidenceSummary],
                ['Confidence', d.explanation.confidenceStatement],
              ] as const
            ).map(([k, v]) => (
              <div key={k}><span className="text-[#8FA4B8] uppercase text-[9px] tracking-wider">{k}</span><div className="text-[#F4F7FA]">{v}</div></div>
            ))}
            <div className="rounded border border-[#4DA3FF]/40 bg-[#4DA3FF]/10 p-2 mt-1">
              <div className="text-[9px] uppercase tracking-wider text-[#4DA3FF]">Recommended action</div>
              <div className="text-[#F4F7FA] font-semibold">{d.explanation.recommendedAction}</div>
            </div>
            <div className="text-[10px] font-mono text-[#8FA4B8] pt-1">
              Risk = S {d.risk.severityFactor.toFixed(2)} × C {(c.overall / 100).toFixed(2)} × P {d.risk.persistenceFactor.toFixed(2)} → {d.risk.score} · persistence {d.persistence.scanCount} scan(s)
            </div>
          </div>

          <div className={`${panel} p-3 space-y-2`}>
            <div className="flex justify-between items-center">
              <div className="text-[11px] font-bold text-[#F4F7FA]">OPERATOR SIGN-OFF</div>
              <span className={`text-[10px] font-bold ${vs === 'CONFIRMED' ? 'text-[#39D98A]' : vs === 'DISMISSED_FALSE_POSITIVE' ? 'text-[#8FA4B8]' : vs === 'REFLIGHT_REQUESTED' ? 'text-[#4DA3FF]' : 'text-[#F5B942]'}`}>{vs.replace(/_/g, ' ')}</span>
            </div>
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Verification notes (e.g. confirmed with floor lead)…" className="w-full bg-[#07111F] border border-[#24364A] rounded p-2 text-[11px] text-[#F4F7FA] outline-none focus:border-[#4DA3FF]" />
            <div className="grid grid-cols-3 gap-2">
              <button onClick={() => onUpdateVerification(d.id, 'CONFIRMED', notes || undefined)} className="flex items-center justify-center gap-1 py-1.5 rounded border border-[#39D98A]/60 text-[#39D98A] text-[11px] font-bold hover:bg-[#39D98A]/10"><CheckCircle2 className="h-3.5 w-3.5" /> Confirm</button>
              <button onClick={() => onUpdateVerification(d.id, 'DISMISSED_FALSE_POSITIVE', notes || undefined)} className="flex items-center justify-center gap-1 py-1.5 rounded border border-[#24364A] text-[#8FA4B8] text-[11px] font-bold hover:text-white"><XCircle className="h-3.5 w-3.5" /> Dismiss</button>
              <button onClick={() => onUpdateVerification(d.id, 'REFLIGHT_REQUESTED', notes || undefined)} className="flex items-center justify-center gap-1 py-1.5 rounded border border-[#4DA3FF]/60 text-[#4DA3FF] text-[11px] font-bold hover:bg-[#4DA3FF]/10"><RotateCcw className="h-3.5 w-3.5" /> Re-scan</button>
            </div>
            {d.verification.verifiedAt && <div className="text-[10px] font-mono text-[#8FA4B8]">Logged {d.verification.verifiedAt}{d.verification.notes ? ` · "${d.verification.notes}"` : ''}</div>}
          </div>
        </div>
      </div>
    </div>
  );
};
