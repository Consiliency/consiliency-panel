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
    expect(sdk.client.submit.mock.calls[0][0]).toMatchObject({ submissionId: "sub-1", useDraft: true, draftVersion: "v1", attachmentUrls: [] });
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
    const saved = deferred<string>();
    sdk.client.patchDraft.mockReturnValueOnce(saved.promise);
    const view = await render(<PanelChat modeId="feedback" />);
    await view.click("Submit issue");
    expect(reviseInput(view).disabled).toBe(true);
    await act(async () => saved.resolve("v1"));
    expect(sdk.client.submit).toHaveBeenCalledOnce();
  });

  const FILED = { type: "completed", message: "", issueUrl: "https://github.com/o/r/issues/7", issueNumber: 7 } as const;
  const errorText = (view: Awaited<ReturnType<typeof render>>) => view.container.querySelector(".panel-draft-error")?.textContent;

  it("cannot be submitted or revised again in a panel reopened during the submission", async () => {
    const saved = deferred<string>();
    sdk.client.patchDraft.mockReturnValueOnce(saved.promise);
    sdk.client.streamProcess.mockImplementation(async (_id, onEvent) => onEvent(FILED));
    const closed = await render(<PanelChat modeId="feedback" />);
    await closed.click("Submit issue");
    await closed.unmount();

    const view = await render(<PanelChat modeId="feedback" />);
    await view.click("Submit issue");
    expect(errorText(view)).toContain("already being submitted");
    await askToRevise(view);
    expect(errorText(view)).toContain("already being submitted");
    expect(reviseInput(view).value).toBe("shorter");
    expect(sdk.client.nextTurn).not.toHaveBeenCalled();

    await act(async () => saved.resolve("v1"));
    expect(sdk.client.patchDraft).toHaveBeenCalledOnce();
    expect(sdk.client.submit).toHaveBeenCalledOnce();

    // The reopened panel did not see the result; it shows it instead of filing the draft again.
    await view.click("Submit issue");
    expect(view.container.textContent).toContain("Issue created!");
    expect(sdk.client.submit).toHaveBeenCalledOnce();
  });

  it("submits nothing when another conversation is opened while the draft is being saved", async () => {
    const saved = deferred<string>();
    sdk.client.patchDraft.mockReturnValueOnce(saved.promise);
    const view = await render(<PanelChat modeId="feedback" />);
    await view.click("Submit issue");
    sdk.conversation.newSession();
    const other = { ...EDITED, title: "Other draft" };
    sdk.conversation.state = { ...sdk.conversation.state, submissionId: "sub-2", draft: other };

    await act(async () => saved.resolve("v1"));
    expect(sdk.client.patchDraft.mock.calls).toEqual([["sub-1", EDITED]]);
    expect(sdk.client.submit).not.toHaveBeenCalled();
    expect(sdk.client.streamProcess).not.toHaveBeenCalled();
    expect(sdk.conversation.state).toMatchObject({ submissionId: "sub-2", draft: other });
    expect(sdk.conversation.isSubmitting()).toBe(false);
  });

  it("finishes an accepted submission after another conversation was opened, without touching that one", async () => {
    await sdk.conversation.start("feedback");
    sdk.conversation.state = { ...sdk.conversation.state, phase: "drafting", turns: [{ role: "user", content: "broken", timestamp: "t" }] };
    const first = sdk.conversation.getCurrentSessionId();
    const accepted = deferred<{ id: string }>();
    sdk.client.submit.mockReturnValueOnce(accepted.promise);
    sdk.client.streamProcess.mockImplementation(async (_id, onEvent) => onEvent(FILED));
    const view = await render(<PanelChat modeId="feedback" />);
    await view.click("Submit issue");
    sdk.conversation.newSession();
    sdk.conversation.setSubmissionId("sub-2");

    await act(async () => accepted.resolve({ id: "sub-1" }));
    expect(sdk.client.streamProcess.mock.calls[0][0]).toBe("sub-1");
    expect(sdk.conversation.state).toMatchObject({ phase: "greeting", submissionId: "sub-2" });
    sdk.conversation.switchToSession(first);
    expect(sdk.conversation.state).toMatchObject({ phase: "submitted", issueNumber: 7 });
  });

  it("picks an accepted submission up again when its progress was lost, but only unchanged", async () => {
    sdk.client.streamProcess.mockRejectedValueOnce(new Error("network"));
    const view = await render(<PanelChat modeId="feedback" />);
    await view.click("Submit issue");
    expect(errorText(view)).toBe("network");

    const closed = Object.assign(new Error("patchDraft failed (409)"), { status: 409 });
    sdk.client.patchDraft.mockRejectedValue(closed);
    await view.click("Submit issue");
    expect(sdk.client.submit).toHaveBeenCalledOnce();
    expect(sdk.client.streamProcess).toHaveBeenCalledTimes(2);

    sdk.conversation.updateDraft({ ...EDITED, title: "Changed since" });
    await view.click("Submit issue"); // shows the change
    await view.click("Submit issue");
    expect(errorText(view)).toBe("patchDraft failed (409)");
    expect(sdk.client.streamProcess).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["is picked up again when the answer to submit was lost", undefined, 1],
    ["is picked up again after a gateway error", 504, 1],
    ["is not taken for accepted when it was refused", 409, 0],
  ])("a submission %s", async (_name, status, processed) => {
    sdk.client.submit.mockRejectedValueOnce(Object.assign(new Error("submit failed"), { status }));
    const view = await render(<PanelChat modeId="feedback" />);
    await view.click("Submit issue");
    expect(errorText(view)).toBe("submit failed");

    sdk.client.patchDraft.mockRejectedValue(Object.assign(new Error("closed"), { status: 409 }));
    await view.click("Submit issue");
    expect(sdk.client.streamProcess).toHaveBeenCalledTimes(processed);
    expect(sdk.client.submit).toHaveBeenCalledOnce();
  });

  it("shows why a revision failed and keeps the request", async () => {
    sdk.client.nextTurn.mockRejectedValue(new Error("nextTurn failed (409)"));
    const view = await render(<PanelChat modeId="feedback" />);
    await askToRevise(view);
    expect(errorText(view)).toBe("nextTurn failed (409)");
    expect(reviseInput(view).value).toBe("shorter");
  });
});
