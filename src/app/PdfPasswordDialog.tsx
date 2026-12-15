import { useId, useRef } from "react";
import { createRoot } from "react-dom/client";
import { Button, Dialog, Input } from "../components/ui";

interface Props {
  name: string;
  incorrect: boolean;
  answer: (password: string | null) => void;
}

function PdfPasswordDialog({ name, incorrect, answer }: Props) {
  const field = useRef<HTMLInputElement>(null);
  const form = useId();
  const cancel = () => answer(null);
  return (
    <Dialog
      open
      size="small"
      title="Unlock PDF"
      initialFocus={field}
      onClose={cancel}
      actions={
        <>
          <Button variant="secondary" onClick={cancel}>
            Cancel
          </Button>
          <Button type="submit" form={form}>
            Open
          </Button>
        </>
      }
    >
      <form
        id={form}
        onSubmit={(event) => {
          event.preventDefault();
          const input = field.current!;
          answer(input.value);
          input.value = "";
          input.focus();
        }}
      >
        <Input
          ref={field}
          label="PDF password"
          type="password"
          autoComplete="off"
          required
          description={name}
          error={incorrect ? "Incorrect password. Try again." : undefined}
        />
      </form>
    </Dialog>
  );
}

// Keep the modal outside the inert workspace while the active project is loading.
export function createPasswordPrompt(name: string, signal: AbortSignal) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let cancel: (() => void) | undefined;
  return {
    ask(incorrect: boolean) {
      return new Promise<string | null>((answer) => {
        if (cancel) signal.removeEventListener("abort", cancel);
        cancel = () => answer(null);
        signal.addEventListener("abort", cancel, { once: true });
        root.render(<PdfPasswordDialog name={name} incorrect={incorrect} answer={answer} />);
      });
    },
    close() {
      if (cancel) signal.removeEventListener("abort", cancel);
      root.unmount();
      host.remove();
    },
  };
}
