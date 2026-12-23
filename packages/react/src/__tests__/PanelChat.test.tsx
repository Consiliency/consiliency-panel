// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeSdk, render } from "./harness";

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
});
