/**
 * AEROVUE Evidence Report Export
 * - Printable HTML audit report (Save as PDF from the browser print dialog)
 * - CSV (spreadsheet / WMS reconciliation)
 * - JSON (machine-readable evidence pack)
 */

import type { DiscrepancyRecord } from '../types';

const esc = (v: unknown) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function download(name: string, mime: string, content: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

export function exportDiscrepanciesCsv(list: DiscrepancyRecord[]) {
  const head = [
    'id', 'scan_id', 'timestamp', 'bin', 'zone', 'rack', 'shelf', 'type', 'expected_sku', 'observed_sku',
    'expected_qty', 'observed_qty', 'delta', 'confidence_pct', 'vision_conf', 'spatial_conf', 'temporal_conf',
    'risk_level', 'risk_score', 'persistence_scans', 'requires_human_verification', 'verification_status',
    'evidence_source', 'recommended_action',
  ];
  const rows = list.map((d) => [
    d.id, d.scanId, d.timestamp, d.location.binDisplay, d.zone, d.rack, d.shelf, d.discrepancyType,
    d.expectedSku ?? '', d.observedSku ?? '', d.expectedQuantity, d.observedQuantity, d.quantityDelta,
    d.confidence.overall, d.confidence.visionConfidence.toFixed(3), d.confidence.spatialConfidence.toFixed(3),
    d.confidence.temporalConfidence.toFixed(3), d.risk.level, d.risk.score, d.persistence.scanCount,
    d.requiresHumanVerification, d.verification.status, d.evidence.source ?? 'SIMULATED', d.explanation.recommendedAction,
  ]);
  const csv = [head, ...rows]
    .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
    .join('\n');
  download(`aerovue-discrepancies-${stamp()}.csv`, 'text/csv', csv);
}

export function exportDiscrepanciesJson(list: DiscrepancyRecord[], meta: Record<string, unknown> = {}) {
  const payload = {
    product: 'AEROVUE — AI-Powered Aerial Discrepancy Intelligence',
    challenge: 'A.U.D.I.T. — Autonomous UAV Discrepancy Identification Trials',
    generatedAt: new Date().toISOString(),
    ...meta,
    discrepancies: list,
  };
  download(`aerovue-evidence-pack-${stamp()}.json`, 'application/json', JSON.stringify(payload, null, 2));
}

const RISK_COL: Record<string, string> = { CRITICAL: '#d64541', HIGH: '#e07b2a', MEDIUM: '#c9a227', LOW: '#2e8b4e' };

export function openHtmlReport(list: DiscrepancyRecord[], meta: { title?: string; scanId?: string; notes?: string } = {}) {
  const counts = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'].map((l) => [l, list.filter((d) => d.risk.level === l).length] as const);
  const live = list.filter((d) => d.evidence.source === 'LIVE_VISION').length;
  const cards = list
    .map(
      (d) => `
  <section class="card">
    <div class="row">
      <div>
        <div class="id">${esc(d.id)} · ${esc(d.location.binDisplay)}</div>
        <h2>${esc(d.discrepancyType.replace(/_/g, ' '))}</h2>
      </div>
      <span class="pill" style="background:${RISK_COL[d.risk.level] ?? '#555'}">${esc(d.risk.level)} · ${d.risk.score}</span>
    </div>
    <div class="grid">
      <div class="imgs">
        ${d.evidence.baselineImageSrc ? `<figure><img src="${d.evidence.baselineImageSrc}"/><figcaption>Reference scan</figcaption></figure>` : ''}
        ${d.evidence.imageSrc ? `<figure><img src="${d.evidence.imageSrc}"/><figcaption>${d.evidence.source === 'LIVE_VISION' ? 'Current scan · annotated' : 'Evidence frame (simulated)'}</figcaption></figure>` : ''}
      </div>
      <table>
        <tr><th>Expected</th><td>${esc(d.expectedSku ?? '—')} × ${d.expectedQuantity}</td></tr>
        <tr><th>Observed</th><td>${esc(d.observedSku ?? '—')} × ${d.observedQuantity}</td></tr>
        <tr><th>Confidence</th><td>${d.confidence.overall}% (vision ${(d.confidence.visionConfidence * 100).toFixed(0)} · spatial ${(d.confidence.spatialConfidence * 100).toFixed(0)} · temporal ${(d.confidence.temporalConfidence * 100).toFixed(0)})</td></tr>
        <tr><th>Persistence</th><td>${d.persistence.scanCount} scan(s) · ${esc(d.temporalLifecycle ?? '')}</td></tr>
        <tr><th>Evidence</th><td>${esc(d.evidence.notes ?? d.explanation.evidenceSummary)}</td></tr>
        <tr><th>Why</th><td>${esc(d.explanation.why)}</td></tr>
        <tr><th>Action</th><td><b>${esc(d.explanation.recommendedAction)}</b></td></tr>
        <tr><th>Verification</th><td>${esc(d.verification.status.replace(/_/g, ' '))}${d.verification.notes ? ` — ${esc(d.verification.notes)}` : ''}</td></tr>
      </table>
    </div>
  </section>`
    )
    .join('');

  const html = `<!doctype html><html><head><meta charset="utf-8"/><title>AEROVUE Discrepancy Report</title>
<style>
  *{box-sizing:border-box} body{font-family:Inter,Segoe UI,Arial,sans-serif;color:#1b2438;margin:0;background:#f3f5f9}
  header{background:#0b1a2c;color:#fff;padding:28px 40px} header h1{margin:0;font-size:26px;letter-spacing:.5px}
  header p{margin:4px 0 0;color:#9fb3c8;font-size:13px} .wrap{padding:24px 40px;max-width:1100px;margin:auto}
  .kpis{display:flex;gap:12px;margin:0 0 20px} .kpi{flex:1;background:#fff;border-radius:10px;padding:14px 16px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
  .kpi b{display:block;font-size:24px} .kpi span{font-size:11px;color:#5b6578;text-transform:uppercase;letter-spacing:.6px}
  .card{background:#fff;border-radius:12px;padding:18px 20px;margin:0 0 16px;box-shadow:0 1px 3px rgba(0,0,0,.08);page-break-inside:avoid}
  .row{display:flex;justify-content:space-between;align-items:flex-start} .id{font-size:11px;color:#5b6578;font-family:monospace}
  h2{margin:2px 0 10px;font-size:18px} .pill{color:#fff;border-radius:20px;padding:4px 12px;font-size:12px;font-weight:700}
  .grid{display:grid;grid-template-columns:300px 1fr;gap:18px} .imgs{display:flex;flex-direction:column;gap:8px}
  figure{margin:0} figure img{width:100%;border-radius:6px;border:1px solid #dde3ec} figcaption{font-size:10px;color:#5b6578}
  table{border-collapse:collapse;width:100%;font-size:12.5px} th{text-align:left;color:#5b6578;font-weight:600;width:120px;vertical-align:top;padding:5px 8px 5px 0}
  td{padding:5px 0;border-bottom:1px solid #eef1f5} .note{font-size:11px;color:#5b6578;margin-top:24px}
  .bar{display:flex;justify-content:flex-end;padding:10px 40px} button{background:#e8793a;color:#fff;border:0;border-radius:6px;padding:8px 16px;font-weight:700;cursor:pointer}
  @media print{.bar{display:none} body{background:#fff}}
</style></head><body>
<header><h1>AEROVUE · Discrepancy Intelligence Report</h1>
<p>${esc(meta.title ?? 'A.U.D.I.T. — Autonomous UAV Discrepancy Identification Trials')} · Generated ${new Date().toLocaleString()}${meta.scanId ? ` · Scan ${esc(meta.scanId)}` : ''}</p></header>
<div class="bar"><button onclick="window.print()">Save as PDF / Print</button></div>
<div class="wrap">
  <div class="kpis">
    <div class="kpi"><b>${list.length}</b><span>Discrepancies</span></div>
    ${counts.map(([l, n]) => `<div class="kpi"><b style="color:${RISK_COL[l]}">${n}</b><span>${l}</span></div>`).join('')}
    <div class="kpi"><b>${live}</b><span>Measured by Live Vision</span></div>
  </div>
  ${cards || '<p>No discrepancies in the current queue.</p>'}
  <p class="note">Confidence = w·vision + w·spatial + w·temporal; Risk = Severity × Confidence × Persistence (prototype model).
  Findings marked "simulated" come from demo data; "Live Vision" findings were computed from image pixels in the browser.
  ${meta.notes ? esc(meta.notes) : ''}</p>
</div></body></html>`;
  const blob = new Blob([html], { type: 'text/html' });
  const url = URL.createObjectURL(blob);
  const w = window.open(url, '_blank');
  if (!w) download(`aerovue-report-${stamp()}.html`, 'text/html', html);
}
