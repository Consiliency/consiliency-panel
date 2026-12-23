// @vitest-environment happy-dom
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { deferred, makeSdk, render } from "./harness";

let sdk: ReturnType<typeof makeSdk>;

vi.mock("../PanelProvider", () => ({ usePanelContext: () => ({ sdk, panelElementRef: { current: null } }) }));

import { PanelChat } from "../chat/PanelChat";

const EDITED = { title: "Edited title", body: "Edited body", severity: "high" as const, kind: "bug" as const };

describe("submitting an approved draft", () => {
  beforeEach(() => {
    sdk = makeSdk();
    Element.prototype.scrollIntoView = () => {};
    sdk.conversation.state = {
      turns: [{ role: "user", content: "broken", timestamp: "t" }],
      phase: "drafting",
      questionIndex: 0,
      mode: "agentic",
      submissionId: "sub-1",
      draft: EDITED,
      attachmentUrls: [],
    };
  });

  it("does not submit when the draft was not saved, and can be retried", async () => {
    sdk.client.patchDraft.mockRejectedValueOnce(new Error("patchDraft failed (500)"));
    const view = await render(<PanelChat modeId="feedback" />);

    await view.click("Submit issue");
    expect(sdk.client.submit).not.toHaveBeenCalled();
    expect(sdk.client.streamProcess).not.toHaveBeenCalled();
    expect(view.container.querySelector(".panel-draft-error")?.textContent).toBe("patchDraft failed (500)");
    expect(view.container.querySelector<HTMLInputElement>(".panel-draft-title")?.value).toBe(EDITED.title);

    await view.click("Submit issue");
    expect(sdk.client.patchDraft).toHaveBeenLastCalledWith("sub-1", EDITED);
    expect(sdk.client.submit).toHaveBeenCalledOnce();
    expect(sdk.client.submit.mock.calls[0][0]).toMatchObject({ submissionId: "sub-1", useDraft: true, attachmentUrls: [] });
  });

  it("does not submit a draft that has no stored submission to save it to", async () => {
    sdk.conversation.setSubmissionId(undefined);
    const view = await render(<PanelChat modeId="feedback" />);
    await view.click("Submit issue");
    expect(sdk.client.submit).not.toHaveBeenCalled();
  });

  const REVISED = { ...EDITED, title: "Revised title" };
  const answer = { submissionId: "sub-1", toolCall: { type: "revise_draft", draft: REVISED }, knownFacts: {} };
  const submitButton = (view: Awaited<ReturnType<typeof render>>) =>
    view.container.querySelector<HTMLButtonElement>(".panel-draft-submit")!;
  const reviseInput = (view: Awaited<ReturnType<typeof render>>) =>
    view.container.querySelector<HTMLInputElement>(".panel-draft-revise-input")!;

  async function askToRevise(view: Awaited<ReturnType<typeof render>>) {
    const input = reviseInput(view);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "shorter");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
  }

  it("is blocked while the agent revises, then files the revision", async () => {
    const turn = deferred<typeof answer>();
    sdk.client.nextTurn.mockReturnValue(turn.promise);
    const view = await render(<PanelChat modeId="feedback" />);
    await askToRevise(view);
    expect(sdk.client.nextTurn).toHaveBeenCalledOnce();
    expect(submitButton(view).disabled).toBe(true);
    await view.click("Submit issue");
    expect(sdk.client.patchDraft).not.toHaveBeenCalled();

    await act(async () => turn.resolve(answer));
    expect(submitButton(view).disabled).toBe(false);
    await view.click("Submit issue");
    expect(sdk.client.patchDraft).toHaveBeenLastCalledWith("sub-1", REVISED);
    expect(sdk.client.submit).toHaveBeenCalledOnce();
  });

  it("is blocked in a reopened panel too, and shows the revision before filing it", async () => {
    const turn = deferred<typeof answer>();
    sdk.client.nextTurn.mockReturnValue(turn.promise);
    const closed = await render(<PanelChat modeId="feedback" />);
    await askToRevise(closed);
    await closed.unmount();

    const view = await render(<PanelChat modeId="feedback" />);
    await view.click("Submit issue");
    expect(view.container.querySelector(".panel-draft-error")?.textContent).toContain("still revising");
    await act(async () => turn.resolve(answer));
    await view.click("Submit issue");
    expect(sdk.client.patchDraft).not.toHaveBeenCalled();
    expect(view.container.querySelector<HTMLInputElement>(".panel-draft-title")?.value).toBe(REVISED.title);

    await view.click("Submit issue");
    expect(sdk.client.patchDraft).toHaveBeenLastCalledWith("sub-1", REVISED);
    expect(sdk.client.submit).toHaveBeenCalledOnce();
  });

  it("blocks a revision while the draft is being submitted", async () => {
    const saved = deferred<void>();
    sdk.client.patchDraft.mockReturnValueOnce(saved.promise);
    const view = await render(<PanelChat modeId="feedback" />);
    await view.click("Submit issue");
    expect(reviseInput(view).disabled).toBe(true);
    await act(async () => saved.resolve());
    expect(sdk.client.submit).toHaveBeenCalledOnce();
  });
});
