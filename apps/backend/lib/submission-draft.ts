import type { IssueDraft } from "@consiliency/panel-types";

/** A submission may change, or be queued, only before it is submitted or after filing it failed. */
export const OPEN_STATUSES = ["drafting", "failed"];

/** Every write of a draft gets a new version, so that a submission can name the one it approves. */
export function withDraft(metadata: unknown, draft: IssueDraft) {
  const draft_version = crypto.randomUUID();
  return { ...((metadata as Record<string, unknown> | null) ?? {}), draft, draft_version };
}

export function getDraftVersion(metadata: unknown): string | null {
  return (metadata as { draft_version?: string } | null)?.draft_version ?? null;
}
