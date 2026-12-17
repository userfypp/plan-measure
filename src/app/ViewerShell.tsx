import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import {
  ViewerNavigationProvider,
  type ViewerNavigationModel,
} from "../features/viewer/ViewerNavigation";
import { ViewerInteractionCommandsProvider } from "../features/viewer/ViewerInteractionCommands";
import { ViewerBottomExclusionProvider } from "../features/viewer/viewerLayout";
import type { LogicalPageBounds } from "../types/domain";
import {
  AuthoringCapabilityProvider,
  computeAuthoringCapability,
  useFinePointerAvailable,
  type AuthoringCapability,
} from "../features/viewer/AuthoringCapability";
import { ViewerDockContainer } from "./ViewerDockContainer";
import { PageBrowserSkeleton } from "../features/pages/PageBrowserSkeleton";
import { releaseRetainedThumbnails } from "../features/pages/thumbnailRetention";
import { revealElements } from "../utils/reveal";
import { retryableImport } from "./retryableImport";
import { recoverableLazy } from "./recoverableLazy";
import styles from "./ViewerShell.module.css";

const loadPageBrowser = retryableImport(() => import("../features/pages/PageBrowserHost"));
const PageBrowserHost = recoverableLazy(
  () => loadPageBrowser().then((module) => ({ default: module.PageBrowserHost })),
  "pages",
  () => <PageBrowserSkeleton />,
);
export const preloadPageBrowser = PageBrowserHost.preload;

interface ViewerShellProps {
  children?: ReactNode;
  toolRail?: ReactNode;
  contextToolbar?: ReactNode;
  viewerOverlay?: ReactNode;
  viewerTransientOverlay?: ReactNode;
  pdfDocument?: PDFDocumentProxy;
  sourcePageLabels?: readonly string[] | null;
  sourcePageLabelsPending?: boolean;
  logicalPageBounds?: LogicalPageBounds | null;
  keyboardAuthoringEnabled?: boolean;
  rightObstruction?: number;
  onAuthoringCapabilityChange?: (
    capability: AuthoringCapability,
    capabilityWithoutRightObstruction: AuthoringCapability,
  ) => void;
}

// Long-lived dock callbacks read the committed document; do not capture its render.
function useCurrentDocument(pdfDocument: ViewerShellProps["pdfDocument"]) {
  const currentPdfDocument = useRef(pdfDocument);
  useLayoutEffect(() => {
    currentPdfDocument.current = pdfDocument;
  }, [pdfDocument]);
  return currentPdfDocument;
}

export function ViewerShell({
  children,
  toolRail,
  contextToolbar,
  viewerOverlay,
  viewerTransientOverlay,
  pdfDocument,
  sourcePageLabels = null,
  sourcePageLabelsPending = false,
  logicalPageBounds = null,
  keyboardAuthoringEnabled = false,
  rightObstruction = 0,
  onAuthoringCapabilityChange,
}: ViewerShellProps) {
  const [navigation, setNavigation] = useState<Pick<
    ViewerNavigationModel,
    "pageNumber" | "pageCount" | "zoom" | "zoomPending"
  > | null>(null);
  const [pageBrowserDocument, setPageBrowserDocument] = useState<PDFDocumentProxy | null>(null);
  const pagesOpen = Boolean(pdfDocument && pageBrowserDocument === pdfDocument);
  // Forget the old document rather than retaining it in state behind a closed panel.
  if (pageBrowserDocument && !pagesOpen) setPageBrowserDocument(null);
  // A closed page browser keeps the thumbnails of the open document only.
  useEffect(() => releaseRetainedThumbnails, [pdfDocument]);
  const currentPdfDocument = useCurrentDocument(pdfDocument);
  const closePages = useCallback(() => {
    setPageBrowserDocument(null);
    window.document
      .querySelector<HTMLButtonElement>('[aria-controls="page-browser"]')
      ?.focus({ preventScroll: true });
  }, []);
  const [dockBottomExclusion, setDockBottomExclusion] = useState(0);
  const [viewerFrameSize, setViewerFrameSize] = useState({ width: 0, height: 0 });
  const navigationActionsRef = useRef<Pick<
    ViewerNavigationModel,
    "onPageChange" | "onZoomIn" | "onZoomOut" | "onFit"
  > | null>(null);
  const navigatePage = useCallback(
    (number: number) => navigationActionsRef.current?.onPageChange(number),
    [],
  );
  const viewerFrameRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // Fade the page browser in as it opens. Revealed once per opening, so a loading skeleton
    // that gives way to the real panel does not fade a second time.
    if (!pagesOpen) return;
    revealElements([viewerFrameRef.current?.querySelector("[data-page-browser]")]);
  }, [pagesOpen]);
  const finePointer = useFinePointerAvailable();
  const registerNavigation = useCallback((next: ViewerNavigationModel) => {
    navigationActionsRef.current = {
      onPageChange: next.onPageChange,
      onZoomIn: next.onZoomIn,
      onZoomOut: next.onZoomOut,
      onFit: next.onFit,
    };
    setNavigation((current) =>
      current &&
      current.pageNumber === next.pageNumber &&
      current.pageCount === next.pageCount &&
      current.zoom === next.zoom &&
      current.zoomPending === next.zoomPending
        ? current
        : {
            pageNumber: next.pageNumber,
            pageCount: next.pageCount,
            zoom: next.zoom,
            zoomPending: next.zoomPending,
          },
    );
  }, []);

  const showDock = Boolean(navigation);

  useLayoutEffect(() => {
    const frame = viewerFrameRef.current;
    if (!frame) return;

    const updateGeometry = () => {
      const frameRect = frame.getBoundingClientRect();
      setViewerFrameSize((current) =>
        Math.abs(current.width - frameRect.width) < 0.5 &&
        Math.abs(current.height - frameRect.height) < 0.5
          ? current
          : { width: frameRect.width, height: frameRect.height },
      );
      const dock = dockRef.current;
      const nextExclusion = dock
        ? Math.max(0, frameRect.bottom - dock.getBoundingClientRect().top)
        : 0;
      setDockBottomExclusion((current) =>
        Math.abs(current - nextExclusion) < 0.5 ? current : nextExclusion,
      );
    };

    updateGeometry();
    const initialFrame = window.requestAnimationFrame(updateGeometry);
    const observer = new ResizeObserver(updateGeometry);
    observer.observe(frame);
    const dock = dockRef.current;
    if (dock) observer.observe(dock);
    window.addEventListener("resize", updateGeometry);
    return () => {
      window.cancelAnimationFrame(initialFrame);
      observer.disconnect();
      window.removeEventListener("resize", updateGeometry);
    };
  }, [showDock]);

  const authoringCapability = useMemo(
    () =>
      computeAuthoringCapability({
        viewerSize: viewerFrameSize,
        rightObstruction,
        bottomExclusion: dockBottomExclusion,
        finePointer,
        keyboardAuthoringEnabled,
      }),
    [dockBottomExclusion, finePointer, keyboardAuthoringEnabled, rightObstruction, viewerFrameSize],
  );
  const authoringCapabilityWithoutRightObstruction = useMemo(
    () =>
      computeAuthoringCapability({
        viewerSize: viewerFrameSize,
        rightObstruction: 0,
        bottomExclusion: dockBottomExclusion,
        finePointer,
        keyboardAuthoringEnabled,
      }),
    [dockBottomExclusion, finePointer, keyboardAuthoringEnabled, viewerFrameSize],
  );
  const viewerFrameStyle = {
    "--viewer-right-obstruction": `${authoringCapability.rightObstruction}px`,
    "--viewer-dock-bottom-exclusion": `${dockBottomExclusion}px`,
  } as CSSProperties;

  useLayoutEffect(() => {
    onAuthoringCapabilityChange?.(authoringCapability, authoringCapabilityWithoutRightObstruction);
  }, [
    authoringCapability,
    authoringCapabilityWithoutRightObstruction,
    onAuthoringCapabilityChange,
  ]);

  return (
    <section className={styles.viewerShell} aria-label="PDF viewer" data-layout-slot="viewer">
      <ViewerInteractionCommandsProvider>
        <AuthoringCapabilityProvider capability={authoringCapability}>
          <div
            className={styles.viewerFrame}
            ref={viewerFrameRef}
            style={viewerFrameStyle}
            data-authoring-capability={
              authoringCapability.measured
                ? authoringCapability.available
                  ? "available"
                  : "gated"
                : "measuring"
            }
            data-usable-width={Math.round(authoringCapability.usableSize.width)}
            data-usable-height={Math.round(authoringCapability.usableSize.height)}
          >
            {toolRail}
            {contextToolbar}
            {viewerOverlay && (
              <div
                className={styles.viewerInteractionShield}
                data-layout-slot="viewer-interaction-shield"
                onPointerDown={(event) => event.stopPropagation()}
                onPointerMove={(event) => event.stopPropagation()}
                onPointerUp={(event) => event.stopPropagation()}
                onPointerCancel={(event) => event.stopPropagation()}
                onClick={(event) => event.stopPropagation()}
                onDoubleClick={(event) => event.stopPropagation()}
                onContextMenu={(event) => event.stopPropagation()}
                onWheel={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                }}
                onKeyDown={(event) => event.stopPropagation()}
                onKeyUp={(event) => event.stopPropagation()}
              >
                <div className={styles.viewerOverlay} data-layout-slot="viewer-overlay">
                  {viewerOverlay}
                </div>
              </div>
            )}
            {viewerTransientOverlay}
            {pagesOpen && pdfDocument && (
              <PageBrowserHost
                document={pdfDocument}
                sourceLabels={sourcePageLabels}
                onNavigate={navigatePage}
                onClose={closePages}
              />
            )}
            {authoringCapability.measured && !authoringCapability.available && (
              <div className={styles.authoringNotice} role="status">
                {authoringCapability.unavailableReason}
              </div>
            )}
            <ViewerBottomExclusionProvider bottomExclusion={dockBottomExclusion}>
              <ViewerNavigationProvider registerNavigation={registerNavigation}>
                <div className={styles.viewerSurface}>{children}</div>
              </ViewerNavigationProvider>
            </ViewerBottomExclusionProvider>
            {navigation && (
              <div
                className={`${styles.dock} ${pagesOpen ? styles.dockWithPages : ""}`}
                ref={dockRef}
              >
                <ViewerDockContainer
                  pagesOpen={pagesOpen}
                  onTogglePages={
                    pdfDocument
                      ? () =>
                          setPageBrowserDocument(
                            pagesOpen ? null : (currentPdfDocument.current ?? null),
                          )
                      : undefined
                  }
                  onPreparePages={
                    pdfDocument && !pagesOpen
                      ? (fileBytes, currentPage) => {
                          // Hovering or focusing Pages renders its first previews before the click.
                          const requested = currentPdfDocument.current;
                          if (!requested) return;
                          const listHeight = viewerFrameSize.height || window.innerHeight;
                          void loadPageBrowser()
                            .then((module) => {
                              if (currentPdfDocument.current !== requested) return;
                              module.prefetchPageThumbnails(
                                requested,
                                fileBytes,
                                currentPage,
                                listHeight,
                              );
                            })
                            .catch(() => {});
                        }
                      : undefined
                  }
                  sourcePageLabels={sourcePageLabels}
                  sourcePageLabelsPending={sourcePageLabelsPending}
                  logicalPageBounds={logicalPageBounds}
                  navigation={{
                    ...navigation,
                    onPageChange: (pageNumber) =>
                      navigationActionsRef.current?.onPageChange(pageNumber),
                    onZoomIn: () => navigationActionsRef.current?.onZoomIn(),
                    onZoomOut: () => navigationActionsRef.current?.onZoomOut(),
                    onFit: () => navigationActionsRef.current?.onFit(),
                  }}
                />
              </div>
            )}
          </div>
        </AuthoringCapabilityProvider>
      </ViewerInteractionCommandsProvider>
    </section>
  );
}
