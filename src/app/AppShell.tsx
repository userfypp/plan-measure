import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { AppErrorNotification } from "./state";
import { AppBar, type AppBarProps } from "./AppBar";
import { Button } from "../components/ui";
import { useManagedTabNavigation } from "../components/ui/tabNavigation";
import styles from "./AppShell.module.css";

type StatusTone = "error" | "warning" | "info";

interface AppShellProps extends AppBarProps {
  interactionBlocked?: boolean;
  saveStatus?: ReactNode;
  children: ReactNode;
  statusMessage?: string | null;
  statusTone?: StatusTone;
  statusAutoDismiss?: boolean;
  statusActions?: ReactNode;
  onDismissStatus?: () => void;
  updateNotice?: ReactNode;
  noticeMessage?: string | null;
  noticeActions?: ReactNode;
  onDismissNotice?: () => void;
  errorNotifications?: readonly AppErrorNotification[];
  onDismissError?: (id: number) => void;
}

export function AppShell({
  interactionBlocked = false,
  saveStatus,
  children,
  statusMessage,
  statusTone = "error",
  statusAutoDismiss,
  statusActions,
  onDismissStatus,
  updateNotice,
  noticeMessage,
  noticeActions,
  onDismissNotice,
  errorNotifications = [],
  onDismissError,
  ...appBarProps
}: AppShellProps) {
  const tabNavigationRootRef = useRef<HTMLDivElement>(null);
  useManagedTabNavigation(tabNavigationRootRef);

  return (
    <div
      inert={interactionBlocked}
      aria-busy={interactionBlocked || undefined}
      ref={tabNavigationRootRef}
      className={styles.appShell}
      data-tab-navigation-root
    >
      <AppBar {...appBarProps} />
      <div className={styles.content}>
        {(statusMessage || noticeMessage || updateNotice || errorNotifications.length > 0) && (
          <div className={styles.statusRow}>
            {statusMessage && (
              <StatusNotification
                key={`status:${statusMessage}`}
                message={statusMessage}
                tone={statusTone}
                autoDismiss={statusAutoDismiss}
                actions={statusActions}
                onDismiss={onDismissStatus}
              />
            )}
            {noticeMessage && (
              <StatusNotification
                key={`notice:${noticeMessage}`}
                message={noticeMessage}
                tone="info"
                actions={noticeActions}
                onDismiss={onDismissNotice}
              />
            )}
            {updateNotice}
            {errorNotifications.map(({ id, message }) => (
              <StatusNotification
                key={id}
                message={message}
                tone="error"
                onDismiss={onDismissError ? () => onDismissError(id) : undefined}
              />
            ))}
          </div>
        )}
        {children}
        {saveStatus && <div className={styles.saveStatus}>{saveStatus}</div>}
      </div>
    </div>
  );
}

function StatusNotification({
  message,
  tone,
  actions,
  onDismiss,
  autoDismiss = true,
}: {
  message: string;
  tone: StatusTone;
  actions?: ReactNode;
  onDismiss?: () => void;
  autoDismiss?: boolean;
}) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const dismissible = autoDismiss && Boolean(onDismiss);
  const dismiss = useEffectEvent(() => onDismiss?.());

  useEffect(() => {
    if (!dismissible || hovered || focused) return;
    const timer = window.setTimeout(dismiss, 8000);
    return () => window.clearTimeout(timer);
  }, [dismissible, hovered, focused]);

  return (
    <div
      className={[styles.status, styles[tone], actions ? styles.statusWithActions : ""]
        .filter(Boolean)
        .join(" ")}
      role={tone === "info" ? "status" : "alert"}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
    >
      <span>{message}</span>
      {onDismiss && (
        <Button variant="ghost" size="compact" className={styles.dismiss} onClick={onDismiss}>
          Dismiss
        </Button>
      )}
      {actions && <div className={styles.statusActions}>{actions}</div>}
    </div>
  );
}

export function LoadingOverlay({ children }: { children: ReactNode }) {
  useLayoutEffect(() => {
    // Keep browser shortcuts native while preventing application handlers from editing a loading project.
    const blockApplicationKey = (event: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      event.stopImmediatePropagation();
    };
    window.addEventListener("keydown", blockApplicationKey, true);
    return () => window.removeEventListener("keydown", blockApplicationKey, true);
  }, []);
  return (
    <div role="status" className={styles.loadingOverlay} data-app-loading>
      <span className={styles.loadingMessage}>{children}</span>
    </div>
  );
}
