import {
  Component,
  lazy,
  useEffect,
  useState,
  type ComponentType,
  type ComponentProps,
  type ReactNode,
} from "react";
import styles from "./recoverableLazy.module.css";

class ModuleErrorBoundary extends Component<
  {
    children: ReactNode;
    name: string;
  },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed)
      return (
        <div role="alert" className={styles.error}>
          <p className={styles.title}>Could not open {this.props.name}</p>
          <p className={styles.message}>Reload the page to try again.</p>
        </div>
      );
    return this.props.children;
  }
}

/** Isolates a rejected lazy import so the rest of the app keeps its state; recovery is a page reload. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Matches React.lazy while retaining each component's inferred props.
export function recoverableLazy<C extends ComponentType<any>>(
  load: () => Promise<{ default: C }>,
  name: string,
  reveal: "suspense" | "direct" | (() => ReactNode) = "suspense",
) {
  let loaded: C | null = null;
  let pending: ReturnType<typeof load> | undefined;
  const remember = () =>
    (pending ??= load()
      .then((module) => {
        loaded = module.default;
        return module;
      })
      .finally(() => {
        pending = undefined;
      }));
  type Entry = ComponentType<ComponentProps<C>>;
  const Module = (
    reveal !== "suspense"
      ? function LoadOnMount(props: ComponentProps<C>) {
          const [Resolved, setResolved] = useState<Entry | null>(() => loaded);
          useEffect(() => {
            if (Resolved) return;
            let current = true;
            void remember().then(
              ({ default: Component }) => {
                if (current) setResolved(() => Component);
              },
              (error: unknown) => {
                if (current)
                  setResolved(() => () => {
                    throw error;
                  });
              },
            );
            return () => {
              current = false;
            };
          }, [Resolved]);
          if (Resolved) return <Resolved {...props} />;
          return typeof reveal === "function" ? reveal() : null;
        }
      : lazy(remember)
  ) as Entry;
  function RecoverableLazyModule(props: ComponentProps<C>) {
    // Keep component identity stable across preloading and mounted renders. A direct
    // reveal can keep its own loading UI without waiting for a Suspense reveal.
    const [Resolved] = useState<ComponentType<ComponentProps<C>>>(() => loaded ?? Module);
    return (
      <ModuleErrorBoundary name={name}>
        <Resolved {...props} />
      </ModuleErrorBoundary>
    );
  }
  /** Downloads the module ahead of use; later mounts then render without suspending. */
  RecoverableLazyModule.preload = (): Promise<void> =>
    loaded ? Promise.resolve() : remember().then(() => undefined);
  return RecoverableLazyModule;
}
