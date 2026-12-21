import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import NativeViewer from "./NativeViewer";
import RegionSidebar from "./RegionSidebar";
import RegionTooltip from "./RegionTooltip";
import { ReferenceSettingsContext, useSpaceSetting } from "./useSpaceSetting";
import { referenceAtlasAssets, validateReferenceAtlas, type ReferenceAtlasManifest } from "./referenceAtlas";
import { regionSelectionKey, selectionHemisphere, shouldReleaseRegionSelection, updateRegionSelection, type Hemisphere, type SelectedRegion } from "./regionSelection";
import type { Slice3DMode, SlicePlane, ClipDirection } from "./atlas";
import type { CameraViewStore } from "./ViewerOrbitControls";

export default function DukeViewer({ resetRevision }: { resetRevision: number }) {
  const [manifest, setManifest] = useState<ReferenceAtlasManifest | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    void fetch("/duke/manifest.json", { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      if (!response.ok || !response.headers.get("content-type")?.includes("json")) throw new Error("Duke is not prepared on this installation. Run the prepare:duke command from web, then retry.");
      const value = validateReferenceAtlas(await response.json());
      if (!controller.signal.aborted) setManifest(value);
    }).catch((failure) => { if (!controller.signal.aborted) setError(String(failure.message ?? failure)); });
    return () => controller.abort();
  }, [retry]);
  return <ReferenceSettingsContext.Provider value={`duke:${manifest?.version ?? "loading"}`}>
    {manifest ? <DukeWorkspace key={manifest.version} manifest={manifest} resetRevision={resetRevision} /> :
      <section className="reference-atlas-empty" aria-label="Duke atlas">
        <h2>Duke Mouse Brain Atlas</h2><p role={error ? "alert" : "status"}>{error || "Loading Duke atlas..."}</p>
        {error && <button className="global-reset-button" type="button" onClick={() => setRetry((n) => n + 1)}>Retry</button>}
      </section>}
  </ReferenceSettingsContext.Provider>;
}

function DukeWorkspace({ manifest, resetRevision }: { manifest: ReferenceAtlasManifest; resetRevision: number }) {
  const assets = useMemo(() => referenceAtlasAssets(manifest), [manifest]);
  const structures = manifest.structures;
  const regionById = useMemo(() => new Map(structures.map((entry) => [entry.id, entry])), [structures]);
  const availableIds = useMemo(() => structures.filter((entry) => entry.meshAvailable).map((entry) => entry.id), [structures]);
  const [savedViews] = useSpaceSetting<CameraViewStore>("duke:camera", {});
  const views = useRef<CameraViewStore>(savedViews);
  const [selections, setSelections] = useSpaceSetting<SelectedRegion[]>("duke:selection", []);
  const [hover, setHover] = useState<{ id: number; hemisphere: Hemisphere } | null>(null);
  const [tooltip, setTooltip] = useState<number | null>(null);
  const [bilateral, setBilateral] = useSpaceSetting("duke:bilateral", false);
  const [hemispheresReady, setHemispheresReady] = useState(false);
  const [isolated, setIsolated] = useSpaceSetting<SelectedRegion[] | null>("duke:isolation", null);
  const [search, setSearch] = useSpaceSetting("duke:search", "");
  const [wholeBrain, setWholeBrain] = useSpaceSetting("duke:wholeBrain", true);
  const [opacity, setOpacity] = useSpaceSetting("duke:opacity", .35);
  const [annotations, setAnnotations] = useSpaceSetting("duke:annotations", true);
  const [collapsed, setCollapsed] = useSpaceSetting("duke:collapsed", false);
  const [plane, setPlane] = useSpaceSetting<SlicePlane>("duke:plane", "coronal");
  const [mode, setMode] = useSpaceSetting<Slice3DMode>("duke:mode", "none");
  const [direction, setDirection] = useSpaceSetting<ClipDirection>("duke:direction", "positive");
  const [cameraRevision, setCameraRevision] = useState(0);
  const [indexes, setIndexes] = useSpaceSetting("duke:indexes", () => Object.fromEntries(Object.entries(manifest.viewer.slice_counts).map(([p, count]) => [p, Math.floor(count / 2)])) as Record<SlicePlane, number>);
  const reset = useCallback(() => { setIsolated(null); setWholeBrain(true); setSelections([]); setHover(null); }, []);
  const [lastReset, setLastReset] = useSpaceSetting("duke:lastReset", resetRevision);
  useEffect(() => {
    if (lastReset !== resetRevision) { reset(); setCameraRevision((n) => n + 1); setLastReset(resetRevision); }
  }, [resetRevision, reset, lastReset, setLastReset]);
  const onHover = useCallback((id: number | null, _detailed: boolean, hemisphere: Hemisphere = "both") => {
    setHover((current) => id === null ? null : current?.id === id && current.hemisphere === hemisphere ? current : { id, hemisphere });
  }, []);
  const onSelect = useCallback((id: number | null, _detailed: boolean, additive = false, hemisphere: Hemisphere = "both") => {
    setSelections((current) => updateRegionSelection(current, id === null ? null : { id, detailed: true, hemisphere: bilateral ? "both" : hemisphere }, additive));
  }, [bilateral]);
  useEffect(() => { if (!selections.length && !isolated) setWholeBrain(true); }, [selections, isolated]);
  useEffect(() => {
    const release = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (shouldReleaseRegionSelection(event, Boolean(target?.closest("input,textarea,select,[contenteditable=true]")), Boolean(document.querySelector('[role="dialog"]')))) {
        setSelections([]); setHover(null); setTooltip(null);
      }
    };
    document.addEventListener("keydown", release);
    return () => document.removeEventListener("keydown", release);
  }, []);
  const selectedIds = useMemo(() => new Set(selections.map((entry) => entry.id)), [selections]);
  const selectedSides = useMemo(() => new Map([...selectedIds].map((id) => [id, selectionHemisphere(selections, id)])), [selectedIds, selections]);
  const primaryId = selections.at(-1)?.id ?? null;
  const detail = regionById.get(hover?.id ?? primaryId ?? -1) ?? null;
  const tip = regionById.get(tooltip ?? -1);
  const sidebar = <RegionSidebar available atlasLabel="Duke RCCF" structures={structures} detailRegion={detail} selections={selections}
    selectedId={primaryId} selectedIds={selectedIds} selectedSides={selectedSides} hemisphereControls={hemispheresReady}
    bilateral={bilateral} onBilateral={setBilateral} search={search} onSearch={setSearch} wholeBrainVisible={wholeBrain}
    onWholeBrain={() => setWholeBrain((value) => selections.length || isolated ? !value : true)} onReset={reset}
    onHover={(entry, hemisphere) => onHover(entry?.id ?? null, true, hemisphere)}
    onSelect={(entry, additive, hemisphere) => onSelect(entry.id, true, additive, hemisphere)}
    isolated={Boolean(isolated)} onIsolate={() => setIsolated((current) => current ? null : [...selections])}
    onRemove={(entry) => setSelections((current) => current.filter((value) => regionSelectionKey(value) !== regionSelectionKey(entry)))} regionById={regionById} />;
  return <>
    <NativeViewer referenceAssets={assets} manifest={manifest.viewer} revision={manifest.version} name="Duke Mouse Brain Atlas · MD · 25 µm"
      registrationRevision={manifest.version} rgbRevision={0} tractRevision={0} structures={structures} availableRegionIds={availableIds}
      regionSidebar={sidebar} selections={selections} previewRegionId={hover?.id ?? null} previewHemisphere={bilateral ? "both" : hover?.hemisphere ?? "both"}
      wholeBrainVisible={wholeBrain} isolatedRegions={isolated} persistentRegionIds={[]} bilateralSelection={bilateral} onHemispheresReady={setHemispheresReady}
      onHoverRegion={onHover} onSelectRegion={onSelect} onInspectRegion={setTooltip} cameraViews={views} cameraResetRevision={cameraRevision}
      workspaceResetRevision={resetRevision} onCenterCamera={() => setCameraRevision((n) => n + 1)}
      annotationsVisible={annotations} onAnnotationsVisibleChange={setAnnotations} sidebarCollapsed={collapsed} onSidebarCollapsedChange={setCollapsed}
      envelopeOpacity={opacity} onEnvelopeOpacityChange={setOpacity} slice3DMode={mode} onSlice3DModeChange={setMode}
      clipDirection={direction} onClipDirectionChange={setDirection} plane={plane} onPlaneChange={setPlane} indexes={indexes}
      onIndexChange={(value) => setIndexes((current) => ({ ...current, [plane]: value }))}
      referenceNotice={<details className="reference-atlas-notice"><summary>Atlas source</summary>
        <p>{manifest.citation}. Display resampled to 25 µm; original sources retained at 15 µm. RCCF annotations, not the complete Allen parcellation.</p>
        <a href={manifest.source_url} target="_blank" rel="noreferrer">Dataset and publication</a>{" · "}
        <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank" rel="noreferrer">CC BY-NC-SA 4.0</a>
      </details>} />
    <RegionTooltip name={tip?.name ?? null} acronym={tip?.acronym} />
  </>;
}
