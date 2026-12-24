import { unauthorized, validateApiKey } from "@/lib/auth";
import { getServiceSupabase } from "@/lib/supabase";
import { corsPreflight, withCors } from "@/lib/cors";
import { getDraftVersion, OPEN_STATUSES, withDraft } from "@/lib/submission-draft";
import type { IssueDraft, IssueKind, IssueSeverity } from "@consiliency/panel-types";

export async function OPTIONS(req: Request) { return corsPreflight(req); }

function validDraft(d: unknown): d is IssueDraft {
  if (!d || typeof d !== "object") return false;
  const x = d as Record<string, unknown>;
  const sevOk =
    x.severity === "blocker" ||
    x.severity === "high" ||
    x.severity === "medium" ||
    x.severity === "low";
  const kindOk =
    x.kind === "bug" || x.kind === "feature" || x.kind === "feedback" || x.kind === "other";
  return (
    typeof x.title === "string" &&
    typeof x.body === "string" &&
    sevOk &&
    kindOk
  );
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const key = await validateApiKey(req);
  if (!key) return withCors(unauthorized(), req);

  const { id } = await params;

  let body: { draft: IssueDraft };
  try {
    body = (await req.json()) as { draft: IssueDraft };
  } catch {
    return withCors(Response.json({ error: "Invalid JSON body" }, { status: 400 }), req);
  }

  if (!validDraft(body.draft)) {
    return withCors(Response.json({ error: "Invalid draft shape" }, { status: 400 }), req);
  }

  const supabase = getServiceSupabase();
  const { data: row } = await supabase
    .from("panel_submissions")
    .select("metadata, product_key")
    .eq("id", id)
    .single();

  if (!row) {
    return withCors(Response.json({ error: "Submission not found" }, { status: 404 }), req);
  }
  if ((row.product_key as string) !== key.productKey) {
    return withCors(unauthorized(), req);
  }

  const draft = body.draft as IssueDraft & { severity: IssueSeverity; kind: IssueKind };
  const metadata = withDraft(row.metadata, draft);

  // The client submits only after this succeeds: a lost write would file the previous draft.
  const { data: saved, error } = await supabase
    .from("panel_submissions")
    .update({
      metadata,
      kind: draft.kind,
    })
    .eq("id", id)
    .in("status", OPEN_STATUSES)
    .select("id")
    .maybeSingle();

  if (!error && !saved) {
    return withCors(Response.json({ error: "This submission can no longer be changed" }, { status: 409 }), req);
  }
  if (error) {
    console.error("[draft] update failed:", error);
    return withCors(Response.json({ error: "Failed to save the draft" }, { status: 500 }), req);
  }

  return withCors(Response.json({ ok: true, version: getDraftVersion(metadata) }), req);
}
