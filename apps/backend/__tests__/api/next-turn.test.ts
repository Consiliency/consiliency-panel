import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/ratelimit", () => ({
  isRateLimited: vi.fn().mockResolvedValue(false),
  tooManyRequests: () => Response.json({}, { status: 429 }),
}));
vi.mock("../../lib/auth", () => ({
  validateApiKey: vi.fn().mockResolvedValue({ productKey: "test", maxTier: "guest" }),
  resolveUserTier: vi.fn(),
  unauthorized: () => Response.json({}, { status: 401 }),
}));
vi.mock("../../lib/supabase", () => ({ getServiceSupabase: vi.fn() }));
vi.mock("baml_client", () => ({
  b: { IsOnTopic: vi.fn(), UpdateKnownFacts: vi.fn(), NextTurn: vi.fn(), DraftIssue: vi.fn() },
}));

import { b } from "baml_client";
import { POST } from "../../app/v1/panel/next-turn/route";
import * as supabaseLib from "../../lib/supabase";

const DRAFT = { title: "Export fails", body: "Nothing happens", severity: "high", kind: "bug" };

/** One stored submission. A write whose filters do not match it changes nothing, as in the database. */
function mockSupabase(metadata: Record<string, unknown>, status = "drafting") {
  const row: Record<string, unknown> = { id: "sub-1", product_key: "test", status, metadata, known_facts: {} };
  const update = vi.fn();
  const from = () => {
    let values: Record<string, unknown> | null = null;
    let matches = true;
    const run = () => {
      if (values && matches) { update(values); Object.assign(row, values); }
      return { data: matches ? { ...row } : null, error: null };
    };
    const query = {
      select: () => query,
      insert: () => query,
      update: (v: Record<string, unknown>) => { values = v; return query; },
      eq: (column: string, value: unknown) => { matches &&= row[column] === value; return query; },
      in: (column: string, allowed: unknown[]) => { matches &&= allowed.includes(row[column]); return query; },
      single: async () => run(),
      maybeSingle: async () => run(),
      then: (resolve: (result: unknown) => void) => resolve(run()),
    };
    return query;
  };
  vi.mocked(supabaseLib.getServiceSupabase).mockReturnValue({ from } as never);
  return { update, row };
}

function post(userMessages: number) {
  const transcript = Array.from({ length: userMessages }, (_, i) => [
    { role: "assistant", content: `question ${i}`, timestamp: "t" },
    { role: "user", content: `answer ${i}`, timestamp: "t" },
  ]).flat();
  return POST(new Request("https://panel.example/v1/panel/next-turn", {
    method: "POST",
    body: JSON.stringify({
      submissionId: "sub-1",
      userText: "answer",
      selectedModelId: "gemini-3.1-flash-lite",
      repo: "o/r",
      metadata: { url: "https://example.com/a?token=SECRET#SECRET" },
      transcript,
    }),
  }));
}

async function turn(userMessages: number) {
  const res = await post(userMessages);
  expect(res.status).toBe(200);
  return ((await res.json()) as { toolCall: { type: string; draft?: unknown } }).toolCall;
}

describe("POST /v1/panel/next-turn", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(b.UpdateKnownFacts).mockResolvedValue({});
    // A model that never stops asking.
    vi.mocked(b.NextTurn).mockResolvedValue({ type: "ask_follow_up", question: "And then?", reason: "" });
    vi.mocked(b.DraftIssue).mockResolvedValue(DRAFT);
  });

  it("lets the agent ask while there are fewer than three user messages", async () => {
    mockSupabase({});
    expect((await turn(2)).type).toBe("ask_follow_up");
    expect(b.DraftIssue).not.toHaveBeenCalled();
  });

  it("drafts at the third user message, on the selected model, and stores the draft", async () => {
    const { update } = mockSupabase({ url: "u" });
    expect(await turn(3)).toEqual({ type: "draft_issue", draft: DRAFT });
    expect(b.NextTurn).not.toHaveBeenCalled();
    expect(b.DraftIssue).toHaveBeenCalledOnce();
    expect(vi.mocked(b.DraftIssue).mock.calls[0].at(-1)).toEqual({ client: "GeminiFlashLite" });
    expect(update).toHaveBeenLastCalledWith({ metadata: { url: "u", draft: DRAFT }, kind: "bug" });
  });

  it("shows the models the page URL without query or fragment", async () => {
    mockSupabase({});
    await turn(2);
    await turn(3);
    expect(vi.mocked(b.NextTurn).mock.calls[0][2]).toMatchObject({ url: "https://example.com/a" });
    expect(vi.mocked(b.DraftIssue).mock.calls[0][2]).toMatchObject({ url: "https://example.com/a" });
  });

  it("revises the stored draft on later messages", async () => {
    mockSupabase({ draft: DRAFT });
    vi.mocked(b.DraftIssue).mockResolvedValue({ ...DRAFT, title: "Changed" });
    expect(await turn(4)).toMatchObject({ type: "revise_draft", draft: { title: "Changed" } });
    expect(vi.mocked(b.DraftIssue).mock.calls[0][5]).toEqual(DRAFT);
  });

  it.each(["pending", "processing", "completed"])("changes nothing once the submission is %s", async (status) => {
    const { update } = mockSupabase({ draft: DRAFT }, status);
    expect((await post(4)).status).toBe(409);
    expect(update).not.toHaveBeenCalled();
    expect(b.DraftIssue).not.toHaveBeenCalled();
  });

  it("keeps the approved draft when the user submits while the agent is revising", async () => {
    const { row } = mockSupabase({ draft: DRAFT });
    vi.mocked(b.DraftIssue).mockImplementation(async () => {
      row.status = "pending";
      return { ...DRAFT, title: "Too late" };
    });
    expect((await post(4)).status).toBe(409);
    expect(row).toMatchObject({ status: "pending", metadata: { draft: DRAFT } });
  });

  it("still revises after filing failed", async () => {
    const { row } = mockSupabase({ draft: DRAFT }, "failed");
    vi.mocked(b.DraftIssue).mockResolvedValue({ ...DRAFT, title: "Changed" });
    await turn(4);
    expect(row).toMatchObject({ metadata: { draft: { title: "Changed" } } });
  });

  it("does not touch another product's submission", async () => {
    const { update, row } = mockSupabase({ draft: DRAFT });
    row.product_key = "other";
    expect((await post(4)).status).toBe(409);
    expect(update).not.toHaveBeenCalled();
  });
});
