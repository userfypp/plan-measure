/* @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PasswordPromptHost } from "./PdfPasswordPromptHost";
import PdfPasswordDialog from "./PdfPasswordDialog";
import { createPasswordPrompt, registerPasswordPrompt } from "./pdfPasswordPromptActions";
import { stubDialogMethods } from "../test/domTestUtils";

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let restoreDialogMethods = () => {};

function button(text: string): HTMLButtonElement {
  const match = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
    (candidate) => candidate.textContent?.trim() === text,
  );
  if (!match) throw new Error(`Button ${text} was not rendered.`);
  return match;
}

function passwordField(): HTMLInputElement {
  const field = document.querySelector<HTMLInputElement>('dialog input[type="password"]');
  if (!field) throw new Error("Password field was not rendered.");
  return field;
}

function setPassword(value: string) {
  const field = passwordField();
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function submit() {
  act(() => button("Open").click());
}

function openPrompt(signal: AbortSignal, abort: () => void = vi.fn()) {
  const prompt = createPasswordPrompt("ground-floor.pdf", signal, abort);
  let answer!: Promise<string | null>;
  act(() => {
    answer = prompt.ask(false);
  });
  return { prompt, answer };
}

beforeEach(() => {
  (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  restoreDialogMethods = stubDialogMethods();
  registerPasswordPrompt(PdfPasswordDialog);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(<PasswordPromptHost />));
});

afterEach(() => {
  act(() => root?.unmount());
  restoreDialogMethods();
  container?.remove();
  root = null;
  container = null;
});

describe("PdfPasswordDialog", () => {
  it("asks for the password inside the app tree and resolves the submitted value", async () => {
    const { answer } = openPrompt(new AbortController().signal);

    expect(document.querySelector("dialog[open]")).not.toBeNull();
    expect(document.body.textContent).toContain("Unlock PDF");
    expect(document.body.textContent).toContain("ground-floor.pdf");

    setPassword("secret");
    submit();

    await expect(answer).resolves.toBe("secret");
    expect(button("Open").disabled).toBe(true);
    expect(passwordField().readOnly).toBe(true);
  });

  it("reopens empty with the incorrect-password error on the retry round", async () => {
    const { prompt, answer } = openPrompt(new AbortController().signal);

    setPassword("wrong");
    submit();
    await expect(answer).resolves.toBe("wrong");

    let retry!: Promise<string | null>;
    act(() => {
      retry = prompt.ask(true);
    });

    expect(document.body.textContent).toContain("Incorrect password. Try again.");
    expect(passwordField().value).toBe("");
    expect(button("Open").disabled).toBe(false);

    act(() => button("Cancel").click());
    await expect(retry).resolves.toBeNull();
    prompt.close();
    expect(document.querySelector("dialog[open]")).toBeNull();
  });

  it("cancels the whole opening, not only the answered round, while a password is checked", async () => {
    const abort = vi.fn();
    const { prompt, answer } = openPrompt(new AbortController().signal, abort);

    setPassword("secret");
    submit();
    await expect(answer).resolves.toBe("secret");

    act(() => button("Cancel").click());

    expect(abort).toHaveBeenCalledOnce();
    expect(document.querySelector("dialog[open]")).toBeNull();
    prompt.close();
  });

  it("answers an already-aborted signal without rendering the dialog", async () => {
    const controller = new AbortController();
    controller.abort();
    const prompt = createPasswordPrompt("plan.pdf", controller.signal, vi.fn());

    let answer!: Promise<string | null>;
    act(() => {
      answer = prompt.ask(false);
    });

    await expect(answer).resolves.toBeNull();
    expect(document.querySelector("dialog[open]")).toBeNull();
    prompt.close();
  });

  it("closes and answers null when the opening is aborted", async () => {
    const controller = new AbortController();
    const { prompt, answer } = openPrompt(controller.signal);

    act(() => controller.abort());

    await expect(answer).resolves.toBeNull();
    expect(document.querySelector("dialog[open]")).toBeNull();
    prompt.close();
  });
});
