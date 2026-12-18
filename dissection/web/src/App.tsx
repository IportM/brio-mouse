import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { X, Square, Trash2 } from "lucide-react";
import DissectionImportPanel from "./DissectionImportPanel";
import GuidedHelp from "./GuidedHelp";
import PerformanceDialog from "./PerformanceDialog";
import type { DissectionSeries } from "./dissectionData";
import type { CameraViewStore } from "./ViewerOrbitControls";
import type { EnvironmentReport } from "./environmentTypes";
import { useDialogFocus } from "./useDialogFocus";
const DissectionViewer = lazy(() => import("./DissectionViewer"));

export default function App() {
  const [series, setSeries] = useState<DissectionSeries[]>([]);
  const [selected, setSelected] = useState("");
  const [open, setOpen] = useState(false);
  const [performanceOpen, setPerformanceOpen] = useState(false);
  const [environment, setEnvironment] = useState<EnvironmentReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [collapsed, setCollapsed] = useState(false);
  const [reset, setReset] = useState(0);
  const [color, setColor] = useState("#929e9e");
  const [initialStage, setInitialStage] = useState<string>();
  const epochs = useRef<Record<string, string>>({});
  const views = useRef<CameraViewStore>({});
  const active = series.find((item) => item.id === selected) ?? series[0];
  const closeDialogs = useCallback(() => { setOpen(false); setPerformanceOpen(false); }, []);
  useDialogFocus(open ? "dissection-import-title" : performanceOpen ? "performance-title" : null, closeDialogs);
  const refresh = useCallback(async () => {
    const responses = await Promise.all([fetch("/api/dissection/stages", { cache: "no-store" }), fetch("/api/dissection/specimens", { cache: "no-store" })]);
    if (responses.some((response) => !response.ok)) throw new Error("Could not load dissection specimens.");
    const [personal, references] = await Promise.all(responses.map((response) => response.json()));
    setSeries([...(personal.series ? [{ ...personal.series, name: "My dissection" }] : []), ...(references.specimens ?? [])]);
  }, []);
  useEffect(() => { void refresh().catch((failure) => setError(String(failure))); }, [refresh]);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const read = () => { void fetch("/api/environment", { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error("Could not check the mesh environment.");
      const report = await response.json(); if (!controller.signal.aborted) setEnvironment(report);
    }).catch((failure) => { if (!controller.signal.aborted) setError(String(failure)); }); };
    read(); const timer = setInterval(read, 1000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [open]);
  useEffect(() => {
    const controller = new AbortController();
    const read = () => { void fetch("/api/tasks/status", { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error("Could not read calculation status.");
      const state = await response.json(); if (!controller.signal.aborted) setBusy(state.running || state.dissection || state.stopping);
    }).catch((failure) => { if (!controller.signal.aborted) setError(String(failure)); }); };
    read(); const timer = setInterval(read, 1000);
    return () => { controller.abort(); clearInterval(timer); };
  }, []);
  const action = async (url: string, method: string, body?: unknown) => {
    setError("");
    const response = await fetch(url, { method, ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || "Request failed.");
    return result;
  };
  const stop = () => { void action("/api/tasks/cancel", "DELETE").then(() => setBusy(false)).catch((failure) => setError(String(failure))); };
  return <div className="app-shell dissection-application">
    <header className="topbar">
      <div className="topbar-heading">
      <GuidedHelp />
      <div className="title-block"><p className="eyebrow">Photogrammetry</p><h1 title="Brain Research, Imaging and Observation">BRIO Dissection</h1></div>
      </div>
      <div className="topbar-actions">
        <button type="button" className="registration-button" data-tour="import-data" onClick={() => { setPerformanceOpen(false); setOpen(true); }}>Import data</button>
        <details className="dissection-session-menu"><summary>Session</summary><div>
          <button type="button" onClick={() => { setOpen(false); setPerformanceOpen(true); }}>Performance check</button>
          <button type="button" onClick={() => { views.current = {}; setReset((value) => value + 1); setCollapsed(false); setColor("#929e9e"); }}>Reset display</button>
          <button type="button" disabled={!busy} onClick={stop}><Square size={14} />Stop calculations</button>
          <button type="button" disabled={busy} onClick={() => {
            if (!confirm("Delete ALL personal dissection epochs and source files? Built-in specimens will be kept. This cannot be undone.")) return;
            void action("/api/session", "DELETE").then(async () => { epochs.current = {}; views.current = {}; setSelected(""); await refresh(); }).catch((failure) => setError(String(failure)));
          }}><Trash2 size={14} />Delete all personal data</button>
        </div></details>
      </div>
    </header>
    {performanceOpen && <PerformanceDialog onClose={() => setPerformanceOpen(false)} />}
    {error && <div role="alert" className="dissection-app-error">{error}<button type="button" className="tool-icon-button" aria-label="Dismiss error" onClick={() => setError("")}><X size={14} /></button></div>}
    {open && <div className="registration-overlay" onClick={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="dissection-import-title" className="registration-dialog data-import-dialog">
        <header className="registration-dialog-header"><h2 id="dissection-import-title">Import data</h2><button type="button" className="dialog-close" aria-label="Close import" onClick={() => setOpen(false)}><X size={18} /></button></header>
        {environment?.status !== "ready" && <div className="registration-dialog-body" role="status">
          <p>{!environment || environment.status === "checking" ? "Checking mesh dependencies..." : "Mesh dependencies unavailable. Run setup in web, then check again."}</p>
          {environment?.status === "blocked" && <>
            <p>{environment.selected?.checks.filter((check) => check.status !== "available").map((check) => check.package).join(", ") || environment.error}</p>
            <button type="button" onClick={() => { void action("/api/environment/check", "POST").then(setEnvironment).catch((failure) => setError(String(failure))); }}>Check again</button>
          </>}
        </div>}
        <DissectionImportPanel disabled={environment?.status !== "ready"} onClose={() => setOpen(false)} onStop={stop} onOpen={async (stage, specimen) => {
          await refresh(); setInitialStage(stage); setSelected(specimen ?? "imported-dissection"); setOpen(false);
        }} />
      </section>
    </div>}
    {active ? <Suspense fallback={<p role="status">Loading surface viewer...</p>}>
      <DissectionViewer key={`${active.id}:${active.revision}`} series={active} initialStage={epochs.current[active.id] ?? (active.reference ? undefined : initialStage)}
        cameraViews={views} resetRevision={reset} onEpochChange={(stage) => { epochs.current[active.id] = stage; }}
        specimenControls={<label className="dissection-specimen-choice">Specimen<select aria-label="Dissection specimen" value={active.id} disabled={busy}
          onChange={(event) => setSelected(event.currentTarget.value)}>{series.map((item) => <option key={item.id} value={item.id}>{item.name ?? item.id}</option>)}</select></label>}
        busy={busy} closureColor={color} onClosureColor={setColor} onCenter={() => setReset((value) => value + 1)} collapsed={collapsed} onCollapse={() => setCollapsed((value) => !value)}
        onPrepareClosure={async () => {
          const stages = active.stages.map((stage) => active.reference ? { stage: stage.stage } : { stage: stage.stage, imported: stage.model_url.startsWith("/api/dissection/imported/") });
          await action("/api/dissection/import/closure", "POST", { epochs: stages, ...(active.reference ? { specimen: active.id } : {}) }); setOpen(true); setBusy(true);
        }} />
    </Suspense> : <main className="dissection-empty"><h2>No dissection loaded</h2><button type="button" className="registration-button" onClick={() => setOpen(true)}>Import data</button></main>}
  </div>;
}
