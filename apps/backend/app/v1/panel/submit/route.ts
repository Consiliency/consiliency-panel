import { resolveUserTier, unauthorized, validateApiKey } from "@/lib/auth";
import { isRateLimited, tooManyRequests } from "@/lib/ratelimit";
import { getServiceSupabase } from "@/lib/supabase";
import type { IssueDraft, SubmissionPayload } from "@consiliency/panel-types";
import { corsPreflight, withCors } from "@/lib/cors";
import { DEFAULT_MODEL_ID, isBetaModelSelectionEnabled } from "@/lib/model-catalog";
import { getDraftVersion, OPEN_STATUSES } from "@/lib/submission-draft";

export async function OPTIONS(req: Request) { return corsPreflight(req); }

export async function POST(req: Request): Promise<Response> {
  const key = await validateApiKey(req);
  if (!key) return unauthorized();

  if (await isRateLimited(key.productKey)) return tooManyRequests();

  let body: SubmissionPayload;
  try {
    body = (await req.json()) as SubmissionPayload;
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const supabase = getServiceSupabase();

  // ── Agentic path: the submission row already exists from /next-turn ──────
  if (body.useDraft && body.submissionId) {
    const { data: row } = await supabase
      .from("panel_submissions")
      .select("id, metadata, product_key, tier, status")
      .eq("id", body.submissionId)
      .single();

    if (!row) {
      return withCors(Response.json({ error: "Submission not found" }, { status: 404 }), req);
    }
    if ((row.product_key as string) !== key.productKey) {
      return withCors(unauthorized(), req);
    }

    const meta = ((row.metadata as Record<string, unknown>) ?? {}) as Record<string, unknown>;
    const draft = meta.draft as IssueDraft | undefined;
    if (!draft) {
      return withCors(
        Response.json({ error: "No draft on submission" }, { status: 400 }),
        req,
      );
    }

    const conflict = () => withCors(
      Response.json({ error: "The draft was changed or already submitted" }, { status: 409 }),
      req,
    );
    // Panels built before draft versions send none. They are still held to the draft read here.
    const version = getDraftVersion(meta);
    if (!OPEN_STATUSES.includes(row.status as string)) return conflict();
    if (body.draftVersion !== undefined && body.draftVersion !== version) return conflict();

    // Pre-submit sanity check (skippable via confirmBypass)
    if (!body.confirmBypass) {
      try {
        const { b } = await import("baml_client");
        const res = await b.IsReadyToSubmit({
          title: draft.title,
          body: draft.body,
          severity: draft.severity,
          kind: draft.kind,
        });
        if (!res.ready) {
          return withCors(
            Response.json(
              {
                error: "Draft not ready",
                reason: res.reason ?? "The draft looks too thin to file.",
                requiresConfirm: true,
              },
              { status: 422 },
            ),
            req,
          );
        }
      } catch (err) {
        console.warn("[submit] IsReadyToSubmit failed, allowing submission:", err);
      }
    }

    // The row holds the attachments of the last chat turn. The client's list is newer: a capture the
    // user removed since then must not be published.
    const attachments = Array.isArray(body.attachmentUrls)
      ? { attachment_urls: body.attachmentUrls, screenshot_url: body.screenshotUrl || null }
      : {};

    // Both conditions are part of the write: the readiness check above takes seconds, and in that time
    // the agent may store another draft or a second panel may submit this one.
    const queue = supabase
      .from("panel_submissions")
      .update({
        status: "pending",
        ...attachments,
        selected_model_id: isBetaModelSelectionEnabled()
          ? body.selectedModelId ?? DEFAULT_MODEL_ID
          : DEFAULT_MODEL_ID,
      })
      .eq("id", body.submissionId)
      .in("status", OPEN_STATUSES);
    const { data: queued, error: queueError } = await (version === null
      ? queue.is("metadata->>draft_version", null)
      : queue.eq("metadata->>draft_version", version)
    )
      .select("id")
      .maybeSingle();

    if (queueError) {
      console.error("[submit] update failed:", queueError);
      return withCors(Response.json({ error: "Failed to record submission" }, { status: 500 }), req);
    }
    if (!queued) return conflict();

    return withCors(Response.json({ id: body.submissionId }, { status: 202 }), req);
  }

  // ── Scripted path (legacy): insert a new submission row ─────────────────
  const tier = body.githubLogin
    ? await resolveUserTier(body.githubLogin, key.productKey, key.maxTier)
    : key.maxTier;

  const { data: submission, error } = await supabase
    .from("panel_submissions")
    .insert({
      product_key: key.productKey,
      github_login: body.githubLogin ?? null,
      tier,
      transcript: body.transcript,
      metadata: body.metadata,
      console_errors: body.consoleErrors ?? null,
      console_warnings: (body as any).consoleWarnings ?? null,
      screenshot_url: body.screenshotUrl ?? null,
      status: "pending",
      navigation_breadcrumb: (body as any).navigationBreadcrumb ?? null,
      component_hint: (body as any).componentHint ?? null,
      attachment_urls: (body as any).attachmentUrls ?? null,
      selected_model_id: isBetaModelSelectionEnabled()
        ? body.selectedModelId ?? DEFAULT_MODEL_ID
        : DEFAULT_MODEL_ID,
    })
    .select("id")
    .single();

  if (error || !submission) {
    console.error("Submission insert error:", error);
    return Response.json({ error: "Failed to record submission" }, { status: 500 });
  }

  const submissionId = submission.id as string;
  return withCors(Response.json({ id: submissionId }, { status: 202 }), req);
}
