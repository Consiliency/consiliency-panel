import { beforeAll, expect, it, vi } from "vitest";
import { b } from "baml_client";

// Renders the prompts only: `b.request` builds the HTTP request and never sends it.
const METADATA = { url: "https://e.com", title: "T", userAgent: "U", viewport: { width: 1, height: 2 }, timestamp: "t" };
const INPUT = {
  transcript: [{ role: "user", content: "hello", timestamp: "t" }],
  metadata: METADATA,
  tier: "guest",
  repo_context: { labels: [{ name: "bug", color: "x", description: "Broken" }, { name: "area", color: "y" }] },
};
const CLASSIFICATION = { category: "bug", severity: "low", labels: [], requires_reproduction: false };
const ENRICHMENT = { relevant_files: [], related_issues: [], reproduction_steps: [] };

beforeAll(() => {
  for (const name of ["BAML_MODEL_CLASSIFY", "BAML_MODEL_FORMAT", "OPENAI_API_KEY", "OPENROUTER_API_KEY"]) {
    vi.stubEnv(name, "dummy");
  }
  return () => vi.unstubAllEnvs();
});

it("lists the repo's labels one per line for the classifier and the formatter", async () => {
  const list = /^\s*- bug: Broken\n\s*- area\n/m;
  const classify = JSON.stringify((await b.request.ClassifyIssue(INPUT)).body.json());
  const format = JSON.stringify((await b.request.FormatAsGitHubIssue(INPUT, CLASSIFICATION, ENRICHMENT, null)).body.json());
  expect(classify.replaceAll("\\n", "\n")).toMatch(list);
  expect(format.replaceAll("\\n", "\n")).toMatch(list);
  expect(format).not.toMatch(/panel_source|issue_markers|fix_suggestion/);
});
