import {
  act,
  forwardRef,
  StrictMode,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type CSSProperties,
} from "react";
import { createRoot, type Root } from "react-dom/client";
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { SessionProvider, useSessionState } from "../../app/sessionState";
import { AppProvider, useAppState } from "../../app/state";
import { ThemeProvider } from "../../app/themeState";
import { useWorkspaceState, WorkspaceProvider } from "../../app/workspaceState";
import type { PageState, Point, Tool } from "../../types/domain";
import { PdfViewer } from "./PdfViewer";
import type { CalibrationReferenceEditPreview } from "./PdfAnnotationLayer";
import { type ScaleCheckStore } from "../calibration/scaleCheckState";
import { ScaleCheckPanel } from "../calibration/ScaleCheckPanel";
import {
  AuthoringCapabilityProvider,
  computeAuthoringCapability,
  type AuthoringCapability,
} from "./AuthoringCapability";
import { ViewerNavigationProvider, type ViewerNavigationRegistration } from "./ViewerNavigation";
import {
  useViewerInteractionCommands,
  ViewerInteractionCommandsProvider,
} from "./ViewerInteractionCommands";
import { ViewerBottomExclusionProvider } from "./viewerLayout";
import { stubMatchMedia } from "../../test/domTestUtils";
const pdfJs = vi.hoisted(() => ({
  getDocument: vi.fn(),
  workerOptions: {} as { workerSrc?: string },
}));

type CapturedProps = Record<string, unknown>;
interface MockStageProps {
  style?: CSSProperties;
  children?: ReactNode;
}
const konvaCapture = vi.hoisted(() => ({
  circles: [] as CapturedProps[],
  lines: [] as CapturedProps[],
  rects: [] as CapturedProps[],
  shapes: [] as CapturedProps[],
  groups: [] as CapturedProps[],
  cachePanStates: [] as unknown[],
  deferDraw: false,
  layers: [] as CapturedProps[],
  stages: [] as CapturedProps[],
  annotationLayers: [] as CapturedProps[],
}));

vi.mock("pdfjs-dist", () => ({
  getDocument: pdfJs.getDocument,
  GlobalWorkerOptions: pdfJs.workerOptions,
}));

vi.mock("react-konva", () => ({
  Circle: (props: CapturedProps) => {
    konvaCapture.circles.push(props);
    return null;
  },
  Group: forwardRef<unknown, { children?: ReactNode; [key: string]: unknown }>(
    ({ children, ...props }, ref) => {
      const nodeRef = useRef({
        cache: vi.fn(() => {
          konvaCapture.cachePanStates.push(konvaCapture.annotationLayers.at(-1)?.isPanning);
        }),
        clearCache: vi.fn(),
        position: vi.fn(),
      });
      useImperativeHandle(ref, () => nodeRef.current);
      useLayoutEffect(() => {
        konvaCapture.groups.push({ ...props, node: nodeRef.current });
      });
      return <>{children}</>;
    },
  ),
  Layer: forwardRef<unknown, { children?: ReactNode; [key: string]: unknown }>(
    ({ children, ...props }, ref) => {
      // Opt in to the asynchronous Konva path so a test can release onDraw independently of PDF.js.
      const nodeRef = useRef({
        draw: vi.fn(),
        ...(konvaCapture.deferDraw ? { on: vi.fn(), batchDraw: vi.fn() } : {}),
      });
      useImperativeHandle(ref, () => nodeRef.current);
      useLayoutEffect(() => {
        konvaCapture.layers.push({ ...props, node: nodeRef.current });
      });
      return <>{children}</>;
    },
  ),
  Line: (props: CapturedProps) => {
    konvaCapture.lines.push(props);
    return null;
  },
  Rect: (props: CapturedProps) => {
    konvaCapture.rects.push(props);
    return null;
  },
  Shape: (props: CapturedProps) => {
    konvaCapture.shapes.push(props);
    return null;
  },
  Stage: forwardRef<unknown, MockStageProps>(({ children, ...props }, ref) => {
    const contentRef = useRef<HTMLDivElement>(null);
    useImperativeHandle(ref, () => ({ getContent: () => contentRef.current }));
    konvaCapture.stages.push({ ...props, children });
    const stageChildren = children as ReactNode;
    return (
      <div ref={contentRef} style={props.style} data-testid="konva-content">
        {stageChildren}
      </div>
    );
  }),
}));

vi.mock("./PdfAnnotationLayer", () => ({
  PdfAnnotationLayer: (props: CapturedProps) => {
    konvaCapture.annotationLayers.push(props);
    return null;
  },
}));

const PAGE_WIDTH = 600;
const PAGE_HEIGHT = 800;
const VIEWER_WIDTH = 1000;
const VIEWER_HEIGHT = 700;

const noop = () => undefined;
let sessionProbe: ReturnType<typeof useSessionState> | null = null;
let workspaceProbe: ReturnType<typeof useWorkspaceState> | null = null;
let interactionProbe: ReturnType<typeof useViewerInteractionCommands> | null = null;

function InteractionProbe() {
  const session = useSessionState();
  const workspace = useWorkspaceState();
  const interaction = useViewerInteractionCommands();
  useLayoutEffect(() => {
    sessionProbe = session;
    workspaceProbe = workspace;
    interactionProbe = interaction;
    return () => {
      if (sessionProbe === session) sessionProbe = null;
      if (workspaceProbe === workspace) workspaceProbe = null;
      if (interactionProbe === interaction) interactionProbe = null;
    };
  }, [interaction, session, workspace]);
  return null;
}

function createPageState(pageNumber: number): PageState {
  return {
    pageNumber,
    calibrations: [],
    activeCalibrationId: null,
    nextCalibrationNumber: 1,
    measurements: [],
    nextMeasurementNumber: {
      line: 1,
      polyline: 1,
      polygon: 1,
      rectangle: 1,
      ellipse: 1,
      cloud: 1,
      count: 1,
    },
  };
}

class ControlledResizeObserver implements ResizeObserver {
  static instances: ControlledResizeObserver[] = [];

  readonly callback: ResizeObserverCallback;
  target: Element | null = null;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    ControlledResizeObserver.instances.push(this);
  }

  observe(target: Element): void {
    this.target = target;
  }

  unobserve(): void {}

  disconnect(): void {}

  emit(width: number, height: number): void {
    if (!this.target) throw new Error("ResizeObserver has no observed target.");
    const contentRect = rect(width, height) as DOMRectReadOnly;
    this.callback(
      [
        {
          target: this.target,
          contentRect,
        } as ResizeObserverEntry,
      ],
      this,
    );
  }
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: Deferred<T>["resolve"];
  let reject!: Deferred<T>["reject"];
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

interface RenderTaskController {
  task: RenderTask;
  resolve: () => void;
  reject: (error: unknown) => void;
  cancel: ReturnType<typeof vi.fn>;
}

function renderingCancelledError(): Error {
  const error = new Error("Rendering cancelled");
  error.name = "RenderingCancelledException";
  return error;
}

function controlledRenderTask(cancelRejects = true): RenderTaskController {
  const completion = deferred<void>();
  const cancel = vi.fn(() => {
    if (cancelRejects) completion.reject(renderingCancelledError());
  });
  return {
    task: {
      promise: completion.promise,
      cancel,
    } as unknown as RenderTask,
    resolve: () => completion.resolve(undefined),
    reject: completion.reject,
    cancel,
  };
}

function resolvedRenderTask(): RenderTask {
  return {
    promise: Promise.resolve(),
    cancel: vi.fn(),
  } as unknown as RenderTask;
}

interface PdfPageDouble {
  page: PDFPageProxy;
  render: ReturnType<typeof vi.fn>;
  cleanup: ReturnType<typeof vi.fn>;
}

function createPdfPage(
  renderTaskFactory: () => RenderTask = resolvedRenderTask,
  dimensions = { width: PAGE_WIDTH, height: PAGE_HEIGHT },
): PdfPageDouble {
  const render = vi.fn(() => renderTaskFactory());
  const cleanup = vi.fn(() => true);
  const page = {
    rotate: 0,
    getViewport: ({ scale, rotation = 0 }: { scale: number; rotation?: number }) => ({
      width: dimensions.width * scale,
      height: dimensions.height * scale,
      rotation,
    }),
    render,
    cleanup,
  } as unknown as PDFPageProxy;
  return { page, render, cleanup };
}

function createPdfDocument(pages: Record<number, PDFPageProxy>): {
  document: PDFDocumentProxy;
  getPage: ReturnType<typeof vi.fn>;
} {
  const pageNumbers = Object.keys(pages).map(Number);
  const getPage = vi.fn(async (pageNumber: number) => {
    const page = pages[pageNumber];
    if (!page) throw new Error(`Missing test page ${pageNumber}.`);
    return page;
  });
  const document = {
    numPages: Math.max(...pageNumbers),
    getPage,
    getPageLabels: vi.fn(async () => null),
  } as unknown as PDFDocumentProxy;
  return { document, getPage };
}

function rect(width: number, height: number): DOMRect {
  return {
    x: 0,
    y: 0,
    width,
    height,
    top: 0,
    right: width,
    bottom: height,
    left: 0,
    toJSON: () => ({}),
  } as DOMRect;
}

function ErrorProbe() {
  const { state } = useAppState();
  return <output data-testid="viewer-error">{state.error ?? ""}</output>;
}

interface ViewerHarnessProps {
  document: PDFDocumentProxy;
  keyboardAuthoringEnabled?: boolean;
  page?: PageState;
  registerNavigation?: ViewerNavigationRegistration;
  bottomExclusion?: number;
  authoringCapability?: AuthoringCapability;
  onChooseTool?: (tool: Tool) => void;
  onCalibrationCandidate?: (points: [Point, Point]) => void;
  onCalibrationCancel?: () => void;
  calibrationReferenceEdit?: CalibrationReferenceEditPreview | null;
  onCalibrationReferenceEditCancel?: () => void;
  scaleCheckStore?: ScaleCheckStore;
  showScaleCheckPanel?: boolean;
}

function ViewerHarness({
  document,
  keyboardAuthoringEnabled = true,
  page = createPageState(1),
  registerNavigation = noop,
  bottomExclusion = 0,
  authoringCapability = computeAuthoringCapability({
    viewerSize: { width: VIEWER_WIDTH, height: VIEWER_HEIGHT },
    rightObstruction: 0,
    bottomExclusion: 0,
    finePointer: true,
  }),
  onChooseTool = noop,
  onCalibrationCandidate = noop,
  onCalibrationCancel = noop,
  calibrationReferenceEdit = null,
  onCalibrationReferenceEditCancel = noop,
  scaleCheckStore,
  showScaleCheckPanel = false,
}: ViewerHarnessProps) {
  return (
    <ThemeProvider>
      <AppProvider>
        <ErrorProbe />
        <SessionProvider>
          <WorkspaceProvider>
            <ViewerInteractionCommandsProvider>
              <InteractionProbe />
              <AuthoringCapabilityProvider capability={authoringCapability}>
                <ViewerBottomExclusionProvider bottomExclusion={bottomExclusion}>
                  <ViewerNavigationProvider registerNavigation={registerNavigation}>
                    <PdfViewer
                      document={document}
                      keyboardAuthoringEnabled={keyboardAuthoringEnabled}
                      page={page}
                      onPageChange={noop}
                      onPageBoundsChange={noop}
                      onViewZoomChange={noop}
                      activeMeasurementEditId={null}
                      onMeasurementEditActiveChange={noop}
                      onChooseTool={onChooseTool}
                      onCalibrationCandidate={onCalibrationCandidate}
                      scaleCheckStore={scaleCheckStore}
                      onCalibrationCancel={onCalibrationCancel}
                      calibrationReferenceEdit={calibrationReferenceEdit}
                      measurementEditingBlocked={false}
                      onCalibrationReferencePointsChange={noop}
                      onCalibrationReferenceEditCancel={onCalibrationReferenceEditCancel}
                    />
                    {showScaleCheckPanel && scaleCheckStore && (
                      <ScaleCheckPanel store={scaleCheckStore} />
                    )}
                  </ViewerNavigationProvider>
                </ViewerBottomExclusionProvider>
              </AuthoringCapabilityProvider>
            </ViewerInteractionCommandsProvider>
          </WorkspaceProvider>
        </SessionProvider>
      </AppProvider>
    </ThemeProvider>
  );
}

let container: HTMLDivElement;
let root: Root;
let viewerRect: DOMRect;
let drawImage: ReturnType<typeof vi.fn>;

beforeEach(() => {
  (
    globalThis as typeof globalThis & {
      IS_REACT_ACT_ENVIRONMENT: boolean;
    }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  stubMatchMedia();
  viewerRect = rect(VIEWER_WIDTH, VIEWER_HEIGHT);
  drawImage = vi.fn();
  ControlledResizeObserver.instances = [];
  konvaCapture.circles.length = 0;
  konvaCapture.lines.length = 0;
  konvaCapture.rects.length = 0;
  konvaCapture.shapes.length = 0;
  konvaCapture.groups.length = 0;
  konvaCapture.cachePanStates.length = 0;
  konvaCapture.layers.length = 0;
  konvaCapture.deferDraw = false;
  konvaCapture.stages.length = 0;
  konvaCapture.annotationLayers.length = 0;
  sessionProbe = null;
  workspaceProbe = null;
  interactionProbe = null;
  pdfJs.getDocument.mockReset();
  vi.stubGlobal("ResizeObserver", ControlledResizeObserver);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () => ({ drawImage }) as unknown as CanvasRenderingContext2D,
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.getAttribute("aria-label")?.startsWith("PDF viewer, page")
      ? viewerRect
      : rect(0, 0);
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  sessionProbe = null;
  workspaceProbe = null;
  interactionProbe = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function canvas(pageNumber = 1): HTMLCanvasElement {
  const element = container.querySelector<HTMLCanvasElement>(
    `canvas[aria-label="PDF page ${pageNumber}"]`,
  );
  if (!element) throw new Error(`PDF page ${pageNumber} canvas was not mounted.`);
  return element;
}

function canvasTranslation(): { x: number; y: number } {
  const translation = canvas().style.transform.match(/translate3d\(([-\d.]+)px,\s*([-\d.]+)px/);
  return translation ? { x: Number(translation[1]), y: Number(translation[2]) } : { x: 0, y: 0 };
}

function pageGroupNode(): {
  cache: ReturnType<typeof vi.fn>;
  clearCache: ReturnType<typeof vi.fn>;
  position: ReturnType<typeof vi.fn>;
} {
  const node = konvaCapture.groups.at(-2)?.node;
  if (!node) throw new Error("Page group was not mounted.");
  return node as ReturnType<typeof pageGroupNode>;
}

function observer(): ControlledResizeObserver {
  const instance = ControlledResizeObserver.instances.at(-1);
  if (!instance) throw new Error("ResizeObserver was not installed.");
  return instance;
}

function stageContent(): HTMLDivElement {
  const stageContent = container.querySelector<HTMLDivElement>("[data-testid=konva-content]");
  if (!stageContent) throw new Error("Konva content was not mounted.");
  return stageContent;
}

function stageCursor(): string {
  expect(stageContent().style.cursor).toBe("");
  return stageContent().closest<HTMLElement>("[data-dialog-focus-fallback]")!.style.cursor;
}

async function mountViewer(
  document: PDFDocumentProxy,
  { strict, ...options }: Omit<ViewerHarnessProps, "document"> & { strict?: boolean } = {},
) {
  const content = <ViewerHarness document={document} {...options} />;
  if (options.keyboardAuthoringEnabled ?? true) {
    const { preloadKeyboardAuthoring } = await import("./PdfViewer");
    await preloadKeyboardAuthoring();
  }
  await act(async () => {
    root.render(strict ? <StrictMode>{content}</StrictMode> : content);
  });
}

function resizeViewer(next: DOMRect) {
  viewerRect = next;
}
function remountRoot() {
  root = createRoot(container);
}

export {
  PAGE_HEIGHT,
  PAGE_WIDTH,
  VIEWER_HEIGHT,
  VIEWER_WIDTH,
  ViewerHarness,
  canvas,
  canvasTranslation,
  container,
  controlledRenderTask,
  createPageState,
  createPdfDocument,
  createPdfPage,
  drawImage,
  interactionProbe,
  konvaCapture,
  mountViewer,
  noop,
  observer,
  pageGroupNode,
  pdfJs,
  rect,
  remountRoot,
  resizeViewer,
  resolvedRenderTask,
  root,
  sessionProbe,
  stageContent,
  stageCursor,
  workspaceProbe,
};
