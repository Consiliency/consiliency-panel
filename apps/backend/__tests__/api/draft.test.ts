import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/auth", () => ({
  validateApiKey: vi.fn().mockResolvedValue({ productKey: "test", maxTier: "guest" }),
  unauthorized: () => Response.json({}, { status: 401 }),
}));
vi.mock("../../lib/supabase", () => ({ getServiceSupabase: vi.fn() }));

import { PATCH } from "../../app/v1/panel/draft/[id]/route";
import * as supabaseLib from "../../lib/supabase";
import { makeSubmissionRow } from "../helpers/submission-row";

const DRAFT = { title: "Edited", body: "By the user", severity: "high", kind: "bug" };

async function patch(status?: string, updateError?: unknown) {
  const mock = makeSubmissionRow({ url: "u", draft_version: "v0" }, status, updateError);
  vi.mocked(supabaseLib.getServiceSupabase).mockReturnValue(mock.supabase);
  const res = await PATCH(
    new Request("https://panel.example/v1/panel/draft/sub-1", { method: "PATCH", body: JSON.stringify({ draft: DRAFT }) }),
    { params: Promise.resolve({ id: "sub-1" }) },
  );
  return { res, ...mock };
}

describe("PATCH /v1/panel/draft/[id]", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it.each(["drafting", "failed"])("stores the draft under a new version while %s", async (status) => {
    const { res, row } = await patch(status);
    expect(res.status).toBe(200);
    const { version } = (await res.json()) as { version: string };
    expect(version).not.toBe("v0");
    expect(row).toMatchObject({ metadata: { url: "u", draft: DRAFT, draft_version: version }, kind: "bug" });
  });

  it.each(["pending", "processing", "completed"])("does not change a draft that is %s", async (status) => {
    const { res, update } = await patch(status);
    expect(res.status).toBe(409);
    expect(update).not.toHaveBeenCalled();
  });

  it("fails when the database refuses the write", async () => {
    expect((await patch("drafting", { message: "timeout" })).res.status).toBe(500);
  });
});
