<p align="center">
  <a href="https://aerovue.netlify.app/"><img src="docs/banner.svg" alt="AeroVue: AI-powered aerial discrepancy intelligence. A drone scans warehouse racks and flags a low count, a missing item and a wrong item." width="100%"></a>
</p>

<p align="center">
  <b><a href="https://aerovue.netlify.app/">Live demo</a></b> &nbsp;·&nbsp;
  <a href="#see-it-work">See it work</a> &nbsp;·&nbsp;
  <a href="#measured-results">Results</a> &nbsp;·&nbsp;
  <a href="#run-it-locally">Run it locally</a> &nbsp;·&nbsp;
  <a href="https://ahana-sahoo-portfolio.vercel.app">My portfolio</a>
</p>

**AeroVue finds the gap between what a warehouse thinks it has and what is actually on the shelf.** It takes rack photos from a drone, phone or webcam, and reports what is wrong, where, for how long, how sure it is and how urgent it is. Every finding comes with picture evidence, and a person signs it off.

I built it on my own for the **A.U.D.I.T.** challenge (Autonomous UAV Discrepancy Identification Trials) in the SEVA FIRST Innovation Challenge 2026. The vision and reasoning run for real in your browser. The drone flight is simulated.

## See it work

### Fly the mission in 3D

<p align="center">
  <img src="docs/uav-mission.gif" alt="A simulated drone sweeps the racks of a 3D warehouse. Its camera cone moves from bin to bin while coverage and battery update." width="100%">
</p>

The warehouse is built from the live stock records. Change the drone's distance or camera angle, and the flight path, number of passes and mission time are worked out again.

### Find the faults

<p align="center">
  <img src="docs/live-vision-lab.png" alt="Live Vision Lab: a rack with five flagged bins, the findings list, timings, and accuracy against hidden ground truth." width="100%">
</p>

The Live Vision Lab draws a rack with hidden faults, analyses the pixels, and then scores itself against the answers it wasn't shown.

### Check the evidence

<table>
<tr>
<td width="50%" valign="top"><img src="docs/evidence.png" alt="Evidence for one bin: the reference shows SKU-V101, and the current scan shows SKU-V107 in its place." width="100%"></td>
<td width="50%" valign="top">

**Right shelf label, wrong product.**

This bin should hold four of SKU-V101. The count is still four, so counting alone would miss it. AeroVue notices that the items look like SKU-V107 and flags a wrong location.

Each finding shows:
- the before and after pictures
- expected and observed stock
- the label it read
- how confident it is, and why

You can then confirm it, dismiss it or ask for a re-scan.

</td>
</tr>
</table>

### Deal with the worst first

<p align="center">
  <img src="docs/discrepancies.png" alt="Discrepancy table ranked by risk, with expected and observed counts, confidence and lifecycle status." width="100%">
</p>

Findings are ranked by risk. If the same fault turns up in a second scan, it is marked persistent and moves up the list. Reports export to PDF, CSV and JSON.

## How it works

```mermaid
flowchart LR
    A["<b>Sense</b><br/>reference and<br/>current frames"] --> B["<b>Detect</b><br/>segment, count,<br/>read labels"]
    B --> C["<b>Correlate</b><br/>objects to bins,<br/>bins to SKUs"]
    C --> D["<b>Assess</b><br/>confidence across<br/>three passes"]
    D --> E["<b>Decide</b><br/>risk, evidence,<br/>human sign-off"]
```

| Score | Formula |
|---|---|
| **Confidence** | `w1 · vision + w2 · spatial + w3 · temporal` |
| **Risk** | `severity × confidence × persistence` |
| **Camera footprint** | `width = 2D · tan(HFOV / 2)`, `length = 2D · tan(VFOV / 2)` |

## What is real and what is simulated

| Real, computed in your browser | Simulated or not done yet |
|---|---|
| Segmentation, object counting and SKU matching | Drone flight, telemetry and mission planner |
| Shelf-label reading (Tesseract, works offline) | The demo warehouse, WH-01 |
| Three-pass confirmation and change heat-map | The sample detections on the Scan Analysis page |
| Confidence, risk and persistence scoring | Testing in a physical warehouse |
| Accuracy and timing measurements | |

<details>
<summary><b>Full capability list</b></summary>
<br>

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

</details>

## Measured results

Each test rack has 18 bins and 5 hidden faults. "Stress" adds noise, glare, hanging cables, blur, camera shake and blocked views.

| Stress | Passes | Racks | Precision | Recall | F1 |
|---|---|---|---|---|---|
| 0% | 1 | 24 | 100% | 100% | 100% |
| 50% | 1 | 24 | 77.6% | 98.3% | 86.8% |
| 50% | **3** | 24 | **93.7%** | **99.2%** | **96.4%** |
| 100% | 1 | 24 | 63.9% | 97.5% | 77.2% |
| 100% | 3 | 24 | 69.8% | 98.3% | 81.7% |
| 25%, with label reading | 3 | 8 | 100% | 87.5% | 93.3% |

- **It rarely misses a real fault.** Recall stays at 97.5% or higher without label reading.
- **Looking three times cuts false alarms.** At 50% stress, precision rises from 77.6% to 93.7%.
- **Heavy clutter is still hard.** At 100% stress, about three in ten flags are false alarms, so unsure findings go to a person.

These are synthetic racks, not warehouse accuracy claims. The scenes are seeded, so you can repeat the test: **Live Vision Lab → Run Benchmark**.

## Try it in two minutes

1. Open the **[live demo](https://aerovue.netlify.app/)** and go to **Digital Twin 3D**. Set the replay speed to 6× or more and press **Launch UAV Mission**.
2. Go to **Live Vision Lab** and press **Run AeroVue Pipeline**. Click any flagged bin to see its evidence.
3. Press **Commit to Mission Ledger** and open **Discrepancies** to see your findings ranked by risk.
4. Raise the **field stress**, make a new scene, and compare 1 pass with 3 passes.
5. Switch to **Photo / Camera** and load the sample pair, or photograph your own shelf twice.

## Run it locally

You need Node.js 20.19 or newer.

```bash
git clone https://github.com/ahanaamlan-star/aerovue-new.git
cd aerovue-new
npm install
npm run dev        # http://localhost:3000
```

| Command | What it does |
|---|---|
| `npm run build` | Production build in `dist/` |
| `npm run preview` | Serves that build at http://localhost:4173 |
| `npm run lint` | TypeScript type check |

The label reader is copied out of `node_modules` automatically, so it works offline. To deploy, import the repo in Netlify: `netlify.toml` already has the settings.

<details>
<summary><b>Project structure</b></summary>
<br>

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

</details>

<details>
<summary><b>More about the 3D digital twin</b></summary>
<br>

- The warehouse is generated from whatever is in the mission ledger: the demo WH-01 facility, or the rack you just scanned in the Live Vision Lab. Every rack, shelf and bin is placed from its zone, rack, shelf and bin number.
- Bins glow by status (normal / warning / high risk / critical, with critical bins pulsing). Missing stock shows as a red "ghost" of the expected boxes. **Risk heat** shades every bin by its risk score.
- **Launch UAV mission** flies a serpentine rack-face sweep. The camera cone and footprint are sized live from the deck's coverage model: change **stand-off D** or **HFOV** and the cone, the number of passes, the path length and the mission time re-plan instantly.
- As the footprint covers a flagged bin it appears under **In-flight detections**. Click one to jump to its evidence.
- **Follow UAV** gives a chase camera. Orbit, zoom and click any bin to see expected vs observed, the Live Vision evidence crop, and a link to the discrepancy.

</details>

## Known limits

- **Photos need a steady viewpoint.** The reference and current shots should be taken from roughly the same spot, and counts from real photos are approximate.
- **The optional neural detector knows everyday objects, not warehouse SKUs.** A detector trained on real stock is the next big step.
- **No physical drone is connected yet.**
- **Your data stays in your browser.** Use **Reset Demo** on the Discrepancies page to start again.

## Built with

React 19, TypeScript, Vite, Tailwind CSS 4, three.js with React Three Fiber, Tesseract.js and TensorFlow.js. There is no backend.

---

<p align="center">
  Made by <b>Ahana Amlan Sahoo</b><br>
  <a href="https://ahana-sahoo-portfolio.vercel.app">Portfolio</a> &nbsp;·&nbsp;
  <a href="https://www.linkedin.com/in/ahana-amlan-sahoo-09b675340/">LinkedIn</a> &nbsp;·&nbsp;
  <a href="mailto:ahana.amlan@gmail.com">ahana.amlan@gmail.com</a>
</p>
<p align="center">© 2026 Ahana Amlan Sahoo</p>
