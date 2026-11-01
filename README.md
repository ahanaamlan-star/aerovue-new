# AEROVUE — AI-Powered Aerial Discrepancy Intelligence

> **See Beyond. Detect Smarter.**
> Prototype for **A.U.D.I.T. — Autonomous UAV Discrepancy Identification Trials** · SEVA FIRST Innovation Challenge 2026
> Innovator: **Ahana Amlan Sahoo**

AEROVUE turns rack-face imagery (from a UAV, a phone or a webcam) into **actionable discrepancy intelligence**:
*what* is wrong, *where*, *since when*, *how sure* the system is, *how urgent* it is — with visual evidence and a human sign-off trail.

```
SENSE  →  DETECT  →  CORRELATE  →  ASSESS  →  DECIDE
frames    segment     objects→bins   confidence   risk-ranked queue
          count·OCR   SKU matching   multi-frame  evidence · sign-off
```

---

## What is real and what is simulated

| Capability | Status | Where |
|---|---|---|
| Foreground segmentation, morphology, connected-component object counting | **Real** (runs on pixels in the browser) | Live Vision Lab |
| SKU appearance signatures learned from the reference scan + colour classification | **Real** | Live Vision Lab |
| Shape filtering of glare / cables / occluders | **Real** | Live Vision Lab |
| Shelf-label OCR (Tesseract LSTM, self-hosted WebAssembly, works offline) | **Real** | Live Vision Lab |
| Multi-frame confirmation (3 re-scan passes, majority vote, least-occluded evidence) | **Real** | Live Vision Lab |
| Illumination-invariant change heat-map | **Real** | Live Vision Lab |
| Optional neural object detector (TensorFlow.js COCO-SSD, photo mode) | **Real** (downloads weights from Google's model CDN on first use) | Live Vision Lab |
| Discrepancy classification, confidence fusion, risk scoring (R = S × C × P), temporal persistence, 6-pillar explanation | **Real logic** | Engines in `src/services` |
| Accuracy (precision / recall / F1) and latency | **Measured** against hidden ground truth on seeded synthetic racks | Live Vision Lab → Validation |
| Operator verification, scan history, evidence — persisted in the browser | **Real** (localStorage) | Discrepancies, Evidence Workspace |
| Evidence report (print → PDF), CSV, JSON export | **Real** | Discrepancies page, Evidence Workspace |
| 3D Digital Twin (WebGL): racks generated from the live ledger, bins coloured by discrepancy status / risk heat, click-to-inspect | **Real rendering of real ledger data** | Digital Twin 3D |
| UAV rack-face sweep in 3D: path planned from W = 2D·tan(HFOV/2), L = 2D·tan(VFOV/2); camera cone + footprint; anomalies reported in flight | **Real geometry, simulated flight** | Digital Twin 3D |
| Temporal persistence: re-scanning the same rack escalates repeat findings to PERSISTENT and raises their risk | **Real** | Live Vision → Discrepancies |
| UAV flight, telemetry, mission planner, demo warehouse WH-01 | **Simulated** (clearly labelled) | Mission Planner, Overview, Simulation Lab |
| Field validation in a physical warehouse | **Not yet done** — on the 75-day plan | — |

Nothing in the Live Vision path uses mock data: every count, confidence, OCR read and latency is computed when you press **Run**.

---

## Measured results (synthetic benchmark, reproducible seeds)

3 × 6 racks, 5 hidden faults each (missing item, quantity shortfall/surplus, wrong location, unexpected item, label mismatch). "Stress" adds sensor noise, exposure shifts, camera shake, glare, hanging cables, partial occluders and blur.

| Stress | Passes | OCR | Racks | Bins scored | Precision | Recall | F1 | Type accuracy | Latency / rack |
|---|---|---|---|---|---|---|---|---|---|
| 0% | 1 | – | 24 | 432 | 100% | 100% | 100% | 100% | ~0.2 s |
| 50% | 1 | – | 24 | 432 | 77.6% | 98.3% | 86.8% | 95.8% | ~0.2 s |
| 50% | **3** | – | 24 | 432 | **93.7%** | **99.2%** | **96.4%** | 100% | ~0.6 s |
| 100% | 1 | – | 24 | 432 | 63.9% | 97.5% | 77.2% | 94.9% | ~0.2 s |
| 100% | 3 | – | 24 | 432 | 69.8% | 98.3% | 81.7% | 98.3% | ~0.6 s |
| 25% | 3 | ✓ | 8 | 144 | 100% | 87.5% | 93.3% | 100% | ~1.1 s |

**Takeaways:** the pipeline rarely misses a real fault (recall ≥ 97.5% without OCR). False alarms rise under heavy occlusion. Multi-frame confirmation cuts them sharply (precision 77.6% → 93.7% at 50% stress). Low-confidence findings are routed to a human automatically. Measured on a laptop CPU in Chromium. Re-run it yourself in **Live Vision Lab → Run Benchmark**.

> Synthetic benchmark ≠ field validation. These numbers show the reasoning pipeline works and how it degrades. They are not warehouse accuracy claims.

---

## Run locally

Requirements: **Node.js 20.19+** (22 recommended).

```bash
npm install
npm run dev        # http://localhost:3000
```

`npm run dev` / `npm run build` automatically copy the OCR engine (`tesseract.js` worker, WASM core, English model) from `node_modules` into `public/tesseract/` so label reading works offline.

Other scripts:

```bash
npm run build      # production build → dist/
npm run preview    # serve the production build at http://localhost:4173
npm run lint       # TypeScript type-check
```

---

## Put it on GitHub

```bash
git init
git add .
git commit -m "AEROVUE prototype"
git branch -M main
git remote add origin https://github.com/<your-username>/aerovue.git
git push -u origin main
```

`node_modules/`, `dist/` and the generated `public/tesseract/` are git-ignored, so the repository stays small.

## Deploy on Netlify

**Option A — from GitHub (recommended, auto-deploys on every push)**
1. Netlify → **Add new site → Import an existing project → GitHub** → choose the repo.
2. Netlify reads `netlify.toml` automatically: build command `npm run build`, publish directory `dist`, Node 22.
3. Click **Deploy**. Done. The site is served over HTTPS, so the webcam capture works.

**Option B — drag & drop**
1. `npm install && npm run build`
2. Drag the `dist/` folder onto <https://app.netlify.com/drop>.

---

## 3D Digital Twin

Open **Digital Twin 3D** in the sidebar.

- The warehouse is generated from whatever is in the mission ledger: the demo WH-01 facility, or the rack you just scanned in the Live Vision Lab. Every rack, shelf and bin is placed from its zone, rack, shelf and bin number.
- Bins glow by status (normal / warning / high risk / critical, with critical bins pulsing). Missing stock shows as a red "ghost" of the expected boxes. **Risk heat** shades every bin by its risk score.
- **Launch UAV mission** flies a serpentine rack-face sweep. The camera cone and footprint are sized live from the deck's coverage model: change **stand-off D** or **HFOV** and the cone, the number of passes, the path length and the mission time re-plan instantly.
- As the footprint covers a flagged bin it appears under **In-flight detections**. Click one to jump to its evidence.
- **Follow UAV** gives a chase camera. Orbit, zoom and click any bin to see expected vs observed, the Live Vision evidence crop, and a link to the discrepancy.

## 2-minute judge demo

0. **Digital Twin 3D** → *Launch UAV mission* (set replay speed to 6–8×) and let it report anomalies in flight.
1. **Overview** → click the green *Live Vision Lab* banner.
2. **Run AEROVUE Pipeline.** Watch SENSE → DECIDE. Flagged bins light up by type. Accuracy vs hidden ground truth appears on the right.
3. Click a flagged bin → reference vs current crops, counts, OCR read, confidence.
4. **Commit to Mission Ledger** → **Open Discrepancy Queue**. Real findings are now risk-ranked alongside the rest.
5. **Scan Analysis** → Evidence Workspace: confidence stack, explanation, **Confirm / Dismiss / Re-scan** (persists across reloads).
6. **Evidence Report (PDF)** on the Discrepancies page → printable audit dossier.
7. Commit a second scan of the same rack → the Discrepancies page shows the findings as **PERSISTENT** with higher risk. Then **View in 3D twin** to fly the mission over the rack you just scanned.
8. Back in the lab: raise **Field stress**, generate a new scene, switch between **1 pass / 3 passes** to show multi-frame confirmation. Then **Run Benchmark** and show the numbers on the **Validation** page.
9. **Photo / Camera** mode → *Load sample photo pair* (or photograph a real shelf twice) to show it isn't tied to the synthetic renderer.

Sample files for photo mode are served at `/samples/` (`rack-reference.jpg`, `rack-current.jpg`, `rack-sample-ledger.json`), plus `/samples/sample-inventory.csv` for **Ingest**.

---

## Project structure

```
src/
  vision/
    syntheticRack.ts      seeded rack renderer + fault injection (ground truth)
    cvPipeline.ts         segmentation, counting, appearance signatures, OCR, evidence crops
    visionScan.ts         multi-frame voting, engine bridge, scoring, benchmark
  services/
    discrepancyEngine.ts  classification · temporal · confidence · risk · explanation
    confidenceEngine.ts   C = w1·vision + w2·spatial + w3·temporal
    riskEngine.ts         R = Severity × Confidence × Persistence
    temporalReasoning.ts  persistence across scans
    explainabilityEngine.ts  6-pillar dossier
    apiService.ts         app state, browser persistence, scan commit
    reportExport.ts       HTML/PDF, CSV, JSON export
  components/
    vision/               Live Vision Lab, Evidence Workspace, camera capture
    twin/                 3D Digital Twin (three.js / React Three Fiber) + layout & flight planning
    …                     overview, planner, discrepancies, history, validation, system
scripts/copy-ocr-assets.mjs   self-hosts the OCR engine
netlify.toml                  build + SPA redirects + caching headers
```

## Known limitations (honest engineering)

- Photo mode needs the reference and current photos taken from roughly the same position. Counting in real photos is approximate: it uses segmentation, an edge-density ratio, or the optional neural detector, and vision confidence is capped so a human verifies.
- The COCO-SSD detector knows everyday object classes, not warehouse SKUs. A fine-tuned detector (YOLO-class) is the 75-day target.
- There is no physical UAV integration yet. Flight, telemetry and the WH-01 warehouse are simulated and labelled as such.
- The 3D twin needs WebGL (any modern desktop or phone browser). If WebGL is disabled, that page shows a notice and the rest of the app still works.
- All state lives in the browser (localStorage). Use **Reset demo** on the Discrepancies page to start over.

## Tech

React 19 · TypeScript · Vite · Tailwind CSS 4 · three.js + React Three Fiber (3D twin) · Tesseract.js (WASM OCR) · TensorFlow.js (optional) · lucide-react. No backend: it deploys as a static site.

© 2026 Ahana Amlan Sahoo — AEROVUE, SEVA FIRST Innovation Challenge 2026.
