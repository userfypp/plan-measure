import { useId, useRef, useState } from "react";
import { Button, Dialog, Input } from "../components/ui";
import { cancelPasswordPrompt, submitPasswordPrompt } from "./pdfPasswordPromptActions";
import type { PasswordPromptRequest } from "./pdfPasswordPromptStore";

export default function PdfPasswordDialog({ prompt }: { prompt: PasswordPromptRequest }) {
  const field = useRef<HTMLInputElement>(null);
  const form = useId();
  const [password, setPassword] = useState("");
  return (
    <Dialog
      open
      size="small"
      title="Unlock PDF"
      initialFocus={field}
      onClose={cancelPasswordPrompt}
      actions={
        <>
          <Button variant="secondary" onClick={cancelPasswordPrompt}>
            Cancel
          </Button>
          <Button type="submit" form={form} disabled={prompt.submitting}>
            Open
          </Button>
        </>
      }
    >
      <form
        id={form}
        onSubmit={(event) => {
          event.preventDefault();
          if (!prompt.submitting) submitPasswordPrompt(password);
        }}
      >
        <Input
          ref={field}
          label="PDF password"
          type="password"
          autoComplete="off"
          required
          readOnly={prompt.submitting}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          description={prompt.name}
          error={prompt.incorrect ? "Incorrect password. Try again." : undefined}
        />
      </form>
    </Dialog>
  );
}
