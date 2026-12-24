import { describe, it, expect, vi, beforeEach } from "vitest";
import { POST } from "../../app/v1/panel/submit/route";
import type { SubmissionPayload } from "@consiliency/panel-types";

vi.mock("../../lib/ratelimit", () => ({
  isRateLimited: vi.fn().mockResolvedValue(false),
  tooManyRequests: () => Response.json({ error: "Too many requests" }, { status: 429 }),
}));

vi.mock("../../lib/auth", () => ({
  validateApiKey: vi.fn(),
  resolveUserTier: vi.fn(),
  unauthorized: () => Response.json({ error: "Unauthorized" }, { status: 401 }),
}));

vi.mock("../../lib/supabase", () => ({
  getServiceSupabase: vi.fn(),
}));

vi.mock("baml_client", () => ({ b: { IsReadyToSubmit: vi.fn() } }));

// Mock next/server's after() so it's a no-op in tests
vi.mock("next/server", () => ({
  after: vi.fn((fn: () => Promise<void>) => {
    // Do not await — just ignore background work in tests
    void fn().catch(() => {});
  }),
}));

import * as auth from "../../lib/auth";
import * as supabaseLib from "../../lib/supabase";
import type { SupabaseClient } from "@supabase/supabase-js";
import { b } from "baml_client";
import { makeSubmissionRow } from "../helpers/submission-row";

const mockValidateApiKey = vi.mocked(auth.validateApiKey);

function makeSupabaseMock(insertResult: { data: unknown; error: unknown }) {
  const selectMock = vi.fn().mockReturnValue({
    single: vi.fn().mockResolvedValue(insertResult),
  });
  const insertMock = vi.fn().mockReturnValue({ select: selectMock });
  return {
    from: vi.fn().mockReturnValue({ insert: insertMock }),
  } as unknown as SupabaseClient;
}

const VALID_PAYLOAD: SubmissionPayload = {
  repo: "Consiliency/consiliency-portal",
  transcript: [
    { role: "assistant", content: "What happened?", timestamp: "2026-01-01T00:00:00Z" },
    { role: "user", content: "The button is broken", timestamp: "2026-01-01T00:00:01Z" },
  ],
  metadata: {
    url: "https://portal.consiliency.io/dashboard",
    title: "Dashboard",
    userAgent: "Mozilla/5.0",
    viewport: { width: 1440, height: 900 },
    timestamp: "2026-01-01T00:00:00Z",
    referrer: "",
  },
};

function makeRequest(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("https://panel-api.consiliency.io/v1/panel/submit", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

describe("POST /v1/panel/submit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 401 with no key", async () => {
    mockValidateApiKey.mockResolvedValue(null);
    const res = await POST(makeRequest(VALID_PAYLOAD));
    expect(res.status).toBe(401);
  });

  it("returns 400 on invalid JSON body", async () => {
    mockValidateApiKey.mockResolvedValue({ productKey: "test", maxTier: "guest" });
    const req = new Request("https://panel-api.consiliency.io/v1/panel/submit", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer key" },
      body: "not-json{{{",
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it("returns 202 with submission id on valid payload", async () => {
    mockValidateApiKey.mockResolvedValue({ productKey: "test", maxTier: "guest" });
    vi.mocked(supabaseLib.getServiceSupabase).mockReturnValue(
      makeSupabaseMock({ data: { id: "sub-abc-123" }, error: null })
    );

    const res = await POST(makeRequest(VALID_PAYLOAD, { authorization: "Bearer valid-key" }));
    expect(res.status).toBe(202);
    const body = await res.json();
    expect(body.id).toBe("sub-abc-123");
  });

  it("returns 500 when Supabase insert fails", async () => {
    mockValidateApiKey.mockResolvedValue({ productKey: "test", maxTier: "guest" });
    vi.mocked(supabaseLib.getServiceSupabase).mockReturnValue(
      makeSupabaseMock({ data: null, error: { message: "DB error" } })
    );

    const res = await POST(makeRequest(VALID_PAYLOAD, { authorization: "Bearer valid-key" }));
    expect(res.status).toBe(500);
  });
});

describe("POST /v1/panel/submit with an approved draft", () => {
  const APPROVED = { title: "T", body: "B", severity: "low", kind: "bug" };
  const METADATA = { draft: APPROVED, draft_version: "v1" };

  function store(metadata: Record<string, unknown> = METADATA, status?: string, updateError?: unknown) {
    mockValidateApiKey.mockResolvedValue({ productKey: "test", maxTier: "guest" } as never);
    const mock = makeSubmissionRow(metadata, status, updateError);
    vi.mocked(supabaseLib.getServiceSupabase).mockReturnValue(mock.supabase);
    return mock;
  }
  const submit = (payload: Partial<SubmissionPayload> = {}) => POST(makeRequest({
    ...VALID_PAYLOAD, submissionId: "sub-1", useDraft: true, confirmBypass: true, draftVersion: "v1", ...payload,
  }));

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("replaces the stored attachments, so a capture removed after the last turn is gone", async () => {
    const { row } = store();
    expect((await submit({ attachmentUrls: [] })).status).toBe(202);
    expect(row).toMatchObject({ status: "pending", attachment_urls: [], screenshot_url: null });

    const file = { url: "https://s/f.pdf", type: "file" as const, name: "f.pdf" };
    const second = store();
    await submit({ attachmentUrls: [file] });
    expect(second.row.attachment_urls).toEqual([file]);
  });

  it("leaves the stored attachments alone when the client sends no list", async () => {
    const { row } = store();
    expect((await submit()).status).toBe(202);
    expect(row).not.toHaveProperty("attachment_urls");
  });

  it("fails when the row could not be updated", async () => {
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    store(METADATA, "drafting", { message: "timeout" });
    expect((await submit()).status).toBe(500);
  });

  it("refuses a draft other than the approved one, before asking a model", async () => {
    const { row } = store({ draft: { ...APPROVED, title: "Agent's" }, draft_version: "v2" });
    expect((await submit({ confirmBypass: false })).status).toBe(409);
    expect(row.status).toBe("drafting");
    expect(b.IsReadyToSubmit).not.toHaveBeenCalled();
  });

  // The second case is a panel built before draft versions, on a row stored before them.
  it.each([
    ["v1", METADATA],
    [undefined, METADATA],
    [undefined, { draft: APPROVED }],
  ])("refuses a draft that was replaced during the readiness check (sent: %s)", async (draftVersion, metadata) => {
    const { row } = store(metadata);
    vi.mocked(b.IsReadyToSubmit).mockImplementation((async () => {
      row.metadata = { draft: { ...APPROVED, title: "Agent's" }, draft_version: "v2" };
      return { ready: true };
    }) as never);
    expect((await submit({ confirmBypass: false, draftVersion })).status).toBe(409);
    expect(row.status).toBe("drafting");
  });

  it("queues a draft from a panel that sends no version", async () => {
    for (const metadata of [METADATA, { draft: APPROVED }]) {
      const { row } = store(metadata);
      expect((await submit({ draftVersion: undefined })).status).toBe(202);
      expect(row.status).toBe("pending");
    }
  });

  it.each(["pending", "processing", "completed"])("does not queue a submission again that is %s", async (status) => {
    const { row } = store(METADATA, status);
    expect((await submit({ confirmBypass: false })).status).toBe(409);
    expect(row.status).toBe(status);
    expect(b.IsReadyToSubmit).not.toHaveBeenCalled();
  });

  it("queues once when two panels submit at the same time", async () => {
    const { row } = store();
    vi.mocked(b.IsReadyToSubmit).mockImplementation((async () => {
      row.status = "processing";
      return { ready: true };
    }) as never);
    expect((await submit({ confirmBypass: false })).status).toBe(409);
    expect(row.status).toBe("processing");
  });

  it("can be submitted again after filing failed", async () => {
    const { row } = store(METADATA, "failed");
    expect((await submit()).status).toBe(202);
    expect(row.status).toBe("pending");
  });
});
