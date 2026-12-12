import {
  createContext,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type AriaRole,
  type ButtonHTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Tooltip, type TooltipPosition } from "./Tooltip";
import styles from "./Popover.module.css";

const VIEWPORT_MARGIN_PX = 8;
const POPOVER_GAP_PX = 4;
const FOCUSABLE_SELECTOR = [
  "button:not([disabled])",
  "[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"]):not([disabled])',
].join(", ");

type PopoverDismissReason = "escape" | "outside" | "focusout";

interface PopoverLayer {
  id: string;
  parentId: string | null;
  dismissOnFocusLeave: boolean;
  contains: (target: Node) => boolean;
  isTriggerLabel: (target: Node) => boolean;
  containsFocus: (target: Node) => boolean;
  dismiss: (reason: PopoverDismissReason) => void;
}

const popoverLayers: PopoverLayer[] = [];
const PopoverLayerContext = createContext<string | null>(null);

function topPopoverLayer(): PopoverLayer | undefined {
  return popoverLayers.at(-1);
}

/** The scroller an overlay scrollbar thumb belongs to: the element before its run of thumbs. */
function scrollerOfThumb(target: Node): Element | null {
  if (!(target instanceof Element) || !target.classList.contains("overlayScrollThumb")) return null;
  let sibling = target.previousElementSibling;
  while (sibling?.classList.contains("overlayScrollThumb"))
    sibling = sibling.previousElementSibling;
  return sibling;
}

function handlePopoverPointerDown(event: PointerEvent) {
  const layer = topPopoverLayer();
  const target = event.target;
  if (!layer || !(target instanceof Node) || layer.contains(target)) return;
  const scroller = scrollerOfThumb(target);
  if (scroller && layer.contains(scroller)) return;
  layer.dismiss("outside");
}

/** Pressing the trigger's label must not move focus away (it would dismiss the list before the click). */
function handlePopoverMouseDown(event: MouseEvent) {
  const target = event.target;
  if (target instanceof Node && topPopoverLayer()?.isTriggerLabel(target)) event.preventDefault();
}

function handlePopoverKeyDown(event: KeyboardEvent) {
  // Escape during IME composition cancels the composition, not the popover.
  if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
  const layer = topPopoverLayer();
  if (!layer) return;
  event.preventDefault();
  layer.dismiss("escape");
}

function handlePopoverFocusIn(event: FocusEvent) {
  const target = event.target;
  if (!(target instanceof Node)) return;

  for (let index = popoverLayers.length - 1; index >= 0; index -= 1) {
    const layer = popoverLayers[index];
    if (!layer || layer.containsFocus(target)) break;
    if (layer.dismissOnFocusLeave) layer.dismiss("focusout");
  }
}

function documentTabStopsOutside(content: HTMLElement): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) =>
      element.tabIndex >= 0 &&
      !content.contains(element) &&
      !element.closest("[hidden]") &&
      element.getAttribute("aria-hidden") !== "true",
  );
}

/** A label click is forwarded to its control: it must toggle the trigger, not dismiss and reopen it. */
function isLabelOfAnchor(target: Node, anchor: HTMLButtonElement | null): boolean {
  if (!anchor) return false;
  const element = target instanceof Element ? target : target.parentElement;
  return element?.closest("label")?.control === anchor;
}

function registerPopoverLayer(layer: PopoverLayer): () => void {
  const firstChildIndex = popoverLayers.findIndex((candidate) => candidate.parentId === layer.id);
  if (firstChildIndex >= 0) popoverLayers.splice(firstChildIndex, 0, layer);
  else popoverLayers.push(layer);
  if (popoverLayers.length === 1) {
    document.addEventListener("pointerdown", handlePopoverPointerDown, true);
    document.addEventListener("mousedown", handlePopoverMouseDown, true);
    document.addEventListener("keydown", handlePopoverKeyDown, true);
    document.addEventListener("focusin", handlePopoverFocusIn, true);
  }

  return () => {
    const index = popoverLayers.findIndex((candidate) => candidate.id === layer.id);
    if (index >= 0) popoverLayers.splice(index, 1);
    if (popoverLayers.length === 0) {
      document.removeEventListener("pointerdown", handlePopoverPointerDown, true);
      document.removeEventListener("mousedown", handlePopoverMouseDown, true);
      document.removeEventListener("keydown", handlePopoverKeyDown, true);
      document.removeEventListener("focusin", handlePopoverFocusIn, true);
    }
  };
}

export function focusPopoverContentElement(element: HTMLElement | null | undefined) {
  if (!element) return;
  element.focus({ preventScroll: true });
  element.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}

export type PopoverPlacement = "bottom-start" | "bottom-end" | "top-end";
export type PopoverInitialFocus = "none" | "first" | "container";

export type PopoverTriggerProps = Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "children" | "type" | "aria-expanded" | "aria-controls"
>;

interface PopoverBaseProps {
  trigger: ReactNode;
  triggerProps?: PopoverTriggerProps;
  children: ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  placement?: PopoverPlacement;
  initialFocus?: PopoverInitialFocus;
  dismissOnFocusLeave?: boolean;
  matchTriggerWidth?: boolean;
  className?: string;
  /** Tooltip for an icon-only trigger; hidden while the popover is open. */
  tooltip?: ReactNode;
  tooltipPosition?: TooltipPosition;
}

type PopoverSemanticProps =
  | {
      role?: undefined;
      "aria-label"?: never;
      "aria-labelledby"?: never;
    }
  | {
      role: AriaRole;
      "aria-label": string;
      "aria-labelledby"?: never;
    }
  | {
      role: AriaRole;
      "aria-label"?: never;
      "aria-labelledby": string;
    };

export type PopoverProps = PopoverBaseProps & PopoverSemanticProps;

interface PopoverPosition {
  left: number;
  top: number;
  minWidth?: number;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), Math.max(minimum, maximum));
}

export function Popover({
  trigger,
  triggerProps,
  children,
  open,
  defaultOpen = false,
  onOpenChange,
  placement = "bottom-start",
  initialFocus = "first",
  dismissOnFocusLeave = false,
  matchTriggerWidth = false,
  role,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  className,
  tooltip,
  tooltipPosition,
}: PopoverProps) {
  const parentLayerId = useContext(PopoverLayerContext);
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const isOpen = open ?? uncontrolledOpen;
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  const [portalHost, setPortalHost] = useState<HTMLElement | null>(null);
  const setAnchor = useCallback((element: HTMLButtonElement | null) => {
    anchorRef.current = element;
    setPortalHost(element?.closest("dialog") ?? null);
  }, []);
  const contentRef = useRef<HTMLDivElement>(null);
  // Safari does not focus buttons on click, so the list can close between pointerdown and click
  // (focus/outside dismissal); remember the state at pointerdown so that click does not reopen it.
  const openAtPointerDownRef = useRef(false);
  const wasOpenRef = useRef(false);
  const restoreFocusOnCloseRef = useRef(true);
  const dismissRef = useRef<(reason: PopoverDismissReason) => void>(() => undefined);
  const popoverId = useId();
  const [position, setPosition] = useState<PopoverPosition>({ left: 0, top: 0 });

  function setOpen(nextOpen: boolean, restoreFocusOnClose = true) {
    restoreFocusOnCloseRef.current = restoreFocusOnClose;
    if (open === undefined) setUncontrolledOpen(nextOpen);
    onOpenChange?.(nextOpen);
  }

  useLayoutEffect(() => {
    dismissRef.current = (reason) => setOpen(false, reason === "escape");
  });

  useLayoutEffect(() => {
    if (isOpen) {
      wasOpenRef.current = true;
      return;
    }
    if (!wasOpenRef.current) return;
    wasOpenRef.current = false;
    if (restoreFocusOnCloseRef.current) anchorRef.current?.focus({ preventScroll: true });
    restoreFocusOnCloseRef.current = true;
  }, [isOpen]);

  useLayoutEffect(() => {
    if (!isOpen) return;

    function updatePosition() {
      const anchor = anchorRef.current?.getBoundingClientRect();
      const content = contentRef.current?.getBoundingClientRect();
      if (!anchor || !content) return;

      const contentWidth = matchTriggerWidth
        ? Math.max(content.width, anchor.width)
        : content.width;
      const preferredLeft =
        placement === "bottom-end" || placement === "top-end"
          ? anchor.right - contentWidth
          : anchor.left;
      // An anchor that already sits closer to the edge than the margin (the 4px frame of a panel
      // header) is not pushed further in: the popover keeps its edges.
      const marginStart = clamp(anchor.left, 0, VIEWPORT_MARGIN_PX);
      const marginEnd = clamp(window.innerWidth - anchor.right, 0, VIEWPORT_MARGIN_PX);
      const left = clamp(preferredLeft, marginStart, window.innerWidth - contentWidth - marginEnd);
      const below = anchor.bottom + POPOVER_GAP_PX;
      const above = anchor.top - content.height - POPOVER_GAP_PX;
      const fitsBelow = below + content.height <= window.innerHeight - VIEWPORT_MARGIN_PX;
      const fitsAbove = above >= VIEWPORT_MARGIN_PX;
      const preferredTop =
        placement === "top-end"
          ? fitsAbove || !fitsBelow
            ? above
            : below
          : fitsBelow || !fitsAbove
            ? below
            : above;
      const top = clamp(
        preferredTop,
        VIEWPORT_MARGIN_PX,
        window.innerHeight - content.height - VIEWPORT_MARGIN_PX,
      );
      setPosition(matchTriggerWidth ? { left, top, minWidth: anchor.width } : { left, top });
    }

    updatePosition();
    // Content that grows or shrinks while open (a filtered list, late content) moves it again.
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updatePosition);
    if (contentRef.current) observer?.observe(contentRef.current);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [isOpen, matchTriggerWidth, placement, portalHost]);

  useLayoutEffect(() => {
    if (!isOpen) return;
    return registerPopoverLayer({
      id: popoverId,
      parentId: parentLayerId,
      dismissOnFocusLeave,
      contains: (target) =>
        Boolean(
          anchorRef.current?.contains(target) ||
          contentRef.current?.contains(target) ||
          isLabelOfAnchor(target, anchorRef.current),
        ),
      isTriggerLabel: (target) => isLabelOfAnchor(target, anchorRef.current),
      containsFocus: (target) =>
        Boolean(anchorRef.current?.contains(target) || contentRef.current?.contains(target)),
      dismiss: (reason) => dismissRef.current(reason),
    });
  }, [dismissOnFocusLeave, isOpen, parentLayerId, popoverId]);

  useLayoutEffect(() => {
    if (!isOpen || initialFocus === "none") return;
    const content = contentRef.current;
    if (!content) return;
    if (initialFocus === "container") {
      focusPopoverContentElement(content);
      return;
    }
    const requested = content.querySelector<HTMLElement>('[data-popover-autofocus="true"]');
    const first = requested ?? content.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
    focusPopoverContentElement(first);
    // portalHost: with defaultOpen inside a dialog the content remounts once the host is known.
  }, [initialFocus, isOpen, portalHost]);

  function handleContentKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.defaultPrevented || !dismissOnFocusLeave || event.key !== "Tab") return;
    const content = contentRef.current;
    if (!content) return;
    const focusables = Array.from(content.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
      (element) => element.tabIndex >= 0 && !element.closest("[hidden]"),
    );
    if (focusables.length === 0) return;
    const current = document.activeElement;
    const first = focusables[0];
    const last = focusables.at(-1);

    if (event.shiftKey && current === first) {
      const tabStops = documentTabStopsOutside(content);
      const anchor = anchorRef.current;
      const anchorIndex = anchor ? tabStops.indexOf(anchor) : -1;
      const previous = anchorIndex > 0 ? tabStops[anchorIndex - 1] : undefined;
      if (!previous) {
        setOpen(false, false);
        return;
      }
      event.preventDefault();
      setOpen(false, false);
      previous.focus({ preventScroll: true });
      return;
    }
    if (event.shiftKey || current !== last) return;

    const tabStops = documentTabStopsOutside(content);
    const anchor = anchorRef.current;
    const anchorIndex = anchor ? tabStops.indexOf(anchor) : -1;
    const next = anchorIndex >= 0 ? tabStops[anchorIndex + 1] : undefined;
    if (!next) {
      setOpen(false, false);
      return;
    }
    event.preventDefault();
    setOpen(false, false);
    next.focus({ preventScroll: true });
  }

  const {
    onClick: originalOnClick,
    onPointerDown: originalOnPointerDown,
    onPointerCancel: originalOnPointerCancel,
    onPointerLeave: originalOnPointerLeave,
    className: triggerClassName,
    ...buttonProps
  } = triggerProps ?? {};

  const triggerButton = (
    <button
      ref={setAnchor}
      {...buttonProps}
      data-focus-owner={popoverId}
      type="button"
      className={[styles.trigger, triggerClassName].filter(Boolean).join(" ")}
      aria-expanded={isOpen}
      aria-controls={isOpen ? popoverId : undefined}
      onPointerDown={(event) => {
        openAtPointerDownRef.current = isOpen;
        originalOnPointerDown?.(event);
      }}
      onPointerCancel={(event) => {
        openAtPointerDownRef.current = false;
        originalOnPointerCancel?.(event);
      }}
      onPointerLeave={(event) => {
        openAtPointerDownRef.current = false;
        originalOnPointerLeave?.(event);
      }}
      onClick={(event) => {
        const openedAtPointerDown = openAtPointerDownRef.current;
        openAtPointerDownRef.current = false;
        originalOnClick?.(event);
        if (!event.defaultPrevented) setOpen(openedAtPointerDown ? false : !isOpen);
      }}
    >
      {trigger}
    </button>
  );

  return (
    <>
      {tooltip ? (
        <Tooltip content={tooltip} position={tooltipPosition} suppressed={isOpen}>
          {triggerButton}
        </Tooltip>
      ) : (
        triggerButton
      )}
      {isOpen &&
        createPortal(
          <PopoverLayerContext.Provider value={popoverId}>
            <div
              ref={contentRef}
              id={popoverId}
              data-focus-portal={popoverId}
              role={role}
              aria-label={ariaLabel}
              aria-labelledby={ariaLabelledBy}
              tabIndex={initialFocus === "container" ? -1 : undefined}
              className={[styles.content, className].filter(Boolean).join(" ")}
              style={position}
              onKeyDown={handleContentKeyDown}
            >
              {children}
            </div>
          </PopoverLayerContext.Provider>,
          // Inside a dialog the content must live in the dialog: a modal dialog sits in the top
          // layer and makes everything else inert, and a focus trap would reject outside focus.
          portalHost ?? document.body,
        )}
    </>
  );
}
