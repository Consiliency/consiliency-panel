import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/auth", () => ({
  validateApiKey: vi.fn().mockResolvedValue({ productKey: "test", maxTier: "guest" }),
  unauthorized: () => Response.json({}, { status: 401 }),
}));
vi.mock("../../lib/supabase", () => ({ getServiceSupabase: vi.fn() }));

import { PATCH } from "../../app/v1/panel/draft/[id]/route";
import * as supabaseLib from "../../lib/supabase";

const DRAFT = { title: "Edited", body: "By the user", severity: "high", kind: "bug" };

async function patch(updateResult: { data: unknown; error: unknown }) {
  const update = vi.fn();
  vi.mocked(supabaseLib.getServiceSupabase).mockReturnValue({
    from: () => ({
      select: () => ({
        eq: () => ({ single: async () => ({ data: { metadata: { url: "u" }, product_key: "test" }, error: null }) }),
      }),
      update: (values: unknown) => {
        update(values);
        // Like supabase-js: awaiting the filter and awaiting its select() give the same error.
        const result = Promise.resolve(updateResult);
        return { eq: () => Object.assign(result, { select: () => ({ maybeSingle: () => result }) }) };
      },
    }),
  } as never);
  const res = await PATCH(
    new Request("https://panel.example/v1/panel/draft/sub-1", { method: "PATCH", body: JSON.stringify({ draft: DRAFT }) }),
    { params: Promise.resolve({ id: "sub-1" }) },
  );
  return { res, update };
}

describe("PATCH /v1/panel/draft/[id]", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("stores the draft", async () => {
    const { res, update } = await patch({ data: { id: "sub-1" }, error: null });
    expect(res.status).toBe(200);
    expect(update).toHaveBeenCalledWith({ metadata: { url: "u", draft: DRAFT }, kind: "bug" });
  });

  it("fails when the database refuses the write, or no row took it", async () => {
    expect((await patch({ data: null, error: { message: "timeout" } })).res.status).toBe(500);
    expect((await patch({ data: null, error: null })).res.status).toBe(500);
  });
});
