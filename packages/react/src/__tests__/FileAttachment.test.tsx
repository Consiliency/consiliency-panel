// @vitest-environment happy-dom
import { act } from "react";
import { expect, it, vi } from "vitest";
import { deferred, makeSdk, render } from "./harness";

let sdk: ReturnType<typeof makeSdk>;

vi.mock("../PanelProvider", () => ({ usePanelContext: () => ({ sdk }) }));

import { FileAttachment } from "../input/FileAttachment";

it.each([[false, 1], [true, 0]])("a file is attached only to the conversation it was added in (left: %s)", async (left, count) => {
  sdk = makeSdk();
  const upload = deferred<string>();
  sdk.client.uploadAttachment.mockReturnValue(upload.promise);
  const view = await render(<FileAttachment onUploaded={() => {}} />);
  const input = view.container.querySelector("input")!;
  Object.defineProperty(input, "files", { value: [new File(["x"], "f.txt", { type: "text/plain" })] });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  if (left) sdk.conversation.newSession();
  await act(async () => upload.resolve("https://s/f.txt"));
  expect(sdk.conversation.state.attachmentUrls ?? []).toHaveLength(count);
});
