// @vitest-environment happy-dom
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeSdk, render } from "./harness";

let sdk: ReturnType<typeof makeSdk>;

vi.mock("../PanelProvider", () => ({ usePanelContext: () => ({ sdk, panelElementRef: { current: null } }) }));
vi.mock("@consiliency/panel-core", async (original) => ({
  ...(await original<typeof import("@consiliency/panel-core")>()),
  captureScreenshot: async () => ({ page: new Blob(["page"]), panel: new Blob(["panel"]) }),
  blobToDataUrl: async () => "data:image/png;base64,",
}));
vi.mock("../capture/AnnotationEditor", () => ({
  AnnotationEditor: ({ onDone }: { onDone: (blob: Blob) => void }) => (
    <button onClick={() => onDone(new Blob(["annotated"]))}>Done</button>
  ),
}));

import { ScreenshotCapture } from "../capture/ScreenshotCapture";

const FILE = { url: "https://s/f.pdf", type: "file" as const, name: "f.pdf" };
const kinds = () => sdk.conversation.state.attachmentUrls?.map((a) => a.screenshotKind ?? a.type);

async function capture() {
  const view = await render(<ScreenshotCapture onCaptured={() => {}} />);
  await view.click("Add screenshot");
  await view.click("Done");
  return view;
}

describe("removing a capture", () => {
  beforeEach(() => {
    sdk = makeSdk();
    sdk.conversation.addAttachment(FILE);
  });

  it("removes the page and the panel attachment, and leaves other files", async () => {
    const view = await capture();
    expect(kinds()).toEqual(["file", "page", "panel"]);
    await view.click("Remove");
    expect(sdk.conversation.state.attachmentUrls).toEqual([FILE]);
    expect(sdk.conversation.state.screenshotUrl).toBeUndefined();
  });

  it("drops the panel capture that finishes uploading after the removal", async () => {
    let finishPanel = (_url: string) => {};
    sdk.client.uploadAttachment.mockImplementation((_blob, name) =>
      name.startsWith("screenshot-panel-")
        ? new Promise<string>((resolve) => { finishPanel = resolve; })
        : Promise.resolve(`https://s/${name}`),
    );
    const view = await capture();
    await view.click("Remove");
    await act(async () => finishPanel("https://s/late-panel.png"));
    expect(sdk.conversation.state.attachmentUrls).toEqual([FILE]);
  });

  it("is still possible after the panel was closed and opened again", async () => {
    await (await capture()).unmount();
    const reopened = await render(<ScreenshotCapture onCaptured={() => {}} />);
    await reopened.click("Remove");
    expect(sdk.conversation.state.attachmentUrls).toEqual([FILE]);
  });
});
