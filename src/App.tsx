/**
 * AEROVUE: AI-Powered Aerial Discrepancy Intelligence
 * Challenge: A.U.D.I.T. (Autonomous UAV Discrepancy Identification Trials)
 * Tagline: "See Beyond. Detect Smarter."
 *
 * Visual Design: Aerospace Mission Control & Industrial AI Command Workstation
 */

import React, { useState, useEffect, Suspense, lazy } from 'react';
import { Header } from './components/layout/Header';
import { Sidebar, NavigationPage } from './components/layout/Sidebar';
import { OverviewPage } from './components/dashboard/OverviewPage';
import { UavMissionPlannerPage } from './components/planner/UavMissionPlannerPage';
import { ScanAnalysisPage } from './components/analysis/ScanAnalysisPage';
import { DiscrepancyTable } from './components/discrepancies/DiscrepancyTable';
import { SimulationLabPage } from './components/simulation/SimulationLabPage';
import { InventoryPage } from './components/inventory/InventoryPage';
import { HistoricalScansView } from './components/history/HistoricalScansView';
import { ValidationPage } from './components/validation/ValidationPage';
import { SystemPage } from './components/system/SystemPage';
import { SimulationLabModal } from './components/simulation/SimulationLabModal';
import { DataIngestionModal } from './components/ingestion/DataIngestionModal';
import { JudgeWalkthroughModal } from './components/common/JudgeWalkthroughModal';
import { LiveVisionLab } from './components/vision/LiveVisionLab';
import { LiveEvidenceWorkspace } from './components/vision/LiveEvidenceWorkspace';
const DigitalTwin3D = lazy(() => import('./components/twin/DigitalTwin3D'));
import { exportDiscrepanciesJson, openHtmlReport } from './services/reportExport';
import { FileText, FileJson, RotateCcw } from 'lucide-react';
import {
  apiService,
  RiskSummary,
} from './services/apiService';
import {
  DiscrepancyRecord,
  WarehouseBin,
  ScanSession,
  ConfidenceWeightConfig,
  SimulationParams,
  InventoryItem,
  UAVTelemetry,
  MissionFlightPlan,
} from './types';
import { PlannedMissionSpec } from './services/hardwareAbstraction';
import { DEFAULT_CONFIDENCE_WEIGHTS, INITIAL_UAV_TELEMETRY } from './data/mockWarehouseData';

export default function App() {
  const [activePage, setActivePage] = useState<NavigationPage>('overview');
  const [discrepancies, setDiscrepancies] = useState<DiscrepancyRecord[]>([]);
  const [bins, setBins] = useState<WarehouseBin[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [summary, setSummary] = useState<RiskSummary>({
    totalItemsScanned: 118,
    totalDiscrepancies: 5,
    criticalCount: 1,
    highCount: 2,
    mediumCount: 2,
    lowCount: 0,
    averageConfidence: 90.4,
    scanCoveragePct: 100,
    lastScanTimestamp: '2026-10-05 07:14:00',
  });
  const [history, setHistory] = useState<ScanSession[]>([]);
  const [selectedDiscrepancy, setSelectedDiscrepancy] = useState<DiscrepancyRecord | null>(null);
  const [telemetry, setTelemetry] = useState<UAVTelemetry>(INITIAL_UAV_TELEMETRY);

  const [isScanning, setIsScanning] = useState(false);
  const [isSimModalOpen, setIsSimModalOpen] = useState(false);
  const [isIngestModalOpen, setIsIngestModalOpen] = useState(false);
  const [isJudgeTourOpen, setIsJudgeTourOpen] = useState(false);
  const [showDemoWorkspace, setShowDemoWorkspace] = useState(false);
  const [confidenceWeights, setConfidenceWeights] = useState<ConfidenceWeightConfig>(
    DEFAULT_CONFIDENCE_WEIGHTS
  );

  // Initial Data Ingestion & State Bootstrapping
  useEffect(() => {
    const loadInitial = async () => {
      const disc = await apiService.getDiscrepancies();
      const b = await apiService.getWarehouseBins();
      const inv = await apiService.getInventory();
      const s = await apiService.getRiskSummary();
      const h = await apiService.getHistory();

      setDiscrepancies(disc);
      setBins(b);
      setInventory(inv);
      setSummary(s);
      setHistory(h);

      if (disc.length > 0) {
        setSelectedDiscrepancy(disc[0]);
      }
    };
    loadInitial();
  }, []);

  // Trigger UAV Scan
  const handleTriggerScan = async (customImage?: string) => {
    setIsScanning(true);
    try {
      await new Promise((resolve) => setTimeout(resolve, 750));

      const res = await apiService.triggerScan({
        imageSrc: customImage,
        triggerType: 'MANUAL_MISSION',
      });

      setDiscrepancies(res.discrepancies);
      setBins(res.bins);
      const newSummary = await apiService.getRiskSummary();
      setSummary(newSummary);
      const newHistory = await apiService.getHistory();
      setHistory(newHistory);

      if (res.discrepancies.length > 0) {
        setSelectedDiscrepancy(res.discrepancies[0]);
      }
    } finally {
      setIsScanning(false);
    }
  };

  // Run Simulation Lab Synthesis
  const handleRunSimulation = async (params: SimulationParams, navigateToDiscrepancies = false) => {
    setIsScanning(true);
    try {
      const res = await apiService.runSimulation(params);
      setDiscrepancies(res.discrepancies);
      setBins(res.bins);
      const newSummary = await apiService.getRiskSummary();
      setSummary(newSummary);
      const newHistory = await apiService.getHistory();
      setHistory(newHistory);
      const newInv = await apiService.getInventory();
      setInventory(newInv);

      if (res.discrepancies.length > 0) {
        setSelectedDiscrepancy(res.discrepancies[0]);
      }
      if (navigateToDiscrepancies) {
        setActivePage('discrepancies');
      }
      return res;
    } finally {
      setIsScanning(false);
    }
  };

  // Execute Autonomous Scan with Planned Mission
  const handleExecutePlanScan = async (
    plan: MissionFlightPlan,
    spec: PlannedMissionSpec
  ): Promise<{ success: boolean; session?: ScanSession; error?: string }> => {
    setIsScanning(true);
    try {
      if (!plan || !plan.waypoints || plan.waypoints.length === 0) {
        throw new Error('Flight plan has no valid waypoints.');
      }

      await new Promise((resolve) => setTimeout(resolve, 800));

      const planIdentifier = plan.planId || plan.missionId || `MSN-${Date.now().toString(36).toUpperCase()}`;
      const res = await apiService.triggerScan({
        planId: planIdentifier,
        flightDurationSeconds: plan.metrics.estimatedFlightDurationSeconds,
        coveragePercentage: plan.metrics.coveragePercentage,
        uavId: `AeroVue-Raven-04 (${planIdentifier})`,
        triggerType: 'SIMULATION_CYCLE',
      });

      setDiscrepancies(res.discrepancies);
      setBins(res.bins);
      const newSummary = await apiService.getRiskSummary();
      setSummary(newSummary);
      const newHistory = await apiService.getHistory();
      setHistory(newHistory);
      const newInv = await apiService.getInventory();
      setInventory(newInv);

      if (res.discrepancies.length > 0) {
        setSelectedDiscrepancy(res.discrepancies[0]);
      }

      return { success: true, session: res.session };
    } catch (err: any) {
      console.error('Autonomous scan execution failed:', err);
      return { success: false, error: err?.message || 'Execution failed' };
    } finally {
      setIsScanning(false);
    }
  };

  // Commit a real Live Vision scan to the mission ledger
  const handleCommitVisionScan = async (
    visionBins: WarehouseBin[],
    visionInventory: InventoryItem[],
    meta: { label: string; frames: number }
  ) => {
    setIsScanning(true);
    try {
      const res = await apiService.commitVisionScan({
        bins: visionBins,
        inventory: visionInventory,
        label: meta.label,
        framesCaptured: meta.frames,
      });
      setDiscrepancies(res.discrepancies);
      setBins(res.bins);
      setInventory(visionInventory);
      setSummary(await apiService.getRiskSummary());
      setHistory(await apiService.getHistory());
      if (res.discrepancies.length > 0) setSelectedDiscrepancy(res.discrepancies[0]);
    } finally {
      setIsScanning(false);
    }
  };

  // Reset browser-stored mission back to bundled demo data
  const handleResetDemo = async () => {
    apiService.resetToDemo();
    const disc = await apiService.getDiscrepancies();
    setDiscrepancies(disc);
    setBins(await apiService.getWarehouseBins());
    setInventory(await apiService.getInventory());
    setSummary(await apiService.getRiskSummary());
    setHistory(await apiService.getHistory());
    setSelectedDiscrepancy(disc[0] ?? null);
    setActivePage('overview');
  };

  // Select discrepancy and route to Scan Analysis workstation
  const handleSelectDiscrepancy = (disc: DiscrepancyRecord) => {
    setSelectedDiscrepancy(disc);
    setShowDemoWorkspace(false);
    setActivePage('scan-analysis');
  };

  // Operator Verification Status Update
  const handleUpdateVerification = (
    id: string,
    status: DiscrepancyRecord['verification']['status'],
    notes?: string
  ) => {
    const updated = apiService.updateVerification(id, status, notes);
    if (updated) {
      setDiscrepancies((prev) => prev.map((d) => (d.id === id ? updated : d)));
      if (selectedDiscrepancy?.id === id) {
        setSelectedDiscrepancy(updated);
      }
    }
  };

  // Update Prototype Confidence Weights
  const handleUpdateWeights = (weights: ConfidenceWeightConfig) => {
    setConfidenceWeights(weights);
    apiService.setConfidenceWeights(weights);
    handleTriggerScan();
  };

  // Ingest Custom Inventory Items
  const handleLoadCustomInventory = (items: InventoryItem[]) => {
    apiService.setCustomInventory(items);
    setInventory(items);
    handleTriggerScan();
  };

  return (
    <div className="min-h-screen bg-[#07111F] text-[#F4F7FA] flex flex-col font-sans selection:bg-[#4DA3FF]/20 selection:text-[#4DA3FF]">
      {/* Persistent Aerospace Console Header */}
      <Header
        lastScanTimestamp={summary.lastScanTimestamp}
        isScanning={isScanning}
        onTriggerScan={() => handleTriggerScan()}
        onOpenSimModal={() => setIsSimModalOpen(true)}
        onOpenIngestModal={() => setIsIngestModalOpen(true)}
        onOpenJudgeTour={() => setIsJudgeTourOpen(true)}
        activeUavMode="SIMULATION"
      />

      {/* Mobile navigation strip (sidebar is hidden on small screens) */}
      <nav className="md:hidden flex gap-1 overflow-x-auto px-2 py-2 bg-[#0D1B2A] border-b border-[#24364A] sticky top-14 z-30" aria-label="Pages">
        {(
          [
            ['overview', 'Overview'],
            ['live-vision', 'Live Vision'],
            ['digital-twin', '3D Twin'],
            ['discrepancies', `Discrepancies (${discrepancies.length})`],
            ['scan-analysis', 'Evidence'],
            ['mission-planner', 'Planner'],
            ['simulation-lab', 'Sim Lab'],
            ['inventory', 'Inventory'],
            ['history', 'History'],
            ['validation', 'Validation'],
            ['system', 'System'],
          ] as [NavigationPage, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setActivePage(id)}
            className={`shrink-0 px-3 py-1.5 rounded text-[11px] font-mono font-bold ${
              activePage === id ? 'bg-[#4DA3FF] text-[#07111F]' : 'text-[#8FA4B8] border border-[#24364A]'
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      {/* Main Command Center Layout: Left Sidebar + Viewport Content */}
      <div className="flex-1 flex flex-row overflow-hidden">
        {/* Left Sidebar Navigation */}
        <Sidebar
          activePage={activePage}
          onSelectPage={(page) => setActivePage(page)}
          discrepanciesCount={discrepancies.length}
          criticalCount={summary.criticalCount}
          onOpenJudgeTour={() => setIsJudgeTourOpen(true)}
        />

        {/* Primary Content Viewport */}
        <main className="flex-1 overflow-y-auto px-4 lg:px-6 py-5 bg-[#07111F]">
          <div className="max-w-[1520px] mx-auto">
            {activePage === 'overview' && (
              <OverviewPage
                summary={summary}
                bins={bins}
                discrepancies={discrepancies}
                onSelectDiscrepancy={handleSelectDiscrepancy}
                onNavigatePage={(page) => setActivePage(page)}
                telemetry={telemetry}
                onOpenJudgeTour={() => setIsJudgeTourOpen(true)}
                activeSession={history[0]}
                isScanning={isScanning}
              />
            )}

            {activePage === 'live-vision' && (
              <LiveVisionLab
                onCommit={handleCommitVisionScan}
                onOpenDiscrepancies={() => setActivePage('discrepancies')}
                onOpenTwin={() => setActivePage('digital-twin')}
              />
            )}

            {activePage === 'digital-twin' && (
              <Suspense
                fallback={
                  <div className="h-[60vh] flex items-center justify-center text-xs font-mono text-[#8FA4B8]">
                    Loading 3D digital twin…
                  </div>
                }
              >
                <DigitalTwin3D bins={bins} discrepancies={discrepancies} onOpenDiscrepancy={handleSelectDiscrepancy} />
              </Suspense>
            )}

            {activePage === 'mission-planner' && (
              <UavMissionPlannerPage
                onNavigateToSimulation={() => setActivePage('simulation-lab')}
                onNavigateToAnalysis={() => setActivePage('scan-analysis')}
                onNavigateToDiscrepancies={() => setActivePage('discrepancies')}
                onNavigateToInventory={() => setActivePage('inventory')}
                onNavigateToOverview={() => setActivePage('overview')}
                onExecutePlanScan={handleExecutePlanScan}
                telemetry={telemetry}
                isScanning={isScanning}
              />
            )}

            {activePage === 'scan-analysis' && selectedDiscrepancy?.evidence.source === 'LIVE_VISION' && !showDemoWorkspace && (
              <LiveEvidenceWorkspace
                discrepancy={selectedDiscrepancy}
                all={discrepancies}
                onSelect={(d) => setSelectedDiscrepancy(d)}
                onUpdateVerification={handleUpdateVerification}
                onOpenDemoWorkspace={() => setShowDemoWorkspace(true)}
              />
            )}

            {activePage === 'scan-analysis' && (selectedDiscrepancy?.evidence.source !== 'LIVE_VISION' || showDemoWorkspace) && (
              <ScanAnalysisPage
                discrepancy={selectedDiscrepancy}
                allDiscrepancies={discrepancies}
                onSelectDiscrepancy={(d) => setSelectedDiscrepancy(d)}
                onUpdateVerification={handleUpdateVerification}
                onOpenReFlight={() => setActivePage('mission-planner')}
              />
            )}

            {activePage === 'discrepancies' && (
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#24364A] pb-3">
                  <div>
                    <h1 className="text-xl font-bold tracking-tight text-[#F4F7FA] font-display">
                      DISCREPANCY INTELLIGENCE TABLE
                    </h1>
                    <p className="text-xs text-[#8FA4B8] font-mono">
                      Categorized variance records between expected ledger and aerial perception
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      onClick={() => openHtmlReport(discrepancies, { scanId: history[0]?.id })}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#4DA3FF] text-[#07111F] text-[11px] font-bold hover:bg-[#6cb4ff]"
                    >
                      <FileText className="h-3.5 w-3.5" /> EVIDENCE REPORT (PDF)
                    </button>
                    <button
                      onClick={() => exportDiscrepanciesJson(discrepancies, { scan: history[0] })}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#24364A] text-[11px] font-bold text-[#F4F7FA] hover:border-[#4DA3FF]"
                    >
                      <FileJson className="h-3.5 w-3.5 text-[#4DA3FF]" /> JSON
                    </button>
                    <button
                      onClick={handleResetDemo}
                      title="Clear browser-saved scans and restore the bundled demo dataset"
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#24364A] text-[11px] text-[#8FA4B8] hover:text-white"
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> RESET DEMO
                    </button>
                  </div>
                </div>

                <DiscrepancyTable
                  discrepancies={discrepancies}
                  onSelectDiscrepancy={(d) => setSelectedDiscrepancy(d)}
                  selectedDiscrepancyId={selectedDiscrepancy?.id}
                  onUpdateVerification={handleUpdateVerification}
                  onOpenReFlight={() => setActivePage('mission-planner')}
                />
              </div>
            )}

            {activePage === 'simulation-lab' && (
              <SimulationLabPage
                onRunSimulation={handleRunSimulation}
                isLoading={isScanning}
                telemetry={telemetry}
                onSelectDiscrepancy={handleSelectDiscrepancy}
                onNavigateToAnalysis={() => setActivePage('scan-analysis')}
                onNavigateToPlanner={() => setActivePage('mission-planner')}
              />
            )}

            {activePage === 'inventory' && (
              <InventoryPage
                inventory={inventory}
                bins={bins}
                discrepancies={discrepancies}
                onSelectDiscrepancy={handleSelectDiscrepancy}
                onNavigateToAnalysis={() => setActivePage('scan-analysis')}
              />
            )}

            {activePage === 'history' && (
              <HistoricalScansView
                history={history}
                discrepancies={discrepancies}
                onSelectDiscrepancy={handleSelectDiscrepancy}
                onRunNewScan={() => handleTriggerScan()}
                isScanning={isScanning}
              />
            )}

            {activePage === 'validation' && <ValidationPage onOpenLiveVision={() => setActivePage('live-vision')} />}

            {activePage === 'system' && <SystemPage />}
          </div>
        </main>
      </div>

      {/* Modals for Parameters and Ingestion */}
      <SimulationLabModal
        isOpen={isSimModalOpen}
        onClose={() => setIsSimModalOpen(false)}
        onRunSimulation={handleRunSimulation}
        isLoading={isScanning}
      />

      <DataIngestionModal
        isOpen={isIngestModalOpen}
        onClose={() => setIsIngestModalOpen(false)}
        confidenceWeights={confidenceWeights}
        onUpdateWeights={handleUpdateWeights}
        onLoadCustomInventory={handleLoadCustomInventory}
        onSelectSampleImage={(src) => handleTriggerScan(src)}
      />

      <JudgeWalkthroughModal
        isOpen={isJudgeTourOpen}
        onClose={() => setIsJudgeTourOpen(false)}
        onNavigatePage={(page) => setActivePage(page)}
      />

      {/* Bottom Mission-Control Technical Strip */}
      <footer className="h-7 bg-[#07111F] border-t border-[#24364A] px-4 flex items-center justify-between text-[10px] font-mono text-[#8FA4B8] select-none">
        <div className="flex items-center gap-3">
          <span className="text-[#F4F7FA] font-bold">AEROVUE COMMAND</span>
          <span>·</span>
          <span>A.U.D.I.T. CHALLENGE (AUTONOMOUS UAV TRIALS)</span>
        </div>
        <div className="flex items-center gap-3 hidden sm:flex">
          <span>STATE: SAVED IN BROWSER</span>
          <span>INFERENCE: ON-DEVICE</span>
          <span className="text-[#39D98A]">PIPELINE: ACTIVE</span>
        </div>
      </footer>
    </div>
  );
}
