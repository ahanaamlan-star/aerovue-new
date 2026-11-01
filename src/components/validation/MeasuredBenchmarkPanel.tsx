import React, { useEffect, useState } from 'react';
import { FlaskConical, ArrowRight } from 'lucide-react';
import type { BenchmarkSummary } from '../../vision/visionScan';

/** Shows benchmark runs measured in the Live Vision Lab (persisted in this browser). */
export const MeasuredBenchmarkPanel: React.FC<{ onOpenLiveVision?: () => void }> = ({ onOpenLiveVision }) => {
  const [runs, setRuns] = useState<BenchmarkSummary[]>([]);
  useEffect(() => {
    try {
      setRuns(JSON.parse(localStorage.getItem('aerovue.benchmarks') || '[]'));
    } catch {
      setRuns([]);
    }
  }, []);

  return (
    <div className="rounded-lg border border-[#39D98A]/40 bg-[#0D1B2A] p-4 space-y-3">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 text-[12px] font-bold text-[#F4F7FA]">
            <FlaskConical className="h-4 w-4 text-[#39D98A]" /> MEASURED · LIVE VISION BENCHMARK
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#39D98A]/15 text-[#39D98A] border border-[#39D98A]/40">COMPUTED, NOT CLAIMED</span>
          </div>
          <p className="text-[11px] text-[#8FA4B8] mt-1">
            Precision / recall of the real CV pipeline on seeded synthetic racks with hidden faults. Run more benchmarks in the Live Vision Lab — results appear here.
          </p>
        </div>
        {onOpenLiveVision && (
          <button onClick={onOpenLiveVision} className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#39D98A] text-[#07111F] text-[11px] font-bold">
            OPEN LIVE VISION LAB <ArrowRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {runs.length === 0 ? (
        <div className="text-[11px] text-[#8FA4B8] border border-dashed border-[#24364A] rounded p-4 text-center">
          No measured benchmark in this browser yet. Open the Live Vision Lab and press <b className="text-[#F4F7FA]">RUN BENCHMARK</b> (≈5 s).
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-[11px]">
            <thead>
              <tr className="text-left text-[#8FA4B8] border-b border-[#24364A]">
                <th className="py-1.5">Configuration</th><th>Bins scored</th><th>Faults</th><th>Precision</th><th>Recall</th><th>F1</th><th>Type accuracy</th><th>Latency / rack</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((b, i) => (
                <tr key={i} className="border-b border-[#24364A]/50 text-[#F4F7FA]">
                  <td className="py-1.5 text-[#8FA4B8]">{b.runs.length} racks · stress {Math.round((b.stress ?? 0) * 100)}% · {b.frames ?? 1} pass(es){b.ocr ? ' · OCR' : ''}</td>
                  <td>{b.binsEvaluated}</td>
                  <td>{b.faultsInjected}</td>
                  <td className="text-[#39D98A] font-bold">{(b.precision * 100).toFixed(1)}%</td>
                  <td className="text-[#39D98A] font-bold">{(b.recall * 100).toFixed(1)}%</td>
                  <td className="text-[#4DA3FF] font-bold">{(b.f1 * 100).toFixed(1)}%</td>
                  <td>{(b.typeAccuracy * 100).toFixed(0)}%</td>
                  <td>{b.meanLatencyMs.toFixed(0)} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-[10px] text-[#8FA4B8]">Synthetic benchmark ≠ field validation. Physical warehouse trials remain on the 75-day plan.</p>
    </div>
  );
};
