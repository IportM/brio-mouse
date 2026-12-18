export type HelpStep = { title: string; text: string; targets: string[]; missing: string; advanceWhen?: string };
export type HelpGuide = { id: string; title: string; summary: string; steps: HelpStep[] };
export const HELP_GUIDES: HelpGuide[] = [{ id: "dissection", title: "Dissection", summary: "Import epochs, navigate and fill openings", steps: [
  { title: "Open the import", text: "Click Import data to add GLBs, or OBJ files together with their MTL and textures.", targets: ["[data-tour='import-data']"], missing: "Close the current dialog.", advanceWhen: ".data-import-dialog" },
  { title: "Choose your files", text: "Select one or several epochs. For each OBJ, also select its matching MTL and texture files. This guide never chooses files or starts calculations.", targets: ["[data-tour='dissection-files']"], missing: "Open Import data." },
  { title: "Review epoch numbers", text: "Check the epoch numbers. Gaps and suffixes such as 08b are allowed. Remove an existing epoch from your selection rather than overwriting it.", targets: [".dissection-epoch-list"], missing: "Choose files first." },
  { title: "Prepare the epochs", text: "Click Import epochs yourself. Preparation runs one epoch at a time; you can continue in background and open the result when ready.", targets: [".data-import-dialog .registration-dialog-actions"], missing: "Open the import dialog.", advanceWhen: ".dissection-stage-controls" },
  { title: "Browse the dissection", text: "Choose Specimen, then use the epoch slider or arrows. A preview may appear before the unchanged full-resolution model finishes loading.", targets: [".dissection-stage-controls"], missing: "Open an imported or built-in specimen." },
  { title: "Annotations and bundles", text: "Choose an atlas in the left panel, or a tractography collection above the model. Hover and select regions, show or hide bundles and adjust their display.", targets: [".dissection-specimen-bar", ".dissection-viewer"], missing: "Choose a BraDiPho specimen." },
  { title: "Visual closure", text: "Fill all epochs prepares separate cosmetic caps. Visual closure and Closure color control their display. These caps are not reconstructed tissue; original meshes stay unchanged.", targets: [".dissection-summary"], missing: "Open the left sidebar." },
] }];
export type HelpProgress = { guide: string; index: number };
export function validHelpProgress(value: unknown): HelpProgress | null {
  if (!value || typeof value !== "object") return null;
  const progress = value as HelpProgress, guide = HELP_GUIDES.find((entry) => entry.id === progress.guide);
  return guide && Number.isInteger(progress.index) && progress.index >= 0 && progress.index < guide.steps.length ? { guide: guide.id, index: progress.index } : null;
}
export function helpPanelPosition(target: { left: number; top: number; right: number; bottom: number } | null, width: number, height: number, viewport: { width: number; height: number }) {
  const gap = 12;
  const clamp = (value: number, max: number) => Math.max(gap, Math.min(value, Math.max(gap, max)));
  let left = viewport.width - width - gap, top = viewport.height - height - gap;
  if (target) {
    if (target.right + gap + width <= viewport.width - gap) { left = target.right + gap; top = target.top; }
    else if (target.left - gap - width >= gap) { left = target.left - gap - width; top = target.top; }
    else if (target.bottom + gap + height <= viewport.height - gap) { left = target.left; top = target.bottom + gap; }
    else if (target.top - gap - height >= gap) { left = target.left; top = target.top - gap - height; }
  }
  return { left: clamp(left, viewport.width - width - gap), top: clamp(top, viewport.height - height - gap) };
}
