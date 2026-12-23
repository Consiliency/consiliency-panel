import React, { useReducer, useState } from "react";
import { captureScreenshot, blobToDataUrl } from "@consiliency/panel-core";
import { usePanelContext } from "../PanelProvider";
import { AnnotationEditor } from "./AnnotationEditor";

interface ScreenshotCaptureProps {
  onCaptured: (url: string) => void;
}

/** Screenshot button + annotation workflow */
export function ScreenshotCapture({ onCaptured }: ScreenshotCaptureProps) {
  const { sdk, panelElementRef } = usePanelContext();
  const [capturing, setCapturing] = useState(false);
  const [pending, setPending] = useState<{ dataUrl: string; panel?: Blob } | null>(null);
  const [thumbnail, setThumbnail] = useState<{ url: string; src: string } | null>(null);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  // Read from the conversation, not kept here: this component remounts (panel reopened, session
  // switched) while a capture is attached or uploading. While commenting, the old one is published.
  const getCaptureUrl = () => {
    const { screenshotUrl, phase } = sdk.conversation.state;
    return phase !== "commenting" || thumbnail?.url === screenshotUrl ? screenshotUrl : undefined;
  };
  const captureUrl = getCaptureUrl();
  const [error, setError] = useState<string | null>(null);

  const handleCapture = async () => {
    setCapturing(true);
    setError(null);
    try {
      const { page, panel } = await captureScreenshot({ panelEl: panelElementRef?.current ?? null });
      setPending({ dataUrl: await blobToDataUrl(page), panel });
    } catch {
      setError("Screenshot capture failed");
    } finally {
      setCapturing(false);
    }
  };

  /** Remove the page capture and the panel capture that was taken with it. */
  const removeCapture = () => {
    // Asked again: an upload started before a remount can land without rendering this component.
    const captureUrl = getCaptureUrl();
    if (!captureUrl) return;
    const attachments = sdk.conversation.state.attachmentUrls ?? [];
    const page = attachments.find((ref) => ref.url === captureUrl);
    const panelName = page?.name.replace("screenshot-page-", "screenshot-panel-");
    for (const ref of attachments) {
      if (ref.type === "screenshot" && ref.name === panelName) sdk.conversation.removeAttachment(ref.url);
    }
    sdk.conversation.removeAttachment(captureUrl);
    rerender();
  };

  const handleAnnotationDone = async (blob: Blob) => {
    const panel = pending?.panel;
    setPending(null);
    setError(null);
    // One capture at a time: this one replaces an attached one and any that is still uploading.
    removeCapture();
    const token = sdk.conversation.beginCapture();
    const ts = Date.now();
    const pageName = `screenshot-page-${ts}.png`;
    try {
      const url = await sdk.client.uploadAttachment(blob, pageName);
      if (!sdk.conversation.isCurrentCapture(token)) return;
      sdk.conversation.setScreenshotUrl(url);
      sdk.conversation.addAttachment({ url, type: "screenshot", name: pageName, screenshotKind: "page" });
      // Create object URL just for thumbnail display
      setThumbnail({ url, src: URL.createObjectURL(blob) });
      onCaptured(url);

      // Upload the panel capture in the background as a second attachment so
      // the routing agent can distinguish host-app bugs from panel-widget bugs.
      if (panel) {
        const panelName = `screenshot-panel-${ts}.png`;
        try {
          const panelUrl = await sdk.client.uploadAttachment(panel, panelName);
          // Removed (or another session opened) while this was uploading: drop it too.
          if (!sdk.conversation.state.attachmentUrls?.some((ref) => ref.url === url)) return;
          sdk.conversation.addAttachment({ url: panelUrl, type: "screenshot", name: panelName, screenshotKind: "panel" });
        } catch {
          /* panel upload failed — page screenshot still goes through */
        }
      }
    } catch {
      if (sdk.conversation.isCurrentCapture(token)) setError("Upload failed");
    }
  };

  return (
    <>
      {pending && (
        <AnnotationEditor
          imageDataUrl={pending.dataUrl}
          onDone={handleAnnotationDone}
          onCancel={() => setPending(null)}
        />
      )}
      {error && (
        <div className="panel-capture-error" role="alert">
          <span>{error}</span>
          <button onClick={() => setError(null)} aria-label="Dismiss">×</button>
        </div>
      )}
      {captureUrl ? (
        <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "0 0 8px" }}>
          <img src={thumbnail?.url === captureUrl ? thumbnail.src : captureUrl} alt="Screenshot" style={{ width: 48, height: 32, objectFit: "cover", borderRadius: 4, border: "1px solid var(--panel-border)" }} />
          <button
            onClick={removeCapture}
            style={{ fontSize: 11, background: "none", border: "none", cursor: "pointer", color: "var(--panel-fg)", opacity: 0.6 }}
          >
            Remove
          </button>
        </div>
      ) : (
        <button
          className="panel-attach-btn"
          aria-label="Add screenshot"
          onClick={handleCapture}
          disabled={capturing}
          title="Add screenshot"
        >
          {capturing ? (
            <span className="panel-spinner" />
          ) : (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <circle cx="8.5" cy="8.5" r="1.5" />
              <polyline points="21 15 16 10 5 21" />
            </svg>
          )}
        </button>
      )}
    </>
  );
}
