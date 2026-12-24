import { act } from "react";
import { createRoot } from "react-dom/client";
import type { ReactElement } from "react";
import { vi } from "vitest";
import type { ProcessEvent } from "@consiliency/panel-types";
import { ConversationEngine, ModeRegistry } from "@consiliency/panel-core";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The real conversation engine over a fake backend. */
export function makeSdk() {
  const client = {
    uploadAttachment: vi.fn(async (_blob: Blob, name: string) => `https://s/${name}`),
    patchDraft: vi.fn(async (_id: string, _draft: unknown): Promise<string | undefined> => "v1"),
    submit: vi.fn(async (_payload: unknown) => ({ id: "sub-1" })),
    streamProcess: vi.fn(async (_id: string, _onEvent: (event: ProcessEvent) => void) => {}),
    nextTurn: vi.fn(),
  };
  const conversation = new ConversationEngine(new ModeRegistry());
  conversation.setClient(client as never);
  conversation.setContext({ repo: "o/r" });
  return {
    client,
    conversation,
    config: { repo: "o/r" },
    metadata: { collect: () => ({ url: "https://e.com" }), collectConsoleErrors: () => [], collectConsoleWarnings: () => [] },
  };
}

/** A promise that the test settles. */
export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

export async function render(element: ReactElement) {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  await act(async () => root.render(element));
  return {
    container,
    rerender: (next: ReactElement) => act(async () => root.render(next)),
    unmount: () => act(async () => root.unmount()),
    click: async (label: string) => {
      const button = [...container.querySelectorAll("button")].find(
        (b) => b.textContent?.trim() === label || b.getAttribute("aria-label") === label,
      );
      if (!button) throw new Error(`no button "${label}" in ${container.innerHTML}`);
      await act(async () => button.click());
    },
  };
}
