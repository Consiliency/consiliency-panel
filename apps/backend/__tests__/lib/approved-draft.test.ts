import { describe, expect, it, vi } from "vitest";
import type { IssueKind, IssueSeverity } from "@consiliency/panel-types";

vi.mock("baml_client", () => ({ b: {} }));

import { buildIssueFromDraft, getApprovedDraft } from "../../lib/approved-draft";

const METADATA = {
  url: "https://u:SECRET@example.com/a?token=SECRET#SECRET",
  title: "Page\n## Summary",
  userAgent: "Mozilla",
  viewport: { width: 10, height: 20 },
  timestamp: "2026-01-01T00:00:00Z",
  referrer: "",
};

function build(draft: { title?: string; body?: string; kind?: IssueKind; severity?: IssueSeverity }) {
  return buildIssueFromDraft({
    draft: { title: "T", body: "B", kind: "bug", severity: "low", ...draft },
    metadata: METADATA,
    routingTarget: "host_app",
    targetRepo: "o/r",
    componentHint: null,
    navigationSummary: undefined,
    attachments: [{ name: "screenshot-page-1.png", url: "https://s/1.png" }],
    consoleErrorCount: 2,
    consoleWarningCount: 0,
  });
}

describe("getApprovedDraft", () => {
  it("is null without a usable draft", () => {
    for (const metadata of [null, {}, { draft: null }, { draft: "x" }, { draft: { title: " ", body: "" } }]) {
      expect(getApprovedDraft(metadata)).toBeNull();
    }
  });

  it("closes kind and severity to the known values", () => {
    expect(getApprovedDraft({ draft: { title: "T", body: "B", kind: "toString", severity: "urgent" } }))
      .toEqual({ title: "T", body: "B", kind: "other", severity: "medium" });
  });

  it("takes a missing title from the body and redacts secrets", () => {
    const token = `ghp_${"a".repeat(36)}`;
    expect(getApprovedDraft({ draft: { title: "", body: `## Broken\n${token}`, kind: "bug", severity: "high" } }))
      .toMatchObject({ title: "Broken", body: "## Broken\n[redacted-github-token]" });
  });
});

describe("buildIssueFromDraft", () => {
  it.each([
    ["bug", "candidate", "bug"],
    ["feature", "candidate", "enhancement"],
    ["feedback", "deferred", "feedback"],
    ["other", "deferred", "priority:low"],
  ] as const)("maps kind %s", (kind, status, firstLabel) => {
    const issue = build({ kind });
    expect(issue.pipeline_handoff.status).toBe(status);
    expect(issue.labels[0]).toBe(firstLabel);
  });

  it.each([["blocker", "critical"], ["high", "high"], ["medium", "normal"], ["low", "low"]] as const)(
    "maps severity %s to priority %s",
    (severity, priority) => {
      const issue = build({ severity });
      expect(issue.priority).toBe(priority);
      expect(issue.labels).toContain(`priority:${priority}`);
    },
  );

  it("leaves fenced code alone and closes an open fence", () => {
    const { user_approved_details: details } = build({ body: "# Steps\n```sh\n# comment\n```\n## More\n~~~\nopen" }).issue_sections;
    expect(details).toContain("### Steps\n```sh\n# comment\n```\n### More\n~~~\nopen\n~~~");
  });

  it("keeps page data on one line and reports console output as counts", () => {
    const { environment, linked_evidence } = build({}).issue_sections;
    expect(environment).toContain("- URL: https://example.com/a\n");
    expect(environment).toContain("- Page title: Page ## Summary\n");
    expect(linked_evidence).toBe("- screenshot-page-1.png: https://s/1.png\n- Console errors captured: 2");
  });
});
