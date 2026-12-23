// @vitest-environment happy-dom
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { deferred, makeSdk, render } from "./harness";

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

describe("a page upload that finishes late", () => {
  let uploads: Array<ReturnType<typeof deferred<string>>>;
  const finish = (i: number, url: string) => act(async () => uploads[i].resolve(url));
  const urls = () => sdk.conversation.state.attachmentUrls?.map((a) => a.url) ?? [];

  beforeEach(() => {
    sdk = makeSdk();
    uploads = [];
    // Page uploads wait for the test; panel uploads finish at once.
    sdk.client.uploadAttachment.mockImplementation((_blob, name) => {
      if (name.startsWith("screenshot-panel-")) return Promise.resolve("https://s/panel.png");
      const upload = deferred<string>();
      uploads.push(upload);
      return upload.promise;
    });
  });

  it("is dropped when a newer capture was started, in either order", async () => {
    const view = await capture();
    await view.click("Add screenshot");
    await view.click("Done");
    await finish(1, "https://s/second.png");
    await finish(0, "https://s/first.png");
    expect(urls()).toEqual(["https://s/second.png", "https://s/panel.png"]);
    expect(sdk.conversation.state.screenshotUrl).toBe("https://s/second.png");

    await view.click("Remove");
    expect(urls()).toEqual([]);
  });

  it("is replaced when it lands while the next capture is being annotated", async () => {
    const view = await capture();
    await view.click("Add screenshot");
    await finish(0, "https://s/first.png");
    await view.click("Done");
    await finish(1, "https://s/second.png");
    expect(urls()).toEqual(["https://s/second.png", "https://s/panel.png"]);
  });

  it.each([
    ["a new session", () => { sdk.conversation.newSession(); }],
    ["a reset conversation", () => { sdk.conversation.reset(); }],
  ])("does not reach %s", async (_name, change) => {
    const view = await capture();
    change();
    await finish(0, "https://s/late.png");
    expect(urls()).toEqual([]);
    expect(sdk.conversation.state.screenshotUrl).toBeUndefined();
    expect(sdk.client.uploadAttachment).toHaveBeenCalledOnce();
    expect(view.container.textContent).not.toContain("Remove");
  });

  it("is replaced when it lands in a reopened panel while the next capture is being annotated", async () => {
    await (await capture()).unmount();
    const reopened = await render(<ScreenshotCapture onCaptured={() => {}} />);
    await reopened.click("Add screenshot");
    await finish(0, "https://s/first.png");
    await reopened.click("Done");
    await finish(1, "https://s/second.png");
    expect(urls()).toEqual(["https://s/second.png", "https://s/panel.png"]);
  });

  it("can be removed when the panel was reopened meanwhile", async () => {
    await (await capture()).unmount();
    const reopened = await render(<ScreenshotCapture onCaptured={() => {}} />);
    await finish(0, "https://s/late.png");
    await reopened.rerender(<ScreenshotCapture onCaptured={() => {}} />);
    await reopened.click("Remove");
    expect(urls()).toEqual([]);
  });

  it("does not report the failure of a superseded upload", async () => {
    const view = await capture();
    await view.click("Add screenshot");
    await view.click("Done");
    await act(async () => uploads[0].reject(new Error("network")));
    expect(view.container.querySelector("[role=alert]")).toBeNull();
    await act(async () => uploads[1].reject(new Error("network")));
    expect(view.container.querySelector("[role=alert]")).not.toBeNull();
  });
});
