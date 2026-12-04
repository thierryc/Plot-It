import { variationValues } from './text-variation-ranges';
import { captureClipboardArtwork, encodeClipboardArtwork, decodeClipboardArtwork, freshClipboardItem, isArtworkClipboardTarget, svgFromPaste, readSvgClipboard, writeSvgClipboard } from './artwork-clipboard';
import { bindTextNumericInputs } from './ui/app/text-numeric-input';
import { bindResizeHandle } from './ui/app/resize-controls';
import { withBasicTextDefaults } from './text-feature-defaults';
import {restoreNextDrawModel} from './machine-profiles';
import inputStyles from './ui/design-system/input.module.css';
import { bindColorControls } from './ui/app/color-events';
import { bindWorkspaceCommands, captureCheckboxFocus, captureSettingSelectFocus, captureAlignmentFocus, bindTextAlignment, bindTypographyToggles } from './ui/app/events';
import { penTimingSettings } from './pen-control';
import "./styles.css";
import { FontPicker } from "./font-picker";
import { fontChoices } from "./font-choices";
import { customFontPreviews } from "./font-preview-cache";
import { classes, SustainedIndicator } from './ui/design-system';
import { editorViews } from './ui/app/editor-views';
import { openCanvasTextEditor } from './ui/app/canvas-text-editor';
import { workspaceShell, editInspectorMarkup } from './ui/app/shell';
import inspectorStyles from './ui/app/inspector.module.css';
import workspaceStyles from './ui/app/workspace.module.css';

import { mainMenu, type WorkspaceMode } from './ui/app/workspace';
import { canvasInspectorMarkup } from './ui/app/canvas-views';
import { WorkspaceConnection } from './workspace-connection';
import { WorkspacePanels } from './workspace-panels';
import { updateWorkspaceSetting } from './workspace-settings';
import { WorkspaceOverlays } from './ui/app/overlays';
import { applicationDeployment } from './app-deployment';
import type { TaskProgress } from "./task-progress";
import { FillPreview, adoptFillPreviewClone, awaitFills, effectiveFill, hasActiveFill, ELEMENT_FILL_ATTRIBUTE, exportFilledSvg } from './fill-dom';
import { validateFill } from './fill';
import { fillDocumentKey } from './fill-dom';
import { defaultFillSettings, type FillSettings } from './model';
import { prepareJob } from "./plot-job";
import { PlotWorkspace } from "./plot-workspace";
import { calibrationSheet, penHeightCalibrationSheet } from './calibration';
import { DOCUMENT_EXTENSION, MAX_DOCUMENT_BYTES, documentFontIds, isPlotItDocumentFile, parsePlotIt, serializePlotIt } from './document-file';
import { exportDocumentFonts, importDocumentFonts } from './typography';
import { EditorViewport, elementToWorldMatrix, itemWorldBounds, unionBounds, worldPoint, viewportPoint, type WorldBounds } from './editor-viewport';
import { handlePosition, selectionBox, wholeSelection } from './editor-selection';
import { restorePens } from "./pens";
import { restoreMachineOrientation } from './motion';
import { pathOptimizationSettings } from './path-optimization';
import { PlotterBackground } from './plotter-background';
import { setupModel } from './plotter-setup';
import { initializeTheme } from "./theme";
import { restorePaperColor } from "./colors";
import { initialState, itemTransform, PAPERS, type AppState, type ArtworkItem, type Point } from "./model";
import { freehandItem, parseSvg, renderItem } from "./svg";
import { recoverPlotText, textToItem } from "./plot-font";
import { anchoredItemDimensions, constrainedDelta, editElement, elementName, ELEMENT_NAME_ATTRIBUTE, elements, markupRoot, movePathNode, parsePath, pathData, pathNodes, resizedDimensions, resizedItem } from "./editor";
import { shapeItem, type ShapeKind } from './shapes';
import { documentName, documentFilename } from './document-name';
import { defaultTextOptions, editTypography, ensureFontLoaded, findFont, fontTextOptions, loadFontFile, migrateOutlineText, resizeTextFrame, restoreFonts, textOptions, typographyToItem } from "./typography";
import type { TextOptions } from "./model";
import { Plotter } from "./plotter";
import { canvasPaper, paperPresetIndex, restorePaper } from "./paper";
import { GestureController, type GestureSample } from './gesture';
import { editorPreferences, type EditorPreferences } from './editor-preferences';
import { angleStep, snappedAngle, DuplicationChain, clonedMarkup, cloneSvgElement, remapSvgIds, type SelectionPose } from './editor-modifiers';

const app = document.querySelector<HTMLDivElement>("#app")!;
const deployment = applicationDeployment(import.meta.env.MODE, import.meta.env.BASE_URL);
const theme = initializeTheme(window, document);
const plotter = new Plotter();
let state = loadState();
let history: AppState[] = [];
let future: AppState[] = [];
let appInstalled = window.matchMedia('(display-mode: standalone)').matches || !!(navigator as Navigator & {standalone?:boolean}).standalone;
let installPrompt: Event & { prompt?: () => Promise<void> } | null = null;
let selectedElement: number | null = null;
let editNodes = false;
let selectedNode: { command: number; pair: number } | null = null;
let plotWorkspace: PlotWorkspace | null = null;
let overlays: WorkspaceOverlays | undefined;
let plotterBackground: PlotterBackground | null = null;
let fieldEditInput: Element | null = null;
let textSessionBaseline: ArtworkItem | undefined;
let canvasTextEditor: ReturnType<typeof openCanvasTextEditor> | undefined;
let canvasTextDraftItem: ArtworkItem | undefined;
const fillPreview = new FillPreview();
let fillStatus = '';
let fillError = false;
let fillStats = '';
let gestureActive = false;
let previewScreenMatrix: DOMMatrix | undefined;
const gestures = new GestureController();
let keyboardResize: {before:AppState; item:ArtworkItem; corner:string; start:Point; delta:Point; rotation:number; preview:ArtworkGesture; interaction:ReturnType<FillPreview['beginInteraction']>} | undefined;
const preferences = editorPreferences(localStorage);
const duplication = new DuplicationChain();
let spaceHeld = false;
const viewport = new EditorViewport();
app.addEventListener('input', event => {
  if (event.target instanceof HTMLInputElement) event.target.dataset.workspaceDirty = 'true';
});
const panels = new WorkspacePanels();
const connection = new WorkspaceConnection(plotter, () => state.settings, persist);
let nudgeGesture: { before: AppState; keys: Set<string> } | undefined;
type EditorSelection = { element: number | null; nodes: boolean; node: { command: number; pair: number } | null };
const undoSelections = new WeakMap<AppState, EditorSelection>();
function rememberSnapshot(snapshot = cloneState()): AppState {
  undoSelections.set(snapshot, { element: selectedElement, nodes: editNodes, node: selectedNode ? { ...selectedNode } : null });
  return snapshot;
}
function restoreSelection(snapshot: AppState): void {
  const selection = undoSelections.get(snapshot);
  selectedElement = selection?.element ?? null; editNodes = selection?.nodes ?? false; selectedNode = selection?.node ?? null;
}
let estimateTimer: ReturnType<typeof setTimeout> | undefined;
let estimatedKey = "";
let canvasFillKey = "";
let fillTask: TaskProgress | undefined;
const fillTaskIndicator=new SustainedIndicator<TaskProgress>(paintFillTask);
let statsJob: ReturnType<typeof prepareJob> | undefined;
let statsRevision = 0;
let loadRevision = 0;
let restoredOutlineUpgradePending = false;
const inspectorSections = new Map<string, boolean>();
const boundObjectRows = new WeakSet<HTMLElement>();

function rememberInspectorSections(): void {
  app.querySelectorAll<HTMLDetailsElement>('details[data-inspector-section]').forEach(details => {
    inspectorSections.set(details.dataset.inspectorSection!, details.open);
  });
}


function selectionPanelMarkup(): string { return views().selectionPanelMarkup(); }

function cloneState(value = state): AppState { return structuredClone(value); }
function loadState(): AppState {
  try {
    const stored = localStorage.getItem("plot-it-document") ?? localStorage.getItem("svgplot-document") ?? localStorage.getItem("plotit-document");
    if (!stored) return cloneState(initialState);
    const parsed = JSON.parse(stored) as Partial<AppState> & { settings?: Partial<AppState["settings"]> & { optimize?: boolean } };
    parsed.items?.forEach(recoverPlotText);
    const paper = restorePaper(parsed.paper);
    const restored = {
      ...cloneState(initialState),
      ...parsed,
      documentName: documentName(parsed.documentName),
      paper,
      paperColor: restorePaperColor(parsed.paperColor),
      pens: restorePens(parsed.pens),
      settings: {
        ...initialState.settings,
        ...parsed.settings,
        ...pathOptimizationSettings(parsed.settings ?? {}),
        ...penTimingSettings(parsed.settings ?? {}),
        axidrawModel: setupModel(parsed.settings?.axidrawModel),
        nextdrawModel: restoreNextDrawModel(parsed.settings?.nextdrawModel),
        pauseOnToolChange: true,
        ...restoreMachineOrientation(parsed.settings),
        reorderMode: parsed.settings?.reorderMode ?? (parsed.settings?.optimize === false ? "preserve" : "reversible")
      }
    } as AppState;
    if (parsed.settings?.machineOrientationVersion !== restored.settings.machineOrientationVersion || parsed.settings?.penTimingModel !== restored.settings.penTimingModel) {
      localStorage.setItem('plot-it-document', JSON.stringify(restored));
    }
    return restored;
  } catch { return cloneState(initialState); }
}
function commit(mutator: () => void, keepRepeat = false): void {
  if (plotWorkspace) return;
  if (canvasTextEditor && !canvasTextEditor.finish()) return;
  gestures.finish(false);
  finishNudge();
  if (!keepRepeat) duplication.clear();
  fieldEditInput = null;
  history.push(rememberSnapshot());
  if (history.length > 60) history.shift();
  future = [];
  mutator();
  persist();
  render();
}
function commitField(input: HTMLInputElement | HTMLTextAreaElement, mutator: () => void): void {
  const interrupted = gestures.active;
  gestures.finish(false);
  finishNudge();
  if (!['x', 'y', 'rotation'].includes(input.dataset.itemProp ?? input.dataset.elementBounds ?? '')) duplication.clear();
  const before = rememberSnapshot(); mutator();
  if (JSON.stringify(before.items) === JSON.stringify(state.items)) { if (interrupted) render(); return; }
  if (fieldEditInput !== input) { history.push(before); if (history.length > 60) history.shift(); future = []; fieldEditInput = input; }
  persist();
  const item = selected(), group = app.querySelector<SVGGElement>(`[data-item-id="${state.selectedId}"]`);
  if (item && group) { group.innerHTML = item.markup; group.style.color = item.stroke; updateCanvasOnly(); }
  refreshCanvas();
  updateRepeat(input.dataset.itemProp === 'rotation');
  if (item) {
    app.querySelectorAll<HTMLInputElement>("[data-item-prop]").forEach((field) => {
      if (field === input) return;
      const value = item[field.dataset.itemProp as keyof ArtworkItem];
      if (typeof value === "number") field.value = String(Number(value.toFixed(3)));
      else if (typeof value === "string") field.value = value;
    });
    const size = app.querySelector<HTMLInputElement>("[data-text-size]");
    if (size && size !== input) size.value = String(Number((item.height / item.viewBox[3] * 1.4).toFixed(3)));
    const bounds = elementBounds();
    if (bounds) app.querySelectorAll<HTMLInputElement>("[data-element-bounds]").forEach((field) => {
      if (field !== input) field.value = String(Number(bounds[field.dataset.elementBounds as keyof typeof bounds].toFixed(3)));
    });
    const element = liveElement(), data = app.querySelector<HTMLTextAreaElement>("[data-path-data]");
    if (element && data && data !== input) data.value = element.getAttribute("d") ?? "";
  }
  const objects = app.querySelector('[data-ui="objects-panel"]');
  if (objects) {
    const listView = captureObjectListView();
    objects.innerHTML = objectsMarkup(); bindEditorEvents(objects); restoreObjectListView(listView);
  }
  app.querySelector<HTMLButtonElement>('[data-action="undo"]')!.disabled = !history.length;
  app.querySelector<HTMLButtonElement>('[data-action="redo"]')!.disabled = !future.length;
}
function persist(): void { localStorage.setItem("plot-it-document", JSON.stringify(textSessionBaseline?{...state,items:state.items.map(item=>item.id===textSessionBaseline!.id?textSessionBaseline:item)}:state)); plotterBackground?.refresh(); }

function selected(): ArtworkItem | undefined { return state.items.find((item) => item.id === state.selectedId); }


const fontPickers = new Set<FontPicker>();
const objectResizers = new WeakSet<HTMLElement>();
function render(): void {
  finishKeyboardResize();
  if (plotWorkspace) return;
  if (canvasTextEditor && !canvasTextEditor.finish()) return;
  const restoreCheckboxFocus = captureCheckboxFocus(app);
  const restoreAlignmentFocus = captureAlignmentFocus(app);
  const restoreSettingFocus = captureSettingSelectFocus(app);
  const inspectorOpen = overlays?.inspectorOpen ?? false;
  overlays?.destroy();
  plotterBackground?.destroy(); plotterBackground = null;
  finishNudge();
  // Settle the gesture while its SVG and geometry are still available.
  gestures.finish(false);
  document.title = `${state.documentName} · Plot-it`;
  rememberInspectorSections();
  const oldPanel = app.querySelector<HTMLElement>('[data-ui="inspector"]');
  if (oldPanel) panels.capture(oldPanel);
  const menuOpen = app.querySelector("#main-menu")?.matches(":popover-open") ?? false;
  const inspectorScroll = app.querySelector('[data-ui="inspector"]')?.scrollTop ?? 0;
  const objectListView = captureObjectListView();
  const item = selected();
  app.innerHTML = workspaceShell({ state, canUndo:!!history.length, canRedo:!!future.length, canInstall:!appInstalled, inspectorSections, editor:views(),
    progress:fillProgressMarkup(true), artwork:state.items.map(entry => renderItem(entry, entry.id === state.selectedId)).join(''), selection:item ? selectionMarkup(item) : '',
    connectionStatus:plotter.connected ? `EBB connected · Firmware ${plotter.firmwareLabel}` : plotter.supported ? 'Web Serial ready' : 'Simulation available',
    menu:mainMenu(state, theme.preference, preferences.value, deployment.hosted, !appInstalled) });
  if (panels.mode === 'canvas') app.querySelector<HTMLElement>('[data-ui="inspector"]')!.innerHTML = canvasInspectorMarkup(state, views(), inspectorSections, connection);
  syncWorkspaceMode();
  bindEvents();
  bindConnectionPanel();
  overlays = new WorkspaceOverlays(app);
  if (inspectorOpen) overlays.openInspector();
  plotterBackground = new PlotterBackground(app.querySelector<SVGSVGElement>('#paper')!, () => state.settings);
  viewport.mount(app.querySelector<HTMLElement>('#stage')!, app.querySelector<SVGSVGElement>('#paper')!, app.querySelector<SVGSVGElement>('#selection-overlay')!, state.paper, () => {
    if (!gestures.active && !keyboardResize && !plotWorkspace) refreshSelectionUI();
    plotterBackground?.refresh();
  });
  applyPan();
  if (menuOpen) app.querySelector<HTMLElement>("#main-menu")?.showPopover();
  refreshCanvas();
  refreshInspector();
  restoreObjectListView(objectListView);
  app.querySelector('[data-ui="inspector"]')!.scrollTop = inspectorScroll;
  restoreCheckboxFocus(); restoreAlignmentFocus(); restoreSettingFocus();
  panels.restore(app.querySelector<HTMLElement>('[data-ui="inspector"]')!);
  syncConnectionSummary();
}

function handleScale(): number { return viewport.camera.scale; }
function selectionRoot(): SVGGElement { return app.querySelector<SVGGElement>('[data-world-overlay]')!; }
function selectionMarkup(item: ArtworkItem): string { return wholeSelection(item, handleScale(), editNodes); }
function fitViewport(kind: 'paper' | 'selection' | 'all'): void {
  const paper = { x: 0, y: 0, width: state.paper.width, height: state.paper.height };
  const bounds = (item: ArtworkItem): WorldBounds => {
    const group = app.querySelector<SVGGElement>(`#artwork-layer > [data-item-id="${item.id}"]`);
    return group ? unionBounds([itemWorldBounds(item), graphicsBounds(group)]) : itemWorldBounds(item);
  };
  if (kind === 'selection') { const item = selected(); if (item) viewport.fit(elementBounds() ?? bounds(item)); }
  else viewport.fit(kind === 'all' ? unionBounds([paper, ...state.items.map(bounds)]) : paper);
}

function objectsMarkup(): string { return views().objectsMarkup(); }




function typographyControls(options: TextOptions): string { return views().typographyControls(options); }

function readTypography(root: ParentNode, base = defaultTextOptions): TextOptions {
  const options = { ...base };
  root.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-typography]').forEach(input => {
    const key = input.dataset.typography as keyof TextOptions;
    const value = input instanceof HTMLInputElement && input.type === 'checkbox' ? input.checked : ['letterSpacing', 'wordSpacing', 'lineHeight'].includes(key) ? Number(input.value) : input.value;
    Object.assign(options, { [key]: value });
  });
  return options;
}



function openCanvasSize(custom = false): void {
  const dialog = app.querySelector<HTMLDialogElement>("#canvas-dialog")!;
  app.querySelector<HTMLInputElement>("#canvas-width")!.value = String(state.paper.width);
  app.querySelector<HTMLInputElement>("#canvas-height")!.value = String(state.paper.height);
  app.querySelector<HTMLSelectElement>("#canvas-preset")!.value = custom ? "custom" : String(paperPresetIndex(state.paper) < 0 ? "custom" : paperPresetIndex(state.paper));
  app.querySelector<HTMLElement>("#canvas-error")!.hidden = true;
  dialog.showModal();
}
function syncCanvasPreset(): void {
  const width = Number(app.querySelector<HTMLInputElement>("#canvas-width")!.value);
  const height = Number(app.querySelector<HTMLInputElement>("#canvas-height")!.value);
  const index = paperPresetIndex({ width, height });
  app.querySelector<HTMLSelectElement>("#canvas-preset")!.value = index < 0 ? "custom" : String(index);
  app.querySelector<HTMLElement>("#canvas-error")!.hidden = true;
}
function applyCanvasSize(event: SubmitEvent): void {
  event.preventDefault();
  const dialog = app.querySelector<HTMLDialogElement>("#canvas-dialog")!;
  if ((event.submitter as HTMLButtonElement | null)?.value === "cancel") { dialog.close(); return; }
  try {
    const paper = canvasPaper(Number(app.querySelector<HTMLInputElement>("#canvas-width")!.value), Number(app.querySelector<HTMLInputElement>("#canvas-height")!.value));
    dialog.close();
    if (paper.width !== state.paper.width || paper.height !== state.paper.height) commit(() => { state.paper = paper; });
  } catch (error) {
    const message = app.querySelector<HTMLElement>("#canvas-error")!;
    message.textContent = (error as Error).message; message.hidden = false;
  }
}
function bindEvents(): void {
  app.querySelectorAll<HTMLInputElement>('[data-nudge-preference]').forEach(input => input.addEventListener('input', () => {
    const key = input.dataset.nudgePreference as keyof EditorPreferences;
    const error = app.querySelector<HTMLElement>(`[data-nudge-error="${key}"]`)!;
    try { preferences.set(key, input.value); error.hidden = true; input.setAttribute('aria-invalid', 'false'); }
    catch (failure) { error.textContent = (failure as Error).message; error.hidden = false; input.setAttribute('aria-invalid', 'true'); }
  }));
  app.querySelector('[data-reset-nudges]')?.addEventListener('click', () => {
    preferences.reset();
    app.querySelectorAll<HTMLInputElement>('[data-nudge-preference]').forEach(input => {
      input.value = String(preferences.value[input.dataset.nudgePreference as keyof EditorPreferences]); input.setAttribute('aria-invalid', 'false');
    });
    app.querySelectorAll<HTMLElement>('[data-nudge-error]').forEach(error => error.hidden = true);
  });
  const title = app.querySelector<HTMLElement>('[data-document-name]');
  title?.addEventListener('dblclick', beginDocumentRename);
  title?.addEventListener('keydown', event => { if (event.key === 'F2' || event.key === 'Enter') { event.preventDefault(); beginDocumentRename(); } });

  app.querySelectorAll<HTMLElement>('[data-add-shape]').forEach(button => button.addEventListener('click', () => {
    if (plotWorkspace) return;
    const item = shapeItem(button.dataset.addShape as ShapeKind, state.paper, selected()?.stroke);
    app.querySelector<HTMLElement>('#shape-menu')?.hidePopover();
    commit(() => { state.items.push(item); state.selectedId = item.id; selectedElement = null; selectedNode = null; editNodes = false; state.tool = 'select'; });
  }));

  app.querySelector<HTMLInputElement>('#calibration-spacing')?.addEventListener('input', () => {
    app.querySelector<HTMLElement>('#calibration-error')!.hidden = true;
  });
  bindWorkspaceCommands(app, {
    theme:value=>theme.setPreference(value), action:name=>void action(name),
    tool:name=>{ gestures.finish(); state.tool=name as AppState['tool']; render(); }, setting:updateSetting
  });
  bindEditorEvents(app);
  bindTypographyEvents(app);
  app.querySelector<HTMLInputElement>("#file-input")?.addEventListener("change", importFile);
  app.querySelector<HTMLInputElement>('#document-input')?.addEventListener('change', event => {
    const input = event.target as HTMLInputElement, file = input.files?.[0]; input.value = '';
    if (file) void loadDocument(file);
  });
  app.querySelector<HTMLFormElement>("#text-form")?.addEventListener("submit", addText);
  app.querySelector<HTMLFormElement>("#canvas-form")?.addEventListener("submit", applyCanvasSize);
  app.querySelector<HTMLDialogElement>("#canvas-dialog")?.addEventListener("close", () => {
    const index = paperPresetIndex(state.paper);
    const preset = app.querySelector<HTMLSelectElement>('[data-setting="paper"]');
    if (preset) preset.value = index < 0 ? "custom" : String(index);
  });
  app.querySelector<HTMLSelectElement>("#canvas-preset")?.addEventListener("change", (event) => {
    const value = (event.target as HTMLSelectElement).value;
    if (value === "custom") { app.querySelector<HTMLInputElement>("#canvas-width")!.focus(); return; }
    const paper = PAPERS[Number(value)]!;
    app.querySelector<HTMLInputElement>("#canvas-width")!.value = String(paper.width);
    app.querySelector<HTMLInputElement>("#canvas-height")!.value = String(paper.height);
    app.querySelector<HTMLElement>("#canvas-error")!.hidden = true;
  });
  app.querySelectorAll<HTMLInputElement>("#canvas-width,#canvas-height").forEach((input) => input.addEventListener("input", syncCanvasPreset));
  const paper = app.querySelector<SVGSVGElement>("#paper");
  paper?.addEventListener("pointerdown", pointerDown);
  const selectionOverlay=app.querySelector('#selection-overlay');
  selectionOverlay?.addEventListener('pointerdown',event=>pointerDown(event as PointerEvent));
  selectionOverlay?.addEventListener('keydown',event=>keyboardResizeKey(event as KeyboardEvent));
  selectionOverlay?.addEventListener('focusout',event=>{if(!(event as FocusEvent).relatedTarget || !selectionOverlay.contains((event as FocusEvent).relatedTarget as Node))finishKeyboardResize(false,false);});
  paper?.addEventListener("dblclick", (event) => {
    if (plotWorkspace) return;
    const target = event.target as Element;
    const group = target.closest<SVGGElement>("[data-item-id]");
    const id = group?.dataset.itemId ?? target.getAttribute('data-hit-item-id');
    const item = state.items.find((entry) => entry.id === id);
    if (item?.text) { selectObject(item.id); beginCanvasTextEdit(); }
    else if (group && target.hasAttribute("data-element-index")) {
      selectObject(group.dataset.itemId!, Number(target.getAttribute("data-element-index")));
      if (target.localName === "path") { editNodes = true; refreshCanvas(); refreshInspector(); }
    }
  });
  const stage = app.querySelector<HTMLElement>("#stage");
  stage?.addEventListener('pointerdown', event => {
    if (!spaceHeld || plotWorkspace || gestures.active || event.button !== 0) return;
    event.preventDefault(); event.stopPropagation(); stage.focus({ preventScroll: true }); beginPan(event);
  }, true);
  stage?.addEventListener('wheel', event => {
    if ((event.target as Element).closest('textarea,input,select,[data-canvas-text-editor]')) return;
    event.preventDefault(); if (gestures.active) return;
    const factor = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stage.clientHeight : 1;
    if (event.ctrlKey || event.metaKey) {
      const rect = stage.getBoundingClientRect();
      viewport.zoom(Math.exp(-Math.max(-100, Math.min(100, event.deltaY * factor)) * .01), viewportPoint(event.clientX - rect.left, event.clientY - rect.top));
    } else viewport.pan({ x: event.deltaX * factor, y: event.deltaY * factor });
  }, { passive: false });
  stage?.addEventListener("dragover", (event) => { event.preventDefault(); if (!plotWorkspace) stage.classList.add("dragging"); });
  stage?.addEventListener("dragleave", () => stage.classList.remove("dragging"));
  stage?.addEventListener("drop", (event) => { event.preventDefault(); if (plotWorkspace) return; stage.classList.remove("dragging"); void importDropped(event); });
}

function bindEditorEvents(root: ParentNode): void {
  bindTextNumericInputs(root);
  root.querySelectorAll<HTMLElement>('[data-object-list-resize]').forEach(handle=>{
    const list=handle.previousElementSibling as HTMLElement;
    if(!list?.hasAttribute('data-object-list'))return;
    if(objectResizers.has(handle))return;
    objectResizers.add(handle);
    bindResizeHandle(handle,{axis:'vertical',observe:false,get:()=>({width:0,height:list.getBoundingClientRect().height||64}),limits:()=>({min:{width:0,height:64},max:{width:0,height:Math.min(480,innerHeight/2)}}),set:size=>{list.style.height=`${size.height}px`;},reset:()=>{list.style.height='';}});
  });
  bindColorControls(root, { locked:()=>!!plotWorkspace, finishEdit:()=>{fieldEditInput=null;} });
  root.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-fill-setting]').forEach(input => input.addEventListener('change', () => {
    const item = selected(); if (!item) return;
    try {
      const current = currentFill(item), key = input.dataset.fillSetting as keyof FillSettings;
      if(selectedElement!==null && item.fillSettings?.mode==='none') throw new Error('Enable the object fill before changing element fill settings.');
      const value = input instanceof HTMLInputElement && input.type === 'checkbox' ? input.checked : key === 'mode' ? input.value : Number(input.value);
      const next = { ...current, [key]: key === 'overlap' ? Number(value) / 100 : value } as FillSettings;
      if (key === 'mode') next.connect = next.mode === 'solid';
      validateFill(next);
      commit(() => saveFill(item, next));
    } catch (error) { toast((error as Error).message, true); refreshInspector(); }
  }));
  root.querySelectorAll<HTMLButtonElement>('[data-fill-overlap]').forEach(button => button.addEventListener('click', () => {
    const item = selected(); if (item) commit(() => saveFill(item, { ...currentFill(item), overlap: Number(button.dataset.fillOverlap) }));
  }));
  root.querySelectorAll<HTMLElement>("[data-select-item],[data-select-element]").forEach(button => {
    if (boundObjectRows.has(button)) return;
    boundObjectRows.add(button);
    const choose = () => {
      const id = button.dataset.selectItem ?? state.selectedId;
      const index = button.dataset.selectElement === undefined ? null : Number(button.dataset.selectElement);
      if (id && (state.selectedId !== id || selectedElement !== index)) selectObject(id, index);
    };
    button.addEventListener('click', event => { if (event.detail > 1) startRowRename(button); else choose(); });
    button.addEventListener('dblclick', () => startRowRename(button));
    button.addEventListener('keydown', event => {
      if (event.key === 'F2') { event.preventDefault(); event.stopPropagation(); choose(); startRowRename(button); }
    });
  });
  root.querySelectorAll<HTMLInputElement>("[data-item-prop]").forEach((input) => {
    input.addEventListener("input", () => updateItem(input, false));
    input.addEventListener("change", () => updateItem(input));
    input.addEventListener("blur", () => { fieldEditInput = null; });
  });
  root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("[data-text-content],[data-text-size],[data-element-attr],[data-element-content],[data-element-points],[data-path-data],[data-element-color],[data-element-name],[data-element-bounds],[data-node-axis]")
    .forEach((input) => {
      const edit = (event: Event) => {
      const item = selected(); if (!item) return;
      try {
        if (input.hasAttribute("data-text-content") || input.hasAttribute("data-text-size")) {
          const content = input.hasAttribute("data-text-content") ? input.value : item.text!.content;
          const size = input.hasAttribute("data-text-size") ? validNumber(input, true) : undefined;
          if (!content.trim()) throw new Error("Enter some text.");
          commitField(input, () => editTypography(item, content, size)); return;
        }
        const index = selectedElement; if (index === null) return;
        if (input.hasAttribute('data-element-name')) {
          commitField(input, () => editElement(item, index, element => {
            const name = input.value.trim();
            if (name) element.setAttribute(ELEMENT_NAME_ATTRIBUTE, name);
            else element.removeAttribute(ELEMENT_NAME_ATTRIBUTE);
          }));
          syncElementNames(item); return;
        }
        if (input.dataset.elementBounds) { updateElementBounds(input); return; }
        if (input.dataset.nodeAxis) { updateNode(input); return; }
        let value = input.value;
        if (input.hasAttribute("data-path-data")) { value = pathData(parsePath(value)); if (!value) throw new Error("A path needs at least one point."); }
        if (input.hasAttribute("data-element-points")) {
          const tokens = value.trim().split(/[\s,]+/);
          if (tokens.length < 4 || tokens.length % 2 || !tokens.every((token) => token !== "" && Number.isFinite(Number(token)))) throw new Error("Enter at least two X,Y coordinate pairs.");
          value = tokens.map(Number).join(" ");
        }
        if (input.dataset.elementAttr) {
          const field = input.dataset.elementAttr;
          const numeric = validNumber(input, field === "font-size");
          if (["width", "height", "r", "rx", "ry"].includes(field) && numeric < 0) throw new Error("Shape dimensions cannot be negative.");
          value = String(numeric);
        }
        commitField(input, () => editElement(item, index, (element) => {
          if (input.hasAttribute("data-element-content")) element.textContent = value;
          else element.setAttribute(input.dataset.elementAttr ?? (input.hasAttribute("data-path-data") ? "d" : input.hasAttribute("data-element-color") ? "stroke" : "points"), value);
        }));
      } catch (error) { if (event.type === "change" || error instanceof TypeError) toast(error instanceof Error ? error.message : "Could not edit this element.", true); }
      };
      input.addEventListener("input", edit); input.addEventListener("change", edit);
      input.addEventListener("blur", () => { fieldEditInput = null; });
    });
}


function syncElementNames(item: ArtworkItem): void {
  const source = elements(markupRoot(item.markup));
  app.querySelectorAll<HTMLElement>('[data-select-element]').forEach(row => {
    const index = Number(row.dataset.selectElement), element = source[index];
    if (!element) return;
    const label = `${index + 1}. ${elementName(element)}${element.id ? ` · ${element.id}` : ''}`;
    row.querySelector('.object-name')!.textContent = label;
    row.title = `${label} · Double-click or press F2 to rename`;
  });
}

function beginDocumentRename(): void {
  if (plotWorkspace || app.querySelector('[data-document-rename]')) return;
  const title = app.querySelector<HTMLElement>('[data-document-name]'); if (!title) return;
  const original = state.documentName;
  const input = document.createElement('input'); input.className = classes('document-rename-input', workspaceStyles['document-rename-input'], inputStyles.input); input.dataset.documentRename = '';
  input.value = original; input.setAttribute('aria-label', 'Plot name');
  title.replaceWith(input);
  let closed = false;
  const finish = (save: boolean) => {
    if (closed) return; closed = true;
    if (!input.isConnected) return;
    const name = documentName(input.value);
    if (save && name !== original) commit(() => { state.documentName = name; });
    else input.replaceWith(title);
    app.querySelector<HTMLElement>('[data-document-name]')?.focus({ preventScroll: true });
  };
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(event.key === 'Enter'); }
  });
  input.focus(); input.select();
}

function startRowRename(sourceRow: HTMLElement): void {
  if (plotWorkspace || app.querySelector('[data-row-rename]')) return;
  const id = sourceRow.dataset.selectItem ?? state.selectedId;
  const index = sourceRow.dataset.selectElement === undefined ? null : Number(sourceRow.dataset.selectElement);
  const item = state.items.find(item => item.id === id); if (!item) return;
  if (state.selectedId !== id || selectedElement !== index) selectObject(id!, index);
  const row = app.querySelector<HTMLElement>(index === null ? `[data-select-item="${id}"]` : `[data-select-element="${index}"]`);
  if (!row) return;
  const original = index === null ? item.name : elementName(elements(markupRoot(item.markup))[index]!);
  const container = document.createElement('div'); container.className = classes('object-row active is-renaming', inspectorStyles['object-row']);
  const input = document.createElement('input'); input.className = classes('object-rename-input', inspectorStyles['object-rename-input'], inputStyles.input); input.dataset.rowRename = '';
  input.value = original; input.setAttribute('aria-label', index === null ? 'Rename object' : 'Rename SVG element');
  container.append(input); row.replaceWith(container);
  let closed = false;
  const finish = (save: boolean) => {
    if (closed) return; closed = true;
    const name = input.value.trim() || original;
    if (save && name !== original) {
      commit(() => { if (index === null) item.name = name; else editElement(item, index, element => element.setAttribute(ELEMENT_NAME_ATTRIBUTE, name)); });
      app.querySelector<HTMLElement>(index === null ? `[data-select-item="${id}"]` : `[data-select-element="${index}"]`)?.focus();
    } else { container.replaceWith(row); row.focus(); }
  };
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(event.key === 'Enter'); }
  });
  input.focus(); input.select();
}
function validNumber(input: HTMLInputElement | HTMLTextAreaElement, positive = false): number {
  const value = Number(input.value);
  if (!input.value.trim() || !Number.isFinite(value) || (positive && value <= 0)) throw new Error(positive ? "Enter a positive number." : "Enter a finite number.");
  return value;
}
function beginCanvasTextEdit(adding = false): void {
  const item = adding ? typographyToItem('A',12,{...defaultTextOptions,fontId:'plot-sans'}) : selected(), host = app.querySelector<HTMLElement>('#stage');
  if (!item?.text || !host || plotWorkspace || canvasTextEditor) return;
  const fromDrawer=overlays?.inspectorOpen??false;
  const returnAction=(document.activeElement as HTMLElement)?.dataset?.action;
  overlays?.closeInspector(false);
  const restoreEditorFocus=()=>{
    if(fromDrawer){app.querySelector<HTMLElement>('[data-inspector-trigger]')?.focus({preventScroll:true});return;}
    (returnAction?app.querySelector<HTMLElement>(`[data-action="${returnAction}"]`):app.querySelector<HTMLElement>('#stage'))?.focus({preventScroll:true});
  };
  finishKeyboardResize(); gestures.finish(); finishNudge(); fieldEditInput = null;
  if (adding) {item.text!.content='';item.text!.options=structuredClone(defaultTextOptions);}
  const before = rememberSnapshot(), original = structuredClone(item);
  textSessionBaseline=adding?undefined:original;
  canvasTextDraftItem=adding?item:undefined;
  const panel=app.querySelector<HTMLElement>('[data-ui=selection-panel]');
  const previouslyInert=panel?.inert; if(panel)panel.inert=true;
  const paint = () => {
    const group = app.querySelector<SVGGElement>(`[data-item-id="${item.id}"]`);
    if (group) { group.innerHTML = item.markup; group.setAttribute('transform', itemTransform(item)); }
    if(adding){
      const layer=app.querySelector('#artwork-layer');let ghost=layer?.querySelector<SVGGElement>('[data-text-draft]');
      if(layer&&!ghost){ghost=document.createElementNS('http://www.w3.org/2000/svg','g');ghost.dataset.textDraft='';ghost.dataset.itemId=item.id;ghost.style.pointerEvents='none';layer.append(ghost);}
      if(ghost){ghost.innerHTML=item.markup;ghost.style.color=item.stroke;ghost.setAttribute('transform',itemTransform(item));}
    }
    refreshCanvas();
    // Keep existing inspector controls alive while an outside click finishes editing.
    if(!adding)app.querySelectorAll<HTMLInputElement>('[data-item-prop]').forEach(input => {
      const value = item[input.dataset.itemProp as keyof ArtworkItem];
      if (typeof value === 'number') input.value = String(Number(value.toFixed(3)));
    });
    const content = adding?null:app.querySelector<HTMLTextAreaElement>('[data-text-content]');
    if (content) content.value = item.text!.content;
  };
  canvasTextEditor = openCanvasTextEditor({ host, item, mode:adding?'add':'edit', project: point => viewport.toViewport(worldPoint(point.x, point.y)),
    preview: () => {},
    previewDraft: draft => {
      const replacement = structuredClone(original);
      editTypography(replacement, draft.content, draft.capHeight===original.height/original.viewBox[3]*1.4?undefined:draft.capHeight, draft.options);
      if(draft.fillSettings)replacement.fillSettings=structuredClone(draft.fillSettings);
      Object.assign(item, replacement);if(adding)item.name=draft.content.trim().slice(0,24);paint();
    },
    finish: cancelled => {
      canvasTextEditor = undefined;textSessionBaseline=undefined;canvasTextDraftItem=undefined;
      if(panel)panel.inert=previouslyInert??false;
      app.querySelector('[data-text-draft]')?.remove();
      if(adding){if(!cancelled)commit(()=>{state.items.push(item);state.selectedId=item.id;selectedElement=null;state.tool='select';});else refreshCanvas();restoreEditorFocus();return;}
      if (cancelled) { Object.assign(item, original);if(!original.fillSettings)delete item.fillSettings;paint(); }
      else if (JSON.stringify(item) !== JSON.stringify(original)) {
        history.push(before); if (history.length > 60) history.shift(); future = []; duplication.clear(); persist();
      }
      app.querySelector<HTMLButtonElement>('[data-action="undo"]')!.disabled = !history.length;
      app.querySelector<HTMLButtonElement>('[data-action="redo"]')!.disabled = !future.length;
      refreshInspector();restoreEditorFocus();
    }
  });
}

function selectObject(id: string | null, index: number | null = null): void {
  finishKeyboardResize();
  if(canvasTextEditor && !canvasTextEditor.finish())return;
  gestures.finish();
  finishNudge();
  if (state.selectedId !== id || selectedElement !== index) duplication.clear();
  if (state.selectedId===id && selectedElement===index && state.tool==='select') return;
  const previousId=state.selectedId;
  const row = index === null ? null : app.querySelector<HTMLElement>(`[data-select-element="${index}"]`);
  const anchor = row && app.querySelector('.element-list-section')?.getAttribute('data-item-elements') === id ? row.getBoundingClientRect().top : null;
  const restoreFocus = row === document.activeElement;
  if (state.selectedId !== id || selectedElement !== index) { editNodes = false; selectedNode = null; }
  state.selectedId = id; selectedElement = selected()?.text ? null : index;
  state.tool = "select";
  app.querySelectorAll<HTMLElement>("[data-tool]").forEach((button) => {
    const active = button.dataset.tool === state.tool;
    button.classList.toggle("active", active); button.setAttribute('aria-pressed', String(active));
  });
  if(previousId)app.querySelector(`[data-item-id="${previousId}"]`)?.classList.remove('is-selected');
  if(id)app.querySelector(`[data-item-id="${id}"]`)?.classList.add('is-selected');
  refreshSelectionUI(); refreshInspector();
  if (row?.isConnected && anchor !== null) {
    app.querySelector<HTMLElement>('[data-ui="inspector"]')!.scrollTop += row.getBoundingClientRect().top - anchor;
    if (restoreFocus) row.focus({preventScroll:true});
  }
}
function refreshInspector(): void {
  const restoreCheckboxFocus = captureCheckboxFocus(app);
  const restoreAlignmentFocus = captureAlignmentFocus(app);
  rememberInspectorSections();
  const panel = app.querySelector('[data-ui="selection-panel"]'), objects = app.querySelector('[data-ui="objects-panel"]');
  if (panel) {
    const list = panel.querySelector('.element-list-section');
    const preserveList = list?.getAttribute('data-item-elements') === state.selectedId;
    panel.innerHTML = selectionPanelMarkup();
    if (list && preserveList) {
      panel.querySelector('.element-list-section')?.replaceWith(list);
      list.querySelectorAll<HTMLElement>('[data-select-element]').forEach(row => {
        const active = Number(row.dataset.selectElement) === selectedElement;
        row.classList.toggle('active', active); row.setAttribute('aria-pressed', String(active));
      });
    }
    panel.querySelectorAll<HTMLElement>("[data-action]").forEach((button) => button.addEventListener("click", () => void action(button.dataset.action!)));
    bindEditorEvents(panel);
    bindTypographyEvents(panel);
  }
  if (objects) {
    const listView = captureObjectListView();
    objects.innerHTML = objectsMarkup(); bindEditorEvents(objects); restoreObjectListView(listView);
  }
  if (panel && objects?.parentElement) {
    const inspector = objects.parentElement;
    if (state.selectedId) objects.after(panel); else inspector.append(panel);
  }
  restoreCheckboxFocus(); restoreAlignmentFocus();
}

async function action(name: string): Promise<void> {
  if(name==='ghost-mode'&&!plotWorkspace){panels.sidebarHidden=true;overlays?.closeInspector();syncWorkspaceMode();return;}
  if(name==='ghost-mode'){switchWorkspaceMode('edit',undefined,true);return;}
  if (canvasTextEditor && !['install','zoom-in','zoom-out','zoom-fit','zoom-selection','zoom-all'].includes(name) && !canvasTextEditor.finish()) return;
  if (name === 'edit-text') { beginCanvasTextEdit(); return; }
  if(name==='enable-text-defaults'){
    if(plotWorkspace)return;
    overlays?.closeMenu();gestures.finish();finishNudge();
    const before=JSON.stringify(state.items),replacements=new Map<string,ArtworkItem>();let skipped=0;
    for(const item of state.items){
      if(!item.text)continue;
      try{const font=await ensureFontLoaded(textOptions(item).fontId);if(!font){if(textOptions(item).fontId!=='plot-sans')skipped++;continue;}const replacement=withBasicTextDefaults(item,font);if(replacement)replacements.set(item.id,replacement);}
      catch{skipped++;}
    }
    if(JSON.stringify(state.items)!==before||plotWorkspace){toast('The document changed. Please apply text defaults again.',true);return;}
    if(replacements.size)commit(()=>{state.items=state.items.map(item=>replacements.get(item.id)??item);});
    toast(`${replacements.size} text block${replacements.size===1?'':'s'} updated.${skipped?` ${skipped} could not be updated; load their original fonts and try again.`:''}`,!!skipped);return;
  }
  if (name === 'canvas-mode' || name === 'edit-mode' || name === 'open-plot' || name === 'canvas-connection' || name === 'canvas-size') {
    switchWorkspaceMode(name === 'edit-mode' ? 'edit' : name === 'open-plot' ? 'plot' : 'canvas', name === 'canvas-connection' ? 'connection' : name === 'canvas-size' ? 'paper' : undefined);
    if (name === 'canvas-size' && panels.mode === 'canvas') openCanvasSize();
    return;
  }
  if (name === 'open-inspector') {panels.sidebarHidden=false;syncWorkspaceMode();overlays?.openInspector();return;}
  if (name === 'rename-document') { beginDocumentRename(); return; }
  if (['import', 'export', 'copy', 'paste', 'duplicate', 'save-document', 'load-document', 'add-text', 'canvas-size', 'open-plot'].includes(name)) overlays?.closeMenu();
  gestures.finish();
  finishNudge();
  if (name === 'cancel-fill-task') {
    const generating = fillStatus === 'Generating fill…';
    clearTimeout(estimateTimer); statsJob?.cancel(); statsJob = undefined; statsRevision++;
    if (generating) fillPreview.cancel();
    setFillTask();
    fillStatus = generating ? 'Fill generation cancelled. Change a fill setting to regenerate.' : 'Plot estimation cancelled.';
    fillError = false; updateFillMessage(); return;
  }
  if (name === 'zoom-in' || name === 'zoom-out') { viewport.zoom(name === 'zoom-in' ? 1.2 : 1 / 1.2); return; }
  if (name === 'zoom-fit' || name === 'zoom-selection' || name === 'zoom-all') {
    fitViewport(name === 'zoom-fit' ? 'paper' : name === 'zoom-selection' ? 'selection' : 'all'); return;
  }
  if (plotWorkspace) return;
  if (name === 'copy') { copyArtwork(); return; }
  if (name === 'paste') { queueArtworkPaste(readSvgClipboard()); return; }
  if (name === "close-canvas") app.querySelector<HTMLDialogElement>("#canvas-dialog")?.close();
  if (name === "swap-canvas") {
    const width = app.querySelector<HTMLInputElement>("#canvas-width")!, height = app.querySelector<HTMLInputElement>("#canvas-height")!;
    [width.value, height.value] = [height.value, width.value]; syncCanvasPreset();
  }
  if (name === "import") app.querySelector<HTMLInputElement>("#file-input")?.click();
  if (name === "add-text") {await ensureFontLoaded(defaultTextOptions.fontId);beginCanvasTextEdit(true);}
  if (name === "export") void downloadSvg();
  if (name === 'save-document') void saveDocument();
  if (name === 'load-document') { const input = app.querySelector<HTMLInputElement>('#document-input')!; input.value = ''; input.click(); }
  if (name === 'surface-calibration' || name === 'pen-height-calibration') {
    try {
      const item = name === 'pen-height-calibration' ? penHeightCalibrationSheet(state.paper, state.settings.margin, state.settings)
        : calibrationSheet(state.paper, state.settings.margin, Number(app.querySelector<HTMLInputElement>('#calibration-spacing')!.value));
      app.querySelector<HTMLElement>('#more-elements')!.hidePopover();
      commit(() => { state.items.push(item); state.selectedId = item.id; selectedElement = null; state.tool = 'select'; });
      toast('Calibration sheet added. Plot it to check pen contact across the surface.');
    } catch (error) { const message = app.querySelector<HTMLElement>('#calibration-error')!; message.textContent = (error as Error).message; message.hidden = false; }
  }
  if (name === 'fill-calibration') addFillCalibration();
  if (name === "delete" && state.selectedId) commit(() => { state.items = state.items.filter((item) => item.id !== state.selectedId); state.selectedId = null; selectedElement = null; });
  if (name === "delete-element" && selectedElement !== null) commit(() => {
    const item = selected(); if (!item) return;
    editElement(item, selectedElement!, (element) => element.remove()); selectedElement = null; editNodes = false; selectedNode = null;
  });
  if (name === "select-object") selectObject(state.selectedId);
  if (name === "edit-nodes") { editNodes = !editNodes; selectedNode = null; refreshCanvas(); refreshInspector(); }
  if (name === "duplicate") duplicateSelection();
  if (name === "rotate") rotateSelection(90);
  if (name === 'center-on-paper') {
    const item = selected(); if (item) commit(() => { item.x = (state.paper.width - item.width) / 2; item.y = (state.paper.height - item.height) / 2; });
  }
  if (name === "undo") undo();
  if (name === "redo") redo();
  if (name === "install") {
    const pending=installPrompt;installPrompt=null;
    if(pending?.prompt){try{await pending.prompt();}catch{toast('Use your browser’s app installation menu to install Plot-it.');}}
    else toast('Open Plot-it in your browser and use Install app or Add to Home Screen, if available.');
  }
}

function syncWorkspaceMode(): void {
  app.toggleAttribute('data-sidebar-hidden',panels.sidebarHidden);
  const dock=app.querySelector<HTMLElement>('[data-inspector-dock]');
  if(dock){
    if(panels.sidebarHidden&&dock.contains(document.activeElement))app.querySelector<HTMLElement>('[data-action="ghost-mode"]')?.focus({preventScroll:true});
    dock.inert=panels.sidebarHidden;dock.setAttribute('aria-hidden',String(panels.sidebarHidden));
  }
  const actions = {ghost:'ghost-mode',canvas:'canvas-mode',edit:'edit-mode',plot:'open-plot'};
  for (const [mode, actionName] of Object.entries(actions)) {
    const button = app.querySelector<HTMLButtonElement>(`[data-action="${actionName}"]`);
    button?.setAttribute('aria-checked', String(panels.sidebarHidden ? mode==='ghost' : mode===panels.mode));
    button?.setAttribute('tabindex', (panels.sidebarHidden ? mode==='ghost' : mode===panels.mode) ? '0' : '-1');
    if (button) button.disabled = mode !== 'plot' && !!plotWorkspace && !plotWorkspace.canLeave || !plotWorkspace && (connection.busy || connection.plotter.connecting || mode !== 'plot' && connection.plotter.active);
  }
}
function syncConnectionSummary(): void {
  const status = app.querySelector<HTMLButtonElement>('[data-connection-status]');
  if (!status) return;
  status.textContent = `${connection.target === 'network' ? 'Network' : connection.target === 'machine' ? 'USB' : 'Plotter'} · ${connection.plotter.connecting || connection.busy ? 'Connecting…' : connection.plotter.connected ? 'Connected' : 'Not connected'}`;
  status.disabled = !!plotWorkspace && !plotWorkspace.canLeave || connection.locked;
}
function bindConnectionPanel(): void {
  const panel = app.querySelector<HTMLElement>('[data-ui="inspector"]');
  panel?.querySelector<HTMLSelectElement>('[data-plot-destination]')?.addEventListener('change', event => connection.select((event.target as HTMLSelectElement).value));
  panel?.querySelectorAll<HTMLButtonElement>('[data-plot-action]').forEach(button => button.addEventListener('click', () => { if (!plotWorkspace) void connection.run(button.dataset.plotAction!); }));
}
function renderCanvasConnection(): void {
  if (panels.mode !== 'canvas' || plotWorkspace) return;
  const panel = app.querySelector<HTMLElement>('[data-ui="inspector"]'); if (!panel) return;
  const section = panel.querySelector<HTMLElement>('[data-inspector-section="connection"]'); if (!section) return;
  rememberInspectorSections(); panels.capture(panel);
  const active = document.activeElement as HTMLElement | null;
  const focusAction = active?.dataset.plotAction;
  const focusDestination = active?.matches('[data-plot-destination]');
  const markup = document.createElement('div');
  markup.innerHTML = canvasInspectorMarkup(state, views(), inspectorSections, connection);
  section.innerHTML = markup.querySelector('[data-inspector-section="connection"]')!.innerHTML;
  // Live network updates must not replace unfinished Paper or Plotter edits.
  panel.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-setting]').forEach(input => { input.disabled = connection.locked; });
  bindConnectionPanel(); panels.restore(panel); syncWorkspaceMode();
  if (focusDestination) section.querySelector<HTMLElement>('[data-plot-destination]')?.focus({preventScroll:true});
  else if (focusAction) section.querySelector<HTMLElement>(`[data-plot-action="${focusAction}"]:not(:disabled)`)?.focus({preventScroll:true});
}
function switchWorkspaceMode(mode: WorkspaceMode, section?: 'paper'|'connection', hideSidebar=false): void {
  if (plotWorkspace && !plotWorkspace.canLeave || !plotWorkspace && (connection.busy || connection.plotter.connecting || connection.plotter.active && mode !== 'plot')) { queueMicrotask(syncWorkspaceMode); return; }
  if (canvasTextEditor && !canvasTextEditor.finish()) { queueMicrotask(syncWorkspaceMode); return; }
  const invalid = app.querySelector<HTMLInputElement>('[data-ui="inspector"] input[data-workspace-dirty]:invalid, [data-ui="inspector"] input[aria-invalid="true"]');
  if (invalid) { invalid.reportValidity(); queueMicrotask(syncWorkspaceMode); return; }
  gestures.finish(); finishNudge();
  panels.sidebarHidden=hideSidebar;
  const panel = app.querySelector<HTMLElement>('[data-ui="inspector"]')!;
  if (mode !== panels.mode) {
    rememberInspectorSections(); panels.capture(panel);
    if (plotWorkspace) plotWorkspace.destroy();
    panels.mode = mode;
    if (mode === 'plot') {
      clearTimeout(estimateTimer); statsJob?.cancel(); statsJob = undefined; statsRevision++; setFillTask();
      plotWorkspace = new PlotWorkspace(app, plotter, state, persist, () => { plotWorkspace = null; }, connection);
      // These controls are rendered by PlotWorkspace rather than the shell command binder.
      panel.addEventListener('click', plotPanelAction);
    } else {
      panel.removeEventListener('click', plotPanelAction);
      panel.innerHTML = mode === 'canvas' ? canvasInspectorMarkup(state, views(), inspectorSections, connection) : editInspectorMarkup({state,inspectorSections,editor:views()});
      bindWorkspaceCommands(panel, {theme:value=>theme.setPreference(value),action:name=>void action(name),tool:()=>{},setting:updateSetting});
      bindEditorEvents(panel); bindTypographyEvents(panel); bindConnectionPanel();
      refreshCanvas(); refreshInspector();
    }
    panels.restore(panel);
  }
  syncWorkspaceMode(); syncConnectionSummary();
  if(hideSidebar)overlays?.closeInspector();else overlays?.openInspector();
  if (section) {
    const detail = panel.querySelector<HTMLDetailsElement>(`[data-inspector-section="${section}"]`);
    if (detail) { detail.open = true; detail.querySelector<HTMLElement>('summary')?.focus({preventScroll:true}); detail.scrollIntoView({block:'nearest'}); }
  }
}
function plotPanelAction(event: Event): void {
  const button = (event.target as Element).closest<HTMLButtonElement>('[data-action]');
  if (button && !button.disabled) void action(button.dataset.action!);
}

function updateSetting(input: HTMLInputElement | HTMLSelectElement): void {
  const key = input.dataset.setting!;
  if (plotWorkspace || plotter.active) return;
  if (key === "paper" && input.value === "custom") { openCanvasSize(true); return; }
  if (connection.locked) return;
  if (input instanceof HTMLInputElement && !input.checkValidity()) { input.reportValidity(); return; }
  commit(() => {
    if (key === "paperColor") state.paperColor = restorePaperColor(input.value);
    else if (key === "paper") state.paper = PAPERS[Number(input.value)] ?? state.paper;
    else if (key === "returnToOrigin" && input instanceof HTMLInputElement) state.settings[key] = input.checked;
    else updateWorkspaceSetting(state.settings, key as keyof AppState['settings'], input, connection.plotter);
  });
}
function updateItem(input: HTMLInputElement, showError = true): void {
  const key = input.dataset.itemProp as keyof ArtworkItem;
  let numeric = 0;
  try { if (!["name", "stroke"].includes(key)) numeric = validNumber(input, key === "width" || key === "height"); }
  catch (error) { if (showError) toast((error as Error).message, true); return; }
  try {
    commitField(input, () => {
      const item = selected();
      if (!item) return;
      if (key === "name" || key === "stroke") (item as unknown as { [key: string]: string })[key] = input.value;
      else if (item.text && (key === 'width' || key === 'height')) resizeTextFrame(item, key === 'width' ? numeric : item.width, key === 'height' ? numeric : item.height);
      else if (["x", "y", "width", "height", "rotation"].includes(key)) (item as unknown as { [key: string]: number })[key] = numeric;
    });
  } catch (error) { if (showError) toast((error as Error).message, true); }
}

function clientToSvg(_svg: SVGSVGElement, clientX: number, clientY: number): Point {
  const point = viewport.fromClient(clientX, clientY);
  if (![point.x, point.y].every(Number.isFinite)) throw new Error('The artwork transform is unavailable.');
  return { x: point.x, y: point.y };
}
function pointerDown(event: PointerEvent): void {
  finishKeyboardResize();
  if (plotWorkspace || gestures.active) return;
  if (event.button !== 0) return;
  finishNudge();
  app.querySelector<HTMLElement>("#stage")?.focus({ preventScroll: true });
  try { beginPointerGesture(event); }
  catch (error) {
    gestures.finish();
    toast(error instanceof Error ? error.message : 'Could not start the gesture.', true);
  }
}
function beginPointerGesture(event: PointerEvent): void {
  const svg = app.querySelector<SVGSVGElement>("#paper")!;
  const target = event.target as Element;
  const control=target.closest<SVGElement>('[data-handle],[data-rotate]');
  const handle=control?nearestSelectionControl(event.clientX,event.clientY):undefined;
  const artwork = target.closest<SVGElement>("[data-item-id]");
  const start = clientToSvg(svg, event.clientX, event.clientY);
  if (handle?.hasAttribute("data-rotate") && selected()) return beginRotation(svg, event, start);
  if (state.tool === "draw") return beginDrawing(svg, event, start);
  const node = target.getAttribute("data-path-node");
  if (node) { beginNodeDrag(svg, event, node); return; }
  if (handle?.hasAttribute('data-handle') && selected()) return beginResize(svg, event, start, handle.dataset.handle!);
  const id = artwork?.dataset.itemId ?? target.getAttribute("data-hit-item-id");
  if (id) {
    const index = state.selectedId === id && selectedElement !== null && target.hasAttribute("data-element-index") ? Number(target.getAttribute("data-element-index")) : null;
    selectObject(id, index);
    beginDrag(svg, event, start);
  } else selectObject(null);
}
function selectionKey(): string { return `${state.selectedId}:${selectedElement ?? 'object'}`; }
/** Overlapping invisible hit areas choose the closest visual handle. */
function nearestSelectionControl(x: number, y: number): SVGElement | undefined {
  return [...selectionRoot().querySelectorAll<SVGElement>('.handle-hit,.rotation-hit')].map(node=>{
    const r=node.getBoundingClientRect();return {node,distance:Math.hypot(x-r.x-r.width/2,y-r.y-r.height/2),radius:r.width/2};
  }).filter(hit=>hit.distance<=hit.radius).sort((a,b)=>a.distance-b.distance)[0]?.node;
}
function showResizeDimensions(width: number, height: number, point: Pick<GestureSample,'clientX'|'clientY'>): void {
  const output=app.querySelector<HTMLOutputElement>('[data-resize-dimensions]'),host=app.querySelector<HTMLElement>('[data-ui="canvas-viewport"]');
  if(!output||!host)return;
  const bounds=host.getBoundingClientRect();output.hidden=false;output.textContent=`${Number(width.toFixed(2))} × ${Number(height.toFixed(2))} mm`;
  output.style.left=`${Math.max(8,Math.min(host.clientWidth-output.offsetWidth-8,point.clientX-bounds.x+16))}px`;
  output.style.top=`${Math.max(8,Math.min(host.clientHeight-output.offsetHeight-8,point.clientY-bounds.y+16))}px`;
}
function hideResizeDimensions(): void { const output=app.querySelector<HTMLElement>('[data-resize-dimensions]');if(output)output.hidden=true; }

function finishKeyboardResize(cancelled=false,rebuildInspector=true): void {
  const session=keyboardResize;if(!session)return;keyboardResize=undefined;
  const {item,preview,before,corner,interaction}=session;
  const focused=document.activeElement?.closest('[data-handle]');
  let changed=false;
  try { if(cancelled)preview.restore();else changed=preview.commit(); }
  catch(error){preview.restore();toast((error as Error).message,true);}
  interaction.finish(changed);gestureActive=false;hideResizeDimensions();
  if(changed){history.push(before);if(history.length>60)history.shift();future=[];duplication.clear();persist();}
  updateHit(item);refreshCanvas();
  if(rebuildInspector)refreshInspector();
  else {
    const bounds=elementBounds();
    app.querySelectorAll<HTMLInputElement>('[data-item-prop],[data-element-bounds],[data-text-size]').forEach(input=>{
      const value=input.hasAttribute('data-text-size')?item.height/item.viewBox[3]*1.4:input.dataset.elementBounds&&bounds?bounds[input.dataset.elementBounds as keyof typeof bounds]:item[input.dataset.itemProp as keyof ArtworkItem];
      if(typeof value==='number')input.value=String(Number(value.toFixed(3)));
    });
  }
  app.querySelector<HTMLButtonElement>('[data-action="undo"]')!.disabled=!history.length;
  app.querySelector<HTMLButtonElement>('[data-action="redo"]')!.disabled=!future.length;
  if(focused)selectionRoot().querySelector<SVGElement>(`.handle-hit[data-handle="${corner}"]`)?.focus({preventScroll:true});
}
function keyboardResizeKey(event: KeyboardEvent): void {
  let handle=(event.target as Element).closest<SVGElement>('.handle-hit[data-handle]');
  if(!handle||plotWorkspace||canvasTextEditor||event.isComposing||event.ctrlKey||event.metaKey)return;
  if(event.key==='Escape'||event.key==='Enter'){
    if(keyboardResize){event.preventDefault();event.stopPropagation();finishKeyboardResize(event.key==='Escape');}return;
  }
  const delta=({ArrowLeft:{x:-1,y:0},ArrowRight:{x:1,y:0},ArrowUp:{x:0,y:-1},ArrowDown:{x:0,y:1}} as Record<string,Point>)[event.key];
  if(!delta)return;event.preventDefault();event.stopPropagation();
  const corner=handle.dataset.handle!,item=selected(),svg=app.querySelector<SVGSVGElement>('#paper');if(!item||!svg)return;
  if(keyboardResize && keyboardResize.corner!==corner){
    finishKeyboardResize();handle=selectionRoot().querySelector<SVGElement>(`.handle-hit[data-handle="${corner}"]`)!;handle.focus({preventScroll:true});
  }
  if(!keyboardResize){
    gestures.finish();finishNudge();const r=handle.getBoundingClientRect(),start=viewport.fromClient(r.x+r.width/2,r.y+r.height/2);
    const preview=createResizePreview(svg,corner,start);if(!preview)return;
    keyboardResize={before:rememberSnapshot(),item,corner,start,delta:{x:0,y:0},rotation:liveElement()?0:item.rotation,preview,interaction:fillPreview.beginInteraction(svg,item,preview.source,true)};
    gestureActive=true;statsJob?.cancel();statsRevision++;clearTimeout(estimateTimer);setFillTask();
  }
  const session=keyboardResize,step=event.shiftKey?1:.1,angle=session.rotation*Math.PI/180;
  session.delta.x+=delta.x*step;session.delta.y+=delta.y*step;
  const point=viewport.toViewport(worldPoint(session.start.x+Math.cos(angle)*session.delta.x-Math.sin(angle)*session.delta.y,session.start.y+Math.sin(angle)*session.delta.x+Math.cos(angle)*session.delta.y));
  const bounds=app.querySelector<HTMLElement>('#stage')!.getBoundingClientRect();
  try { session.preview.move({clientX:bounds.x+point.x,clientY:bounds.y+point.y,altKey:event.altKey,shiftKey:false},session.interaction.generated.map(previewOperation)); }
  catch(error){finishKeyboardResize(true);toast((error as Error).message,true);}
}
function selectionPose(): SelectionPose | undefined {
  const item = selected(); if (!item) return;
  const bounds = elementBounds(), element = liveElement();
  return bounds && element ? { center: { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }, rotation: Math.atan2(elementMatrix(element).b, elementMatrix(element).a) * 180 / Math.PI, wrapped: true }
    : { center: { x: item.x + item.width / 2, y: item.y + item.height / 2 }, rotation: item.rotation };
}
function updateRepeat(rotationOnly = false): void { const pose = selectionPose(); if (pose) duplication.update(selectionKey(), pose, rotationOnly); }
interface ArtworkGesture {
  source?: SVGGraphicsElement;
  move(sample: GestureSample, generated: ((operation: DOMMatrix) => void)[]): void;
  restore(): void;
  commit(): boolean;
  onSample?(sample: GestureSample): void;
}
/** Capture affine conversion and source attributes once; never serialize on a frame. */
function previewOperation(element: SVGGraphicsElement): (operation: DOMMatrix) => void {
  const parent = elementMatrix(element.parentNode as SVGGraphicsElement), inverse = parent.inverse();
  if (![inverse.a, inverse.b, inverse.c, inverse.d, inverse.e, inverse.f].every(Number.isFinite)) throw new Error('This element has a collapsed transform.');
  const attribute = element.getAttribute('transform'), local = element.transform.baseVal.consolidate()?.matrix;
  const original = new DOMMatrix(local ? [local.a, local.b, local.c, local.d, local.e, local.f] : undefined);
  return operation => {
    if (operation.isIdentity) { if (attribute === null) element.removeAttribute('transform'); else element.setAttribute('transform', attribute); }
    else element.setAttribute('transform', matrixData(inverse.multiply(operation).multiply(parent).multiply(original)));
  };
}
function attribute(element: Element, name: string, value: string): void { if (element.getAttribute(name) !== value) element.setAttribute(name, value); }
function previewOverlay(svg: SVGSVGElement) {
  const box = selectionRoot().querySelector<SVGGElement>('.selection-ui:not(.node-ui)')!, rect = box.querySelector('rect')!;
  const handles = [...box.querySelectorAll<SVGCircleElement>('[data-handle]')];
  const connector = box.querySelector('.rotation-connector'), rotation = [...box.querySelectorAll<SVGCircleElement>('.rotation-hit,.rotation-knob')];
  const nodeUi = selectionRoot().querySelector<SVGGElement>('.node-ui');
  const hit = svg.querySelector<SVGRectElement>(`[data-hit-item-id="${state.selectedId}"]`), hitAttributes = hit ? [...hit.attributes].map(attr => [attr.name, attr.value] as const) : [];
  const position = (x: number, y: number, width: number, height: number) => {
    attribute(rect, 'x', String(x)); attribute(rect, 'y', String(y)); attribute(rect, 'width', String(width)); attribute(rect, 'height', String(height));
    for (const handle of handles) { const point=handlePosition(handle.dataset.handle!); attribute(handle, 'cx', String(x + point.x*width)); attribute(handle, 'cy', String(y + point.y*height)); }
    const cy = y - (matchMedia('(pointer:coarse), (max-width:639px)').matches?38:26) / handleScale(); if (connector) attribute(connector, 'd', `M${x + width / 2} ${y}V${cy}`);
    for (const handle of rotation) { attribute(handle, 'cx', String(x + width / 2)); attribute(handle, 'cy', String(cy)); }
  };
  return {
    restoreHit() { if (hit) for (const [name, value] of hitAttributes) attribute(hit, name, value); },
    whole(item: ArtworkItem) { attribute(hit!, 'transform', itemTransform(item)); attribute(box, 'transform', `translate(${item.x} ${item.y}) rotate(${item.rotation} ${item.width / 2} ${item.height / 2})`); position(0, 0, item.width, item.height); },
    element(element: SVGGraphicsElement, operation?: DOMMatrix) {
      box.removeAttribute('transform'); const bounds = graphicsBounds(element); position(bounds.x, bounds.y, bounds.width, bounds.height);
      if (hit) { attribute(hit, 'transform', ''); for (const name of ['x', 'y', 'width', 'height'] as const) attribute(hit, name, String(bounds[name])); }
      if (nodeUi && operation) attribute(nodeUi, 'transform', matrixData(operation));
    },
    nodes(commands: ReturnType<typeof parsePath>, element: SVGGraphicsElement) {
      if (!nodeUi) return;
      const matrix = elementMatrix(element), world = (x: number, y: number) => new DOMPoint(x, y).matrixTransform(matrix);
      for (const handle of nodeUi.querySelectorAll<SVGGraphicsElement>('[data-path-node]')) {
        const [command, pair] = handle.dataset.pathNode!.split(':').map(Number), cmd = commands[command!]!;
        const p = world(cmd.values[pair!]!, cmd.values[pair! + 1]!);
        if (handle.localName === 'circle') { attribute(handle, 'cx', String(p.x)); attribute(handle, 'cy', String(p.y)); }
        else { attribute(handle, 'x', String(p.x - 4 / handleScale())); attribute(handle, 'y', String(p.y - 4 / handleScale())); }
      }
      const lines = [...nodeUi.querySelectorAll<SVGPathElement>('.node-tangent')]; let index = 0, previous = { x: 0, y: 0 }, subpath = previous;
      for (const command of commands) {
        if (command.type === 'C' || command.type === 'Q') {
          const from = world(previous.x, previous.y), control = world(command.values[0]!, command.values[1]!), end = world(command.values.at(-2)!, command.values.at(-1)!);
          const last = command.type === 'C' ? world(command.values[2]!, command.values[3]!) : control;
          attribute(lines[index++]!, 'd', `M${from.x} ${from.y}L${control.x} ${control.y} M${end.x} ${end.y}L${last.x} ${last.y}`);
        }
        previous = command.type === 'Z' ? subpath : { x: command.values.at(-2)!, y: command.values.at(-1)! }; if (command.type === 'M') subpath = previous;
      }
      this.element(element);
    }
  };
}
function updateHit(item: ArtworkItem): void {
  const layer = app.querySelector('.editor-hit-layer')!;
  let hit = [...layer.querySelectorAll<SVGRectElement>('[data-hit-item-id]')].find(hit => hit.dataset.hitItemId === item.id);
  if (!hit) { hit = document.createElementNS('http://www.w3.org/2000/svg', 'rect'); hit.dataset.hitItemId = item.id; layer.append(hit); }
  attribute(hit, 'transform', itemTransform(item)); attribute(hit, 'x', String(item.viewBox[0])); attribute(hit, 'y', String(item.viewBox[1])); attribute(hit, 'width', String(item.viewBox[2])); attribute(hit, 'height', String(item.viewBox[3]));
}
function gesture(svg: SVGSVGElement, event: PointerEvent, preview: ArtworkGesture, kind = 'edit', completed?: () => void): void {
  const item = selected(); if (!item) return;
  fieldEditInput = null;
  const before = rememberSnapshot(), originalElement = selectedElement, originalNodes = editNodes, originalNode = selectedNode;
  let last: GestureSample | undefined, interaction: ReturnType<FillPreview['beginInteraction']> | undefined;
  let generated: ((operation: DOMMatrix) => void)[] = [];
  gestures.start(svg, event, {
    // Unexpected interruption saves the last valid preview; only Escape cancels
    // artwork. Keep viewport cancellation separate in beginPan().
    cancelOnInterrupt: false, animationFrame: true, onSample: preview.onSample,
    snapshot: () => ({ sample: last, camera: structuredClone(viewport.camera) }),
    restore: snapshot => {
      viewport.set(snapshot.camera);
      if (snapshot.sample) { preview.move(snapshot.sample, generated); last = snapshot.sample; }
      else { preview.restore(); last = undefined; }
    },
    onFrame: (sample, elapsed) => viewport.edgePan(sample.clientX, sample.clientY, elapsed, kind==='resize'),
    onStart: () => {
      gestureActive = true; interaction = fillPreview.beginInteraction(svg, item, preview.source, kind === 'resize' || kind === 'edit');
      generated = preview.source ? interaction.generated.map(previewOperation) : [];
      statsJob?.cancel(); statsRevision++; clearTimeout(estimateTimer); setFillTask();
    },
    onMove: sample => { previewScreenMatrix = svg.getScreenCTM()!; try { preview.move(sample, generated); last = { ...sample }; } finally { previewScreenMatrix = undefined; } },
    onFinish: (reason, redraw) => {
      const moving = gestureActive; gestureActive = false;if(kind==='resize')hideResizeDimensions();
      let changed = false;
      // On a preview error the controller has restored the last good sample.
      if (reason !== 'escape' && reason !== 'cancel') {
        try { changed = !!last && preview.commit(); }
        catch (error) {
          preview.restore(); Object.assign(item, structuredClone(before.items.find(source => source.id === item.id)!));
          state.items = state.items.filter(source => before.items.some(original => original.id === source.id)); state.selectedId = before.selectedId;
          selectedElement = originalElement; editNodes = originalNodes; selectedNode = originalNode;
          interaction?.finish(false); refreshSelectionUI(); refreshFills(svg); refreshInspector(); throw error;
        }
      }
      else { state.selectedId = before.selectedId; selectedElement = originalElement; editNodes = originalNodes; selectedNode = originalNode; }
      interaction?.finish(changed);
      if (changed) {
        history.push(before); if (history.length > 60) history.shift(); future = []; persist();
        if (kind === 'resize' || kind === 'edit') duplication.clear(); else { completed?.(); updateRepeat(kind === 'rotate'); }
        const active = selected()!; updateHit(item); updateHit(active);
        const group = app.querySelector<SVGGElement>(`[data-item-id="${active.id}"]`)!;
        elements(group).forEach((element, index) => attribute(element, 'data-element-index', String(index)));
      }
      if (redraw && (moving || changed)) {
        refreshSelectionUI(); refreshFills(svg); refreshInspector();
        app.querySelector<HTMLButtonElement>('[data-action="undo"]')!.disabled = !history.length;
        app.querySelector<HTMLButtonElement>('[data-action="redo"]')!.disabled = !future.length;
        const count = app.querySelector('[data-object-count]'); if (count) count.textContent = `${state.items.length} object${state.items.length === 1 ? '' : 's'}`;
      }
      if (restoredOutlineUpgradePending) queueMicrotask(upgradeRestoredOutlines);
    },
    onError: error => toast(error instanceof Error ? error.message : 'Could not finish the gesture.', true)
  });
}
/** Capture page conversion once; every sample applies it to the original source. */
function sourceElementOperation(element: SVGGraphicsElement): (item: ArtworkItem, index: number, operation: DOMMatrix) => void {
  const parent = elementMatrix(element.parentNode as SVGGraphicsElement), inverse = parent.inverse();
  if (![inverse.a, inverse.b, inverse.c, inverse.d, inverse.e, inverse.f].every(Number.isFinite)) throw new Error('This element has a collapsed transform.');
  const local = element.transform.baseVal.consolidate()?.matrix;
  const original = new DOMMatrix(local ? [local.a, local.b, local.c, local.d, local.e, local.f] : undefined);
  return (item, index, operation) => { if (!operation.isIdentity) editElement(item, index, source => source.setAttribute('transform', matrixData(inverse.multiply(operation).multiply(parent).multiply(original)))); };
}
function beginDrag(svg: SVGSVGElement, event: PointerEvent, start: Point): void {
  const item = selected(); if (!item) return;
  const origin = structuredClone(item), index = selectedElement, element = liveElement();
  const group = app.querySelector<SVGGElement>(`[data-item-id="${item.id}"]`)!;
  const sourceTransform = element ? previewOperation(element) : null, overlay = previewOverlay(svg), sourcePose = selectionPose()!;
  const copyId = `item-${crypto.randomUUID()}`, originalTransform = group.getAttribute('transform')!;
  let copy: ArtworkItem | undefined, copyGroup: SVGGElement | undefined, copyElement: SVGGraphicsElement | undefined;
  let copyTransform: ((operation: DOMMatrix) => void) | undefined, copyGenerated: SVGGElement[] = [], copyGeneratedTransforms: ((operation: DOMMatrix) => void)[] = [];
  let copying = false, delta = { x: 0, y: 0 };
  const restoreSource = (generated: ((operation: DOMMatrix) => void)[]) => {
    if (sourceTransform) sourceTransform(new DOMMatrix()); else attribute(group, 'transform', originalTransform);
    generated.forEach(transform => transform(new DOMMatrix()));
  };
  const removeCopy = () => { copyGroup?.remove(); copyElement?.remove(); copyGenerated.forEach(node => node.remove()); };
  const createCopy = () => {
    if (index === null) {
      if (!copyGroup) { copy = { ...structuredClone(origin), id: copyId, name: origin.name + ' copy', markup: clonedMarkup(origin.markup, copyId) }; copyGroup = group.cloneNode(true) as SVGGElement; adoptFillPreviewClone(group, copyGroup); copyGroup.dataset.itemId = copyId; remapSvgIds(copyGroup, copyId); }
      if (!copyGroup.isConnected) group.parentNode!.appendChild(copyGroup);
    } else {
      if (!copyElement) { copyElement = element!.cloneNode(true) as SVGGraphicsElement; adoptFillPreviewClone(element!, copyElement); remapSvgIds(copyElement, copyId); copyElement.setAttribute('data-plot-it-id', copyId); }
      if (!copyElement.isConnected) element!.after(copyElement);
      if (!copyTransform) copyTransform = previewOperation(copyElement);
      if (!copyGenerated.length) {
        const key = element!.getAttribute('data-fill-path-key');
        copyGenerated = [...group.querySelectorAll<SVGGElement>('[data-generated-fill]')].filter(node => node.dataset.fillPathKey === key).map(node => node.cloneNode(true) as SVGGElement);
        copyGenerated.forEach(node => { node.dataset.fillPathKey = `preview-${copyId}`; });
      }
      let anchor: Element = copyElement; for (const node of copyGenerated) { anchor.after(node); anchor = node; }
      if (!copyGeneratedTransforms.length) copyGeneratedTransforms = copyGenerated.map(previewOperation);
    }
  };
  gesture(svg, event, {
    source: element,
    move: (move, generated) => {
      const point = clientToSvg(svg, move.clientX, move.clientY); delta = constrainedDelta({ x: point.x - start.x, y: point.y - start.y }, move.shiftKey);
      const operation = new DOMMatrix().translate(delta.x, delta.y);
      if (move.altKey !== copying) { restoreSource(generated); copying = move.altKey; if (copying) createCopy(); else removeCopy(); }
      if (copying) {
        if (copyGroup) { copy!.x = origin.x + delta.x; copy!.y = origin.y + delta.y; attribute(copyGroup, 'transform', itemTransform(copy!)); overlay.whole(copy!); }
        else { copyTransform!(operation); copyGeneratedTransforms.forEach(transform => transform(operation)); overlay.element(copyElement!, operation); }
      } else if (sourceTransform) { sourceTransform(operation); generated.forEach(transform => transform(operation)); overlay.element(element!, operation); }
      else { const view = { ...origin, x: origin.x + delta.x, y: origin.y + delta.y }; attribute(group, 'transform', itemTransform(view)); overlay.whole(view); }
      if (group.classList.contains('is-selected') === copying) group.classList.toggle('is-selected', !copying);
      if (copyGroup && copyGroup.classList.contains('is-selected') !== copying) copyGroup.classList.toggle('is-selected', copying);
    },
    restore: () => { overlay.restoreHit(); removeCopy(); if (sourceTransform) sourceTransform(new DOMMatrix()); else attribute(group, 'transform', originalTransform); group.classList.add('is-selected'); },
    commit: () => {
      if (!copying && delta.x === 0 && delta.y === 0) return false;
      if (index === null) {
        if (copying) { state.items.push(copy!); state.selectedId = copyId; }
        else { item.x = origin.x + delta.x; item.y = origin.y + delta.y; }
      } else {
        const live = copying ? copyElement! : element!, transform = live.getAttribute('transform');
        const applyTransform = (source: SVGGraphicsElement) => { if (transform === null) source.removeAttribute('transform'); else source.setAttribute('transform', transform); };
        if (copying) {
          const clone = cloneSvgElement(origin.markup, index, copyId, applyTransform);
          item.markup = clone.markup; selectedElement = clone.index; app.querySelector('.element-list-section')?.remove();
        } else editElement(item, index, applyTransform);
      }
      if (copying) { editNodes = false; selectedNode = null; } return true;
    }
  }, 'move', () => { if (copying) duplication.start(selectionKey(), sourcePose, selectionPose()!); });
}
function duplicateSelection(): void {
  const item = selected(), pose = selectionPose(); if (!item || !pose) return;
  const step = duplication.next(selectionKey()), element = liveElement(), index = selectedElement;
  const transform = element ? sourceElementOperation(element) : null;
  commit(() => {
    const id = `item-${crypto.randomUUID()}`;
    if (index === null) {
      const copy = structuredClone(item); copy.id = id; copy.name += ' copy'; copy.markup = clonedMarkup(copy.markup, id);
      copy.x += step.x; copy.y += step.y; copy.rotation += step.rotation;
      state.items.push(copy); state.selectedId = id;
    } else {
      const clone = cloneSvgElement(item.markup, index, id); item.markup = clone.markup; selectedElement = clone.index;
      const center = pose.center;
      transform!(item, clone.index, new DOMMatrix().translate(step.x, step.y).translate(center.x, center.y).rotate(step.rotation).translate(-center.x, -center.y));
    }
    editNodes = false; selectedNode = null;
  }, true);
  duplication.start(selectionKey(), pose, selectionPose()!, step);
}
function rotateSelection(degrees: number): void {
  const pose = selectionPose(), item = selected(), element = liveElement(); if (!pose || !item) return;
  const transform = element ? elementTransformer(element) : null;
  commit(() => {
    if (transform) transform(new DOMMatrix().translate(pose.center.x, pose.center.y).rotate(degrees).translate(-pose.center.x, -pose.center.y));
    else item.rotation += degrees;
  }, true);
  updateRepeat(true);
}
function beginRotation(svg: SVGSVGElement, event: PointerEvent, start: Point): void {
  const item = selected(), pose = selectionPose(); if (!item || !pose) return;
  const element = liveElement(), transform = element ? previewOperation(element) : null, index = selectedElement;
  const origin = { ...item }, group = app.querySelector<SVGGElement>(`[data-item-id="${item.id}"]`)!, original = group.getAttribute('transform')!, overlay = previewOverlay(svg);
  let previous = Math.atan2(start.y - pose.center.y, start.x - pose.center.x) * 180 / Math.PI, angle = 0, rotation = pose.rotation;
  gesture(svg, event, {
    source: element,
    onSample: sample => {
      const point = viewport.fromClient(sample.clientX, sample.clientY), dx = point.x - pose.center.x, dy = point.y - pose.center.y;
      if (Math.hypot(dx, dy) < .0001) return; const next = Math.atan2(dy, dx) * 180 / Math.PI; angle += angleStep(previous, next); previous = next;
    },
    move: (sample, generated) => {
      rotation = snappedAngle(pose.rotation + angle, sample.shiftKey); const delta = rotation - pose.rotation;
      const operation = new DOMMatrix().translate(pose.center.x, pose.center.y).rotate(delta).translate(-pose.center.x, -pose.center.y);
      if (transform) { transform(operation); generated.forEach(apply => apply(operation)); overlay.element(element!, operation); }
      else { const view = { ...origin, rotation: origin.rotation + delta }; attribute(group, 'transform', itemTransform(view)); overlay.whole(view); }
    },
    restore: () => { overlay.restoreHit(); if (transform) transform(new DOMMatrix()); else attribute(group, 'transform', original); },
    commit: () => {
      if (rotation === pose.rotation) return false;
      if (element) editElement(item, index!, source => source.setAttribute('transform', element.getAttribute('transform')!)); else item.rotation = origin.rotation + rotation - pose.rotation;
      return true;
    }
  }, 'rotate');
}
function beginResize(svg: SVGSVGElement, event: PointerEvent, start: Point, corner: string): void {
  const preview=createResizePreview(svg,corner,start);if(preview)gesture(svg,event,preview,'resize');
}
function createResizePreview(svg: SVGSVGElement, corner: string, start: Point): ArtworkGesture | undefined {
  const item = selected(); if (!item) return;
  const origin = { ...item }, element = liveElement(), bounds = elementBounds(), index = selectedElement;
  const transform = element ? previewOperation(element) : null, group = app.querySelector<SVGGElement>(`[data-item-id="${item.id}"]`)!, original = group.getAttribute('transform')!, overlay = previewOverlay(svg);
  let view = origin, operation = new DOMMatrix();
  const originalContent = group.innerHTML;
  return {
    source: element,
    move: sample => {
      const point = clientToSvg(svg, sample.clientX, sample.clientY), delta = { x: point.x - start.x, y: point.y - start.y };
      if (transform && bounds) {
        const west = corner.includes('w'), north = corner.includes('n'), { width, height } = resizedDimensions(bounds, corner, delta, sample.shiftKey, sample.altKey);
        const anchor = { x: bounds.x + (sample.altKey || !/[ew]/.test(corner) ? bounds.width / 2 : west ? bounds.width : 0), y: bounds.y + (sample.altKey || !/[ns]/.test(corner) ? bounds.height / 2 : north ? bounds.height : 0) };
        operation = new DOMMatrix().translate(anchor.x, anchor.y).scale(width / Math.max(bounds.width, .0001), height / Math.max(bounds.height, .0001)).translate(-anchor.x, -anchor.y);
        transform(operation); overlay.element(element!);
      } else {
        // Text uses Option/Alt for explicit scaling; other artwork keeps centered resizing.
        const dimensions = resizedItem(origin, corner, delta, sample.shiftKey, !origin.text && sample.altKey);
        view = { ...origin, ...dimensions };
        if (origin.text && !sample.altKey) {
          const reflowed = { ...origin };
          resizeTextFrame(reflowed, dimensions.width, dimensions.height);
          view = { ...reflowed, ...anchoredItemDimensions(origin, corner, reflowed.width, reflowed.height) };
        }
        if (origin.text) group.innerHTML = view.markup;
        attribute(group, 'transform', itemTransform(view)); overlay.whole(view);
      }
      const dimensions=element?graphicsBounds(element):view;showResizeDimensions(dimensions.width,dimensions.height,sample);
    },
    restore: () => { hideResizeDimensions(); overlay.restoreHit(); if (transform) transform(new DOMMatrix()); else { attribute(group, 'transform', original); if (origin.text) group.innerHTML = originalContent; } },
    commit: () => {
      hideResizeDimensions();
      if (element) { if (operation.isIdentity) return false; editElement(item, index!, source => source.setAttribute('transform', element.getAttribute('transform')!)); }
      else { if (view.x === origin.x && view.y === origin.y && view.width === origin.width && view.height === origin.height && view.markup === origin.markup) return false; Object.assign(item, { x: view.x, y: view.y, width: view.width, height: view.height, markup: view.markup, viewBox: view.viewBox, text: view.text }); }
      return true;
    }
  };
}
function beginDrawing(svg: SVGSVGElement, event: PointerEvent, start: Point): void {
  const points = [start]; svg.setPointerCapture(event.pointerId);
  svg.onpointermove = (move) => { const point = clientToSvg(svg, move.clientX, move.clientY); if (Math.hypot(point.x - points.at(-1)!.x, point.y - points.at(-1)!.y) > .4) points.push(point); app.querySelector<SVGPathElement>("#draft-path")?.setAttribute("d", points.map((p, i) => `${i ? "L" : "M"}${p.x},${p.y}`).join(" ")); };
  svg.onpointerup = () => { svg.onpointermove = null; svg.onpointerup = null; svg.onpointercancel = null; if (points.length > 1) commit(() => { const item = freehandItem(points); state.items.push(item); state.selectedId = item.id; selectedElement = null; state.tool = "select"; }); else render(); };
  svg.onpointercancel = () => { svg.onpointermove = null; svg.onpointerup = null; svg.onpointercancel = null; render(); };
}
function updateCanvasOnly(): void {
  const item = selected(); if (!item) return;
  app.querySelector<SVGGElement>(`[data-item-id="${item.id}"]`)?.setAttribute("transform", itemTransform(item));
}

function liveElement(): SVGGraphicsElement | undefined {
  if (selectedElement === null) return undefined;
  const group = app.querySelector<SVGGElement>(`[data-item-id="${state.selectedId}"]`);
  return group ? elements(group)[selectedElement] : undefined;
}
function elementMatrix(element: SVGGraphicsElement): DOMMatrix {
  return elementToWorldMatrix(app.querySelector<SVGSVGElement>('#paper')!, element, previewScreenMatrix);
}

function elementBounds(): { x: number; y: number; width: number; height: number } | null {
  const element = liveElement(); if (!element) return null;
  return graphicsBounds(element);
}
function graphicsBounds(element: SVGGraphicsElement): {x:number;y:number;width:number;height:number} {
  const box = element.getBBox(), matrix = elementMatrix(element);
  const points = [[box.x, box.y], [box.x + box.width, box.y], [box.x, box.y + box.height], [box.x + box.width, box.y + box.height]].map(([x, y]) => new DOMPoint(x, y).matrixTransform(matrix));
  const x = Math.min(...points.map((p) => p.x)), y = Math.min(...points.map((p) => p.y));
  return { x, y, width: Math.max(...points.map((p) => p.x)) - x, height: Math.max(...points.map((p) => p.y)) - y };
}
function matrixData(matrix: DOMMatrix): string { return `matrix(${[matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f].join(" ")})`; }
/** Apply a page-space operation while preserving all imported ancestor transforms. */
function elementTransformer(element: SVGGraphicsElement): (operation: DOMMatrix) => void {
  const item = selected()!, index = selectedElement!;
  const originalMarkup = item.markup, originalTransform = element.getAttribute('transform');
  const parent = elementMatrix(element.parentNode as SVGGraphicsElement);
  const inverse = parent.inverse();
  if (![inverse.a, inverse.b, inverse.c, inverse.d, inverse.e, inverse.f].every(Number.isFinite)) throw new Error("This element has a collapsed transform. Edit its SVG geometry instead.");
  const local = element.transform.baseVal.consolidate()?.matrix;
  const original = new DOMMatrix(local ? [local.a, local.b, local.c, local.d, local.e, local.f] : undefined);
  return (operation) => {
    if (operation.isIdentity) {
      if (originalTransform === null) element.removeAttribute('transform');
      else element.setAttribute('transform', originalTransform);
      item.markup = originalMarkup;
      return;
    }
    const transform = matrixData(inverse.multiply(operation).multiply(parent).multiply(original));
    element.setAttribute("transform", transform);
    editElement(item, index, (source) => source.setAttribute("transform", transform));
  };
}
function updateElementBounds(input: HTMLInputElement | HTMLTextAreaElement): void {
  const element = liveElement(), bounds = elementBounds(); if (!element || !bounds) return;
  const key = input.dataset.elementBounds!, value = validNumber(input, key === "width" || key === "height");
  const transform = elementTransformer(element);
  if ((key === "width" && bounds.width <= 0) || (key === "height" && bounds.height <= 0)) throw new Error("A zero-length axis cannot be resized. Edit its geometry instead.");
  commitField(input, () => transform(key === "x" || key === "y"
    ? new DOMMatrix().translate(key === "x" ? value - bounds.x : 0, key === "y" ? value - bounds.y : 0)
    : new DOMMatrix().translate(bounds.x, bounds.y).scale(key === "width" ? value / bounds.width : 1, key === "height" ? value / bounds.height : 1).translate(-bounds.x, -bounds.y)));
}
function refreshCanvas(): void {
  if (plotWorkspace) return;
  const svg = app.querySelector<SVGSVGElement>("#paper"), layer = app.querySelector<SVGGElement>("#artwork-layer"); if (!svg || !layer) return;
  svg.querySelectorAll(".selection-ui,.editor-hit-layer").forEach((node) => node.remove());
  layer.querySelectorAll<SVGGElement>("[data-item-id]").forEach((group) => {
    group.classList.toggle("is-selected", group.dataset.itemId === state.selectedId);
    elements(group).forEach((element, index) => element.setAttribute("data-element-index", String(index)));
  });
  layer.insertAdjacentHTML("beforebegin", `<g class="editor-hit-layer">${state.items.map((item) => `<rect data-hit-item-id="${item.id}" transform="${itemTransform(item)}" x="${item.viewBox[0]}" y="${item.viewBox[1]}" width="${item.viewBox[2]}" height="${item.viewBox[3]}"/>`).join("")}</g>`);
  refreshFills(svg);
  refreshSelectionUI();
}
function refreshFills(svg: SVGSVGElement): void {
  const previewItems=canvasTextDraftItem?[...state.items,canvasTextDraftItem]:state.items;
  const nextFillKey=fillDocumentKey(previewItems);
  if (nextFillKey!==canvasFillKey) {
    canvasFillKey=nextFillKey; statsJob?.cancel(); statsJob=undefined; statsRevision++;
    clearTimeout(estimateTimer); setFillTask(); fillStats='';
  }
  if (!gestureActive) fillPreview.update(svg,previewItems,(status,error=false)=>{
    fillStatus=status;fillError=error;updateFillMessage();
    if(!plotWorkspace&&status!=='Generating fill…'&&!error&&state.items.some(item=>{const group=[...svg.querySelectorAll<SVGGElement>('#artwork-layer > [data-item-id]')].find(group=>group.dataset.itemId===item.id);return group&&hasActiveFill(item,group);})) {
      const key=JSON.stringify([fillDocumentKey(state.items),state.paper,state.settings,state.pens]);
      if(key!==estimatedKey||!fillStats) {
        clearTimeout(estimateTimer);
        estimateTimer=setTimeout(()=>{if(svg===app.querySelector('#paper')) void updateFillStatistics(svg,key);},200);
      }
    }
  },setFillTask);
}
function refreshSelectionUI(): void {
  const svg = selectionRoot(); if (!svg) return;
  svg.querySelectorAll('.selection-ui').forEach(node=>node.remove());
  const fit = app.querySelector<HTMLButtonElement>('[data-action="zoom-selection"]'); if (fit) fit.disabled = !selected();
  const item = selected(); if (!item) return;
  const bounds = elementBounds();
  const box = bounds ? selectionBox(bounds, handleScale(), editNodes) : selectionMarkup(item);
  svg.insertAdjacentHTML("beforeend", box);
  const element = liveElement();
  if (editNodes && element?.localName === "path") {
    try {
      const commands = parsePath(element.getAttribute("d") ?? ""), matrix = elementMatrix(element);
      const world = (x: number, y: number) => new DOMPoint(x, y).matrixTransform(matrix);
      let previous = { x: 0, y: 0 }, subpath = previous;
      const lines: string[] = [];
      for (const command of commands) {
        if (command.type === "C" || command.type === "Q") {
          const from = world(previous.x, previous.y), control = world(command.values[0]!, command.values[1]!);
          const end = world(command.values.at(-2)!, command.values.at(-1)!);
          const lastControl = command.type === "C" ? world(command.values[2]!, command.values[3]!) : control;
          lines.push(`<path class="node-tangent" d="M${from.x} ${from.y}L${control.x} ${control.y} M${end.x} ${end.y}L${lastControl.x} ${lastControl.y}"/>`);
        }
        if (command.type === "Z") previous = subpath;
        else previous = { x: command.values.at(-2)!, y: command.values.at(-1)! };
        if (command.type === "M") subpath = previous;
      }
      const nodes = pathNodes(commands).map((node) => {
        const point = world(node.point.x, node.point.y), key = `${node.command}:${node.pair}`;
        const active = selectedNode?.command === node.command && selectedNode.pair === node.pair;
        return node.control ? `<circle class="path-node control ${active ? "active" : ""}" data-path-node="${key}" cx="${point.x}" cy="${point.y}" r="${4 / handleScale()}"/>` : `<rect class="path-node ${active ? "active" : ""}" data-path-node="${key}" x="${point.x - 4 / handleScale()}" y="${point.y - 4 / handleScale()}" width="${8 / handleScale()}" height="${8 / handleScale()}"/>`;
      });
      svg.insertAdjacentHTML("beforeend", `<g class="selection-ui node-ui">${lines.join("")}${nodes.join("")}</g>`);
    } catch { /* Invalid legacy paths can still be repaired in the path-data field. */ }
  }
}
function beginNodeDrag(svg: SVGSVGElement, event: PointerEvent, key: string): void {
  const element = liveElement(), item = selected(); if (!element || !item) return;
  const [command, pair] = key.split(":").map(Number);
  selectedNode = { command: command!, pair: pair! }; refreshInspector(); refreshSelectionUI();
  const inverse = elementMatrix(element).inverse(), index = selectedElement!;
  const originalD = element.getAttribute('d') ?? '';
  const original = parsePath(originalD), normalizedOriginal = pathData(original);
  const pageStart = clientToSvg(svg, event.clientX, event.clientY);
  const start = new DOMPoint(pageStart.x, pageStart.y).matrixTransform(inverse);
  const anchor = { x: original[command!]!.values[pair!]!, y: original[command!]!.values[pair! + 1]! };
  const overlay = previewOverlay(svg); let edited = originalD, commands = original;
  gesture(svg, event, {
    source: element,
    move: move => {
      const page = clientToSvg(svg, move.clientX, move.clientY), point = new DOMPoint(page.x, page.y).matrixTransform(inverse);
      if (![point.x, point.y, start.x, start.y].every(Number.isFinite)) throw new Error('The node transform is unavailable.');
      commands = structuredClone(original); movePathNode(commands, command!, pair!, { x: anchor.x + point.x - start.x, y: anchor.y + point.y - start.y });
      const d = pathData(commands); edited = d === normalizedOriginal ? originalD : d; attribute(element, 'd', edited); overlay.nodes(commands, element);
    },
    restore: () => { overlay.restoreHit(); attribute(element, 'd', originalD); },
    commit: () => { if (edited === originalD) return false; editElement(item, index, source => source.setAttribute('d', edited)); return true; }
  });
}
function updateNode(input: HTMLInputElement | HTMLTextAreaElement): void {
  const item = selected(), element = liveElement(); if (!item || !element || !selectedNode) return;
  const commands = parsePath(element.getAttribute("d") ?? "");
  const command = commands[selectedNode.command]!;
  const matrix = elementMatrix(element);
  const point = new DOMPoint(command.values[selectedNode.pair], command.values[selectedNode.pair + 1]).matrixTransform(matrix);
  point[input.dataset.nodeAxis as "x" | "y"] = validNumber(input);
  movePathNode(commands, selectedNode.command, selectedNode.pair, point.matrixTransform(matrix.inverse()));
  commitField(input, () => editElement(item, selectedElement!, (source) => source.setAttribute("d", pathData(commands))));
}

async function importFile(event: Event): Promise<void> { const file = (event.target as HTMLInputElement).files?.[0]; if (file) await addSvgFile(file); }
function copyArtwork(event?: ClipboardEvent): void {
  const item = selected(), svg = app.querySelector<SVGSVGElement>('#paper'); if (!item || !svg || plotWorkspace) return;
  try {
    finishNudge(); gestures.finish();
    const index = selectedElement, original = JSON.stringify(item), bounds = (index === null ? itemWorldBounds(item) : elementBounds())!;
    const snapshot = captureClipboardArtwork(svg, item, index, bounds);
    // Native copy remains a useful text-SVG fallback if async clipboard access is denied.
    if (event?.clipboardData) {
      const source = encodeClipboardArtwork(snapshot);
      event.clipboardData.setData('text/plain', source);
      try { event.clipboardData.setData('image/svg+xml', source); } catch { /* Some browsers expose only standard text formats here. */ }
      event.preventDefault();
    }
    const prepared = (async () => {
      await awaitFills(svg);
      if (!svg.isConnected || original !== JSON.stringify(selected()) || index !== selectedElement) throw new Error('Artwork changed while copying. Copy again.');
      const ready = captureClipboardArtwork(svg, item, index, bounds);
      const fonts = await exportDocumentFonts(ready.item.text?.options?.fontId ? [ready.item.text.options.fontId] : []);
      return encodeClipboardArtwork(ready, fonts);
    })();
    void writeSvgClipboard(prepared).then(format => toast(format === 'svg' ? 'Copied SVG artwork.' : 'Copied SVG source. Paste into Plot-It or an app that accepts SVG source.')).catch(error => {
      if (event?.defaultPrevented) toast('Copied SVG source. Editable font data may require the original font.');
      else toast(`${error instanceof Error ? error.message : 'Could not copy artwork.'} Try Command/Ctrl+C on the canvas.`, true);
    });
  } catch (error) { toast(error instanceof Error ? error.message : 'Could not copy artwork.', true); }
}
let pasteQueue = Promise.resolve();
let lastPasteSource = '', pasteCount = 0;
function queueArtworkPaste(source: string | Promise<string>): void {
  const pending = Promise.resolve(source); pending.catch(() => {});
  pasteQueue = pasteQueue.then(async () => {
    const source = await pending, before = JSON.stringify(state);
    let decoded = decodeClipboardArtwork(source), notice = '';
    if (decoded.native) {
      try {
        await importDocumentFonts(decoded.fonts);
        const font = decoded.item.text?.options?.fontId;
        if (font && !await ensureFontLoaded(font) && font !== 'plot-sans') throw new Error('The original font is unavailable.');
      } catch {
        decoded = decodeClipboardArtwork(source, false);
        notice = ' The original font was unavailable; pasted vector artwork instead.';
      }
    }
    if (plotWorkspace || canvasTextEditor || gestures.active || before !== JSON.stringify(state)) throw new Error('The document changed while preparing the paste. Paste again.');
    const count = source === lastPasteSource ? pasteCount + 1 : 1, offset = 5 * count;
    const { item, native } = decoded;
    const position = native ? { x: item.x + offset, y: item.y + offset } : { x: viewport.camera.center.x - item.width / 2 + offset - 5, y: viewport.camera.center.y - item.height / 2 + offset - 5 };
    const copy = freshClipboardItem(item, position);
    if (!native) copy.name = 'Pasted SVG';
    commit(() => { state.items.push(copy); state.selectedId = copy.id; selectedElement = null; editNodes = false; selectedNode = null; state.tool = 'select'; });
    lastPasteSource = source; pasteCount = count;
    toast(`Pasted artwork.${notice}`);
  }).catch(error => toast(`${error instanceof Error ? error.message : 'Could not paste artwork.'} Use Command/Ctrl+V on the canvas if clipboard access is blocked.`, true));
}
function artworkClipboardContext(event: ClipboardEvent): boolean {
  return !event.defaultPrevented && !plotWorkspace && !canvasTextEditor && !gestures.active && document.hasFocus() &&
    isArtworkClipboardTarget(event.target, app) && !app.querySelector('dialog[open],:popover-open');
}
window.addEventListener('copy', event => { if (artworkClipboardContext(event)) copyArtwork(event); });
window.addEventListener('paste', event => {
  if (!artworkClipboardContext(event)) return;
  try {
    const source = event.clipboardData && svgFromPaste(event.clipboardData);
    event.preventDefault(); queueArtworkPaste(source ?? readSvgClipboard());
  } catch (error) { event.preventDefault(); toast(error instanceof Error ? error.message : 'Could not read pasted SVG.', true); }
});
async function importDropped(event: DragEvent): Promise<void> { const file = event.dataTransfer?.files[0]; if (file && isPlotItDocumentFile(file.name)) await loadDocument(file); else if (file?.name.toLowerCase().endsWith(".svg")) await addSvgFile(file); else toast("Drop an SVG, .plit, or .plit.json document."); }
async function saveDocument(): Promise<void> {
  gestures.finish();
  const snapshot = cloneState();
  try {
    const fonts = await exportDocumentFonts(documentFontIds(snapshot));
    const blob = new Blob([serializePlotIt(snapshot, fonts)], {type: 'application/json'});
    if (blob.size > MAX_DOCUMENT_BYTES) throw new Error(`This document exceeds ${MAX_DOCUMENT_BYTES / (1024 * 1024)} MB. Split the artwork into smaller documents before saving.`);
    downloadBlob(blob, `${documentFilename(snapshot.documentName)}${DOCUMENT_EXTENSION}`);
  } catch (error) { toast((error as Error).message || 'Could not save this document.', true); }
}
async function loadDocument(file: File): Promise<void> {
  const revision = ++loadRevision, before = JSON.stringify(state);
  try {
    if (file.size > MAX_DOCUMENT_BYTES) throw new Error(`Choose a Plot-it document smaller than ${MAX_DOCUMENT_BYTES / (1024 * 1024)} MB.`);
    const loaded = parsePlotIt(await file.text());
    await importDocumentFonts(loaded.fonts);
    const downloads = await Promise.allSettled(documentFontIds(loaded.state).map(ensureFontLoaded));
    const notices = downloads.flatMap(result => result.status === 'rejected' ? [String(result.reason instanceof Error ? result.reason.message : result.reason)] : []);
    loaded.state.items = loaded.state.items.map(item => {
      const migrated = migrateOutlineText(item);
      if (migrated.notice) notices.push(migrated.notice);
      return migrated.replacement ?? item;
    });
    if (revision !== loadRevision) return;
    if (plotWorkspace || gestures.active || before !== JSON.stringify(state)) throw new Error('The document changed while loading. Load the file again.');
    if (plotter.connected && state.settings.profile !== loaded.state.settings.profile) plotter.invalidateOrigin();
    commit(() => { viewport.reset(); panels.mode = 'edit'; state = loaded.state; selectedElement = null; selectedNode = null; editNodes = false; canvasFillKey = ''; estimatedKey = ''; });
    toast([`${file.name} loaded. Undo restores the previous document.`, ...notices].join(' '));
  } catch (error) { if (revision === loadRevision) toast((error as Error).message || 'Could not load this document.', true); }
}
function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function addSvgFile(file: File): Promise<void> {
  try { const item = parseSvg(await file.text(), file.name.replace(/\.svg$/i, "")); commit(() => { state.items.push(item); state.selectedId = item.id; selectedElement = null; state.tool = "select"; }); toast(`${file.name} imported`); }
  catch (error) { toast(error instanceof Error ? error.message : "Could not import this SVG.", true); }
}
async function addText(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  if ((event.submitter as HTMLButtonElement | null)?.value === "cancel") { app.querySelector<HTMLDialogElement>("#text-dialog")?.close(); return; }
  const text = app.querySelector<HTMLTextAreaElement>("#text-value")?.value ?? "";
  const size = Number(app.querySelector<HTMLInputElement>("#text-size")?.value ?? 12);
  if (!text.trim()) return;
  if (!Number.isFinite(size) || size <= 0) return;
  try {
    const form = app.querySelector<HTMLFormElement>("#text-form")!;
    const options = readTypography(form);
    await ensureFontLoaded(options.fontId);
    if (!form.isConnected || !form.closest('dialog')?.hasAttribute('open') || readTypography(form).fontId !== options.fontId) return;
    const item = typographyToItem(text, size, options);
    app.querySelector<HTMLDialogElement>("#text-dialog")?.close();
    commit(() => { state.items.push(item); state.selectedId = item.id; selectedElement = null; state.tool = "select"; });
  } catch (error) { showTextError(error instanceof Error ? error.message : "Could not create text."); }
}
async function downloadSvg(): Promise<void> {
  const svg = app.querySelector<SVGSVGElement>('#paper'); if (!svg) return;
  try { await awaitFills(svg); } catch (error) { toast((error as Error).message, true); return; }
  if (svg !== app.querySelector('#paper')) { toast('Artwork changed during export; export again.', true); return; }
  const blob = new Blob([exportFilledSvg(svg, state.paper.width, state.paper.height)], { type: "image/svg+xml" });
  downloadBlob(blob, `${documentFilename(state.documentName)}.svg`);
}
function undo(): void { finishKeyboardResize();gestures.finish(); finishNudge(); duplication.clear(); const previous = history.pop(); if (!previous) return; future.push(rememberSnapshot()); state = previous; restoreSelection(previous); persist(); render(); }
function redo(): void { finishKeyboardResize();gestures.finish(); finishNudge(); duplication.clear(); const next = future.pop(); if (!next) return; history.push(rememberSnapshot()); state = next; restoreSelection(next); persist(); render(); }

plotter.onConnectionChange = () => connection.changed();
connection.subscribe(() => {
  syncConnectionSummary();
  if (!plotWorkspace && connection.target === 'network' && connection.plotter.active && !connection.busy) { switchWorkspaceMode('plot'); return; }
  if (!plotWorkspace && panels.mode === 'canvas') renderCanvasConnection();
  app.querySelectorAll<HTMLButtonElement>('[data-action="canvas-mode"],[data-action="edit-mode"],[data-action="open-plot"]').forEach(button => { if (!plotWorkspace) button.disabled = connection.busy || connection.plotter.connecting || button.dataset.action !== 'open-plot' && connection.plotter.active; });
});
void connection.discover();

function toast(message: string, error = false): void {
  const node = app.querySelector<HTMLElement>('#toast'); if (!node) return;
  node.textContent = message; node.classList.toggle('error', error); node.classList.add('show');
  setTimeout(() => node.classList.remove('show'), 5000);
}

window.addEventListener("beforeinstallprompt", (event) => { event.preventDefault(); installPrompt = event as typeof installPrompt; });
window.addEventListener('appinstalled',()=>{appInstalled=true;installPrompt=null;app.querySelectorAll<HTMLElement>('[data-install-app]').forEach(button=>button.hidden=true);});
function editingContext(event: KeyboardEvent): boolean {
  const target = event.target;
  return !event.defaultPrevented && !event.isComposing && !plotWorkspace && document.hasFocus() && target instanceof Element &&
    !target.closest('[role="button"],button,a[href],input,textarea,select,[role="radio"],[contenteditable]:not([contenteditable="false"]),dialog,[role="menu"],[role="dialog"]') &&
    !app.querySelector('dialog[open],:popover-open') && (target === document.body || app.contains(target));
}
function finishNudge(): void {
  if (!nudgeGesture) return;
  nudgeGesture = undefined; gestureActive = false; refreshCanvas();
}
function nudge(key: string, delta: Point, shift: boolean): void {
  const item = selected(); if (!item) return;
  if (!nudgeGesture) {
    fieldEditInput = null; nudgeGesture = { before: rememberSnapshot(), keys: new Set() };
    gestureActive = true;
    const svg = app.querySelector<SVGSVGElement>('#paper'); if (svg) fillPreview.suspend(svg,state.items);
    statsJob?.cancel(); statsRevision++; clearTimeout(estimateTimer); setFillTask();
    history.push(nudgeGesture.before); if (history.length > 60) history.shift(); future = [];
  }
  nudgeGesture.keys.add(key);
  const step = shift ? preferences.value.shiftNudgeMm : preferences.value.nudgeMm;
  const element = liveElement();
  if (element) elementTransformer(element)(new DOMMatrix().translate(delta.x*step,delta.y*step));
  else { item.x += delta.x*step; item.y += delta.y*step; updateCanvasOnly(); }
  persist(); refreshCanvas(); updateRepeat(); refreshInspector();
  app.querySelector<HTMLButtonElement>('[data-action="undo"]')!.disabled = false;
  app.querySelector<HTMLButtonElement>('[data-action="redo"]')!.disabled = true;
}
function applyPan(): void { app.querySelector('#stage')?.classList.toggle('space-pan', spaceHeld); }
function beginPan(event: PointerEvent): void {
  const svg = app.querySelector<SVGSVGElement>('#paper')!, origin = structuredClone(viewport.camera);
  const stage = app.querySelector<HTMLElement>('#stage')!;
  stage.classList.add('panning');
  gestures.start(svg, event, {
    cancelOnInterrupt: true, snapshot: () => structuredClone(viewport.camera), restore: camera => viewport.set(camera),
    onStart: () => {}, onMove: sample => {
      viewport.set({ ...origin, center: worldPoint(origin.center.x - (sample.clientX - event.clientX) / origin.scale, origin.center.y - (sample.clientY - event.clientY) / origin.scale) });
    },
    onFinish: () => { stage.classList.remove('panning'); applyPan(); refreshSelectionUI(); },
    onError: error => toast((error as Error).message, true)
  });
}
window.addEventListener('keydown', event => {
  if (!editingContext(event)) return;
  if (event.code === 'Space' || event.key === ' ') {
    event.preventDefault(); if (!gestures.active) { spaceHeld = true; applyPan(); } return;
  }
  if (gestures.active) return;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); event.shiftKey ? redo() : undo(); return; }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'd') { event.preventDefault(); finishNudge(); duplicateSelection(); return; }
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if ((event.key === 'Backspace' || event.key === 'Delete') && state.selectedId) { event.preventDefault(); void action(selectedElement === null ? 'delete' : 'delete-element'); }
  if (event.key === 'Escape') selectObject(selectedElement === null ? null : state.selectedId);
  const directions: Record<string,Point> = { ArrowLeft:{x:-1,y:0},ArrowRight:{x:1,y:0},ArrowUp:{x:0,y:-1},ArrowDown:{x:0,y:1} };
  const delta = directions[event.key];
  if (delta && selected()) { event.preventDefault(); nudge(event.key,delta,event.shiftKey); }
  if (event.key.toLowerCase() === 'v') { finishNudge(); state.tool = 'select'; render(); }
  if (event.key.toLowerCase() === 'p') { finishNudge(); state.tool = 'draw'; render(); }
});
window.addEventListener('keyup', event => {
  if (event.code === 'Space' || event.key === ' ') { spaceHeld = false; applyPan(); }
  nudgeGesture?.keys.delete(event.key); if (nudgeGesture?.keys.size === 0) finishNudge();
});
window.addEventListener('blur', () => { spaceHeld = false; finishNudge(); applyPan(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { spaceHeld = false; finishNudge(); applyPan(); } });
document.addEventListener('focusin', event => { if ((event.target as Element).closest('input,textarea,select,[contenteditable],dialog,[role="menu"],[role="dialog"]')) { spaceHeld = false; finishNudge(); applyPan(); } });
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  // Retire only the old Plot-it root worker on a previously hosted origin.
  // Other applications' workers and caches belong to their owners.
  void (async () => {
    if (deployment.hosted) {
      for (const registration of await navigator.serviceWorker.getRegistrations()) {
        const worker = registration.active ?? registration.waiting ?? registration.installing;
        if (registration.scope === `${location.origin}/` && worker?.scriptURL === `${location.origin}/sw.js`) await registration.unregister();
      }
    }
    await navigator.serviceWorker.register(deployment.worker, { scope: deployment.scope });
  })().catch(error => console.warn('Plot-it offline cache unavailable', error));
}
render();

const typographyRevisions = new WeakMap<Element, number>();
function bindTypographyEvents(root: ParentNode): void {
  bindTextAlignment(root);bindTypographyToggles(root);bindTextNumericInputs(root);
  root.querySelectorAll<HTMLInputElement>('[data-typography][type=number]').forEach(input=>input.addEventListener('blur',()=>{fieldEditInput=null;}));
  for (const picker of fontPickers) if (!picker.root.isConnected) { picker.destroy(); fontPickers.delete(picker); }
  root.querySelectorAll<HTMLElement>('[data-font-picker]').forEach(wrapper => {
    if (![...fontPickers].some(picker => picker.root === wrapper)) fontPickers.add(new FontPicker(wrapper, fontChoices, id => customFontPreviews.get(id)));
  });
  root.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-typography]').forEach(input => input.addEventListener('change', async (event) => {
    const featureTag=(event as CustomEvent<{featureTag?:string}>).detail?.featureTag;
    const form = input.closest('#text-form');
    // Form settings are read when adding text; they must not cancel a pending font selection.
    if (form && input.dataset.typography !== 'fontId') return;
    const item = form ? undefined : selected();
    const scope = form ?? input.closest('.panel') ?? app;
    const revision = (typographyRevisions.get(scope) ?? 0) + 1; typographyRevisions.set(scope, revision);
    const current = () => input.isConnected && typographyRevisions.get(scope) === revision;
    const add = form?.querySelector<HTMLButtonElement>('[value="default"]');
    const fontSettings = [...scope.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>('[data-typography], [data-typography-feature], [data-alignment], [data-typography-value]')]
      .filter(control => control.dataset.typography !== 'fontId');
    try {
      if (input.dataset.typography === 'fontId') {
        const status = scope.querySelector<HTMLElement>('[data-font-status]');
        if (status) { status.hidden = false; status.textContent = `Loading ${findFont(input.value)?.name ?? 'font'}…`; }
        if (add) add.disabled = true;
        fontSettings.forEach(control => { control.disabled = true; });
        await ensureFontLoaded(input.value);
        if (!current() || (!form && selected() !== item)) return;
      }
      if (form) {
        if (input.dataset.typography !== "fontId") return;
        const options = readTypography(form);
        if (input.dataset.typography === "fontId") { const font = findFont(options.fontId); if (font) Object.assign(options, fontTextOptions(font, options)); else { options.features = ""; options.variations = "";options.variationRanges=[]; } }
        const controls = form.querySelector('[data-dialog-typography]')!;
        controls.innerHTML = typographyControls(options); bindTypographyEvents(controls);
        controls.querySelector<HTMLElement>('[data-font-picker-trigger]')?.focus({ preventScroll: true });
      } else {
        if (!item?.text) return;
        const inspector = input.closest('.panel') ?? root;
        const options = readTypography(inspector, textOptions(item));
        if(featureTag)options.featureRanges=options.featureRanges?.filter(range=>range.tag!==featureTag);
        if(input.dataset.typography==='variations'){
          const before=variationValues(textOptions(item).variations),after=variationValues(options.variations);
          const changed=new Set([...Object.keys(before),...Object.keys(after)].filter(tag=>before[tag]!==after[tag]));
          options.variationRanges=options.variationRanges?.filter(range=>!changed.has(range.tag));
        }
        if (input.dataset.typography === "fontId") { const font = findFont(options.fontId); if (font) Object.assign(options, fontTextOptions(font, options)); else { options.features = ""; options.variations = "";options.variationRanges=[]; } }
        if(input instanceof HTMLInputElement && input.type==='number')commitField(input,()=>editTypography(item,item.text!.content,undefined,options));
        else editTypographyPreview(item, options);
        if (input.dataset.typography === "fontId") app.querySelector<HTMLElement>('[data-ui="selection-panel"] [data-font-picker-trigger], .panel [data-font-picker-trigger]')?.focus({ preventScroll: true });
      }
    } catch (error) {
      if (!current()) return;
      input.value = input.getAttribute('data-font-current') ?? input.value;
      const message = error instanceof Error ? error.message : 'Could not apply typography.';
      if (form) showTextError(message); else toast(message, true);
    } finally {
      if (typographyRevisions.get(scope) === revision) {
        if (add) add.disabled = false;
        fontSettings.forEach(control => { control.disabled = false; });
        const status = scope.querySelector<HTMLElement>('[data-font-status]'); if (status) status.hidden = true;
        for (const picker of fontPickers) picker.refreshCurrent();
      }
    }
  }));
  root.querySelectorAll<HTMLInputElement>('[data-font-file]').forEach(input => input.addEventListener('change', () => { void importTextFont(input); }));
}
function editTypographyPreview(item: ArtworkItem, options: TextOptions): void {
  // Prepare the full replacement before making an undoable mutation.
  const replacement = structuredClone(item); editTypography(replacement, item.text!.content, undefined, options);
  commit(() => Object.assign(item, replacement));
}
async function importTextFont(input: HTMLInputElement): Promise<void> {
  const file = input.files?.[0]; if (!file) return;
  const form = input.closest('#text-form');
  const item = form ? undefined : selected();
  input.disabled = true;
  try {
    const font = await loadFontFile(file);
    if (form && form.isConnected) {
      const options = fontTextOptions(font, readTypography(form));
      const controls = form.querySelector('[data-dialog-typography]')!;
      controls.innerHTML = typographyControls(options); bindTypographyEvents(controls);
    } else if (item?.text && selected() === item) {
      editTypographyPreview(item, fontTextOptions(font, textOptions(item)));
    }
    toast(`${font.name} loaded`);
  } catch (error) { const message = error instanceof Error ? error.message : 'Could not load this font.'; if (form) showTextError(message); else toast(message, true); }
  finally { input.disabled = false; input.value = ''; }
}
function showTextError(message: string): void {
  const error = app.querySelector<HTMLElement>('#text-error');
  if (error) { error.textContent = message; error.hidden = false; }
}
const restoringOutlines = new Map(state.items.map(item => [item.id, JSON.stringify(item)]));
function upgradeRestoredOutlines(): void {
  if (plotWorkspace) return;
  if(gestures.active){restoredOutlineUpgradePending=true;return;}
  restoredOutlineUpgradePending=false;
  const replacements = new Map<string, ArtworkItem>(), notices: string[] = [];
  for (const item of state.items) {
    if (restoringOutlines.get(item.id) !== JSON.stringify(item)) continue;
    const migrated = migrateOutlineText(item);
    if (migrated.replacement) replacements.set(item.id, migrated.replacement);
    if (migrated.notice) notices.push(migrated.notice);
  }
  if (replacements.size) commit(() => { state.items = state.items.map(item => replacements.get(item.id) ?? item); });
  if (notices.length) toast(notices.join(' '));
}
void restoreFonts(state.items.flatMap(item => item.text?.options?.fontId ? [item.text.options.fontId] : [])).then(() => {
  upgradeRestoredOutlines();
  refreshInspector();
  const form = app.querySelector<HTMLFormElement>('#text-form');
  const controls = form?.querySelector('[data-dialog-typography]');
  if (form && controls) { controls.innerHTML = typographyControls(readTypography(form)); bindTypographyEvents(controls); }
}).catch(() => { upgradeRestoredOutlines(); toast('Saved fonts could not be restored. Stored geometry was preserved; reload a font or edit text to apply perimeter cleanup.', true); });


function currentFill(item: ArtworkItem): FillSettings {
  const element = selectedElement === null ? undefined : elements(markupRoot(item.markup))[selectedElement];
  try { return effectiveFill(item,element); }
  catch { return { ...defaultFillSettings, ...item.fillSettings }; }
}
function saveFill(item: ArtworkItem, settings: FillSettings): void {
  if (selectedElement === null) item.fillSettings = settings;
  else editElement(item, selectedElement, e => e.setAttribute(ELEMENT_FILL_ATTRIBUTE, JSON.stringify(settings)));
}

function updateFillMessage(): void {
  app.querySelectorAll<HTMLElement>('[data-fill-status]').forEach(e => { e.textContent = fillStatus === 'Generating fill…' ? '' : fillStatus; e.classList.toggle('fill-error', fillError); });
  app.querySelectorAll<HTMLElement>('[data-fill-stats]').forEach(e => { e.textContent = fillStats; });
}
async function updateFillStatistics(svg: SVGSVGElement, key: string): Promise<void> {
  const revision = ++statsRevision;
  try {
    await awaitFills(svg);
    if (revision !== statsRevision || svg !== app.querySelector('#paper')) return;
    statsJob?.cancel(); const job = prepareJob(svg, state.paper, state.settings, progress => { if (revision === statsRevision && !plotWorkspace) setFillTask(progress); }, state.pens); statsJob = job;
    const plan = await job.promise;
    if (revision !== statsRevision) return;
    estimatedKey=key;
    const drawing = plan.events.filter(e => e.kind === 'xy' && e.penDown).reduce((sum,e) => sum + Math.hypot(e.to.x-e.from.x,e.to.y-e.from.y),0);
    const lifts = plan.events.filter(e => e.kind === 'pen' && !e.penDown).length - 1;
    fillStats = `Whole plot: ${drawing.toFixed(0)} mm drawing · ${Math.max(0,lifts)} pen lifts · ${(plan.duration/60).toFixed(1)} min estimated (excludes manual pen changes).`;
    updateFillMessage();
  } catch { /* A cancelled/stale estimate must never replace the new preview. */ }
  finally { if (revision === statsRevision && !plotWorkspace) { statsJob = undefined; setFillTask(); } }
}
function addFillCalibration(): void {
  const item = selected(); if (!item) return;
  const s = currentFill(item);
  commit(() => {
    for (const [i, overlap] of [0,.1,.15,.2].entries()) {
      const x = 10 + i*23;
      const swatch: ArtworkItem = { id: `calibration-${crypto.randomUUID()}`, name: `Calibration ${overlap*100}% overlap`, markup: '<rect x="0" y="0" width="18" height="12"/>', viewBox: [0,0,18,12], x, y: 10, width: 18, height: 12, rotation: 0, stroke: item.stroke, fillSettings: { ...s, mode: 'solid', overlap, outline: false, connect: true } };
      const label = textToItem(`${overlap*100}%`, 3); label.x = x; label.y = 24; label.stroke = item.stroke;
      state.items.push(swatch, label);
    }
  });
  toast('Calibration swatches added at the top of the page. Simulate or plot when ready.');
}

function captureObjectListView(): { scrollTop: number; height: string } {
  const list = app.querySelector<HTMLElement>('[data-ui="objects-panel"] [data-object-list]');
  return { scrollTop: list?.scrollTop ?? 0, height: list?.style.height ?? '' };
}

function restoreObjectListView(view: { scrollTop: number; height: string }): void {
  const list = app.querySelector<HTMLElement>('[data-ui="objects-panel"] [data-object-list]');
  if (!list) return;
  list.style.height = view.height;
  list.scrollTop = view.scrollTop;
  const active = list.querySelector<HTMLElement>('.object-row.active');
  if (!active) return;
  if (active.offsetTop < list.scrollTop) list.scrollTop = active.offsetTop;
  else if (active.offsetTop + active.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = active.offsetTop + active.offsetHeight - list.clientHeight;
}

function fillProgressMarkup(floating = false): string { return views().fillProgressMarkup(floating); }

function setFillTask(task?: TaskProgress): void {
  fillTaskIndicator.update(task);
}
function paintFillTask(task:TaskProgress|undefined,active:boolean):void {
  fillTask = task;
  const percent = task?.fraction === undefined ? undefined : Math.max(0, Math.min(100, Math.round(task.fraction * 100)));
  app.querySelectorAll<HTMLElement>('[data-fill-progress]').forEach(container => {
    container.hidden = !task;
    container.querySelector<HTMLElement>('[data-fill-task-label]')!.textContent = task?.label ?? '';
    container.querySelector<HTMLElement>('[data-fill-task-percent]')!.textContent = percent === undefined ? '' : `${percent}%`;
    const progress = container.querySelector('progress')!;
    progress.setAttribute('aria-label', task?.label ?? 'Fill task progress');
    if (percent === undefined) progress.removeAttribute('value'); else progress.value = percent;
    const cancel=container.querySelector<HTMLButtonElement>('[data-action="cancel-fill-task"]');if(cancel)cancel.disabled=!active;
  });
}

function views() {
  const item = selected();
  if (selectedElement !== null && item && !item.text && !elements(markupRoot(item.markup))[selectedElement]) selectedElement = null;
  return editorViews({ state, selectedElement, editNodes, selectedNode, inspectorSections, fillStatus, fillStats, fillTask, fillTaskActive:fillTaskIndicator.active, currentFill, liveElement, elementBounds, elementMatrix });
}
