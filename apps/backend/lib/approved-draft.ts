import type {
  IssueDraft,
  IssueKind,
  IssueSeverity,
  PanelIssueSections,
  PanelPipelineHandoffStatus,
  PanelRepoRoutingTarget,
  SubmissionMetadata,
} from "@consiliency/panel-types";
import { scrubSecrets } from "./agent-guardrails";
import { sanitizePageUrl } from "./page-url";

/** What the process route needs to file an issue, whoever produced it (template or LLM). */
export interface FormattedIssue {
  github_title: string;
  issue_sections: PanelIssueSections;
  labels: string[];
  pipeline_handoff: {
    /** A model's answer is not closed to the two valid values: the route maps the rest to `deferred`. */
    status: string;
    pipeline_hint: string;
    forwardable_metadata_summary: string;
  };
  assignee?: string | null;
  plain_summary: string;
  technical_details: string;
  priority: string;
}

const GITHUB_TITLE_LIMIT = 256;

/** Labels to ask for, by kind. Only those that exist in the target repo are applied. */
const KIND_LABELS: Record<IssueKind, readonly string[]> = {
  bug: ["bug"],
  feature: ["enhancement", "feature"],
  feedback: ["feedback"],
  other: [],
};

const SEVERITY_PRIORITY: Record<IssueSeverity, "critical" | "high" | "normal" | "low"> = {
  blocker: "critical",
  high: "high",
  medium: "normal",
  low: "low",
};

/** Bugs and feature requests are development work; feedback and "other" wait for a human. */
const KIND_HANDOFF: Record<IssueKind, PanelPipelineHandoffStatus> = {
  bug: "candidate",
  feature: "candidate",
  feedback: "deferred",
  other: "deferred",
};

function clean(text: string): string {
  // eslint-disable-next-line no-control-regex
  return scrubSecrets(text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")).trim();
}

function oneLine(text: string | null | undefined): string {
  return clean((text ?? "").replace(/\s+/g, " "));
}

/**
 * The draft the user approved, or null for a submission that never had one (the legacy scripted
 * flow). `/next-turn` and `/draft/[id]` store it at `metadata.draft`; `/submit` requires it.
 */
export function getApprovedDraft(metadata: unknown): IssueDraft | null {
  const draft = (metadata as { draft?: unknown } | null)?.draft as Record<string, unknown> | undefined;
  if (!draft || typeof draft !== "object") return null;

  const body = typeof draft.body === "string" ? clean(draft.body) : "";
  const firstBodyLine = oneLine(body.split("\n").find((line) => line.trim())?.replace(/^\s*#+\s*/, ""));
  const title = (typeof draft.title === "string" && oneLine(draft.title)) || firstBodyLine;
  if (!title) return null;

  const kind = draft.kind as IssueKind;
  const severity = draft.severity as IssueSeverity;
  return {
    title: title.slice(0, GITHUB_TITLE_LIMIT),
    body,
    kind: Object.hasOwn(KIND_LABELS, kind) ? kind : "other",
    severity: Object.hasOwn(SEVERITY_PRIORITY, severity) ? severity : "medium",
  };
}

/**
 * Keep the approved text inside its own section: the issue's `##` headings are a frozen contract,
 * so `#`/`##` headings in the draft become `###`, and a code fence left open is closed.
 */
function nestMarkdown(markdown: string): string {
  let fence: string | null = null;
  const lines = markdown.split(/\r?\n/).map((line) => {
    const [, marker, rest] = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    if (fence) {
      if (marker && marker.startsWith(fence) && !rest.trim()) fence = null;
      return line;
    }
    if (marker && !(marker[0] === "`" && rest.includes("`"))) {
      fence = marker;
      return line;
    }
    return line.replace(/^( {0,3})#{1,2}(?=\s|$)/, "$1###");
  });
  if (fence) lines.push(fence);
  return lines.join("\n");
}

function bullets(entries: Array<[string, string | null | undefined]>): string {
  return entries
    .map(([label, value]) => [label, oneLine(value)] as const)
    .filter(([, value]) => value)
    .map(([label, value]) => `- ${label}: ${value}`)
    .join("\n");
}

/** Build the issue from the approved draft with code only: no model sees or rewrites it. */
export function buildIssueFromDraft(args: {
  draft: IssueDraft;
  metadata: SubmissionMetadata;
  routingTarget: PanelRepoRoutingTarget;
  targetRepo: string;
  componentHint: string | null;
  navigationSummary: string | undefined;
  attachments: Array<{ url: string; name: string }>;
  consoleErrorCount: number;
  consoleWarningCount: number;
}): FormattedIssue {
  const { draft, metadata, routingTarget, targetRepo } = args;
  const status = KIND_HANDOFF[draft.kind];
  const priority = SEVERITY_PRIORITY[draft.severity];
  const hint = `User-approved ${draft.kind} report, ${draft.severity} severity`;
  const environment = bullets([
    ["URL", sanitizePageUrl(metadata.url)],
    ["Page title", metadata.title],
    ["Submitted", metadata.timestamp],
    ["User agent", metadata.userAgent],
    ["Viewport", metadata.viewport ? `${metadata.viewport.width}x${metadata.viewport.height}` : null],
    ["Component hint", args.componentHint],
  ]);

  return {
    github_title: draft.title,
    issue_sections: {
      summary: draft.title,
      user_approved_details: [
        bullets([["Kind", draft.kind], ["Severity", draft.severity]]),
        nestMarkdown(draft.body),
      ].filter(Boolean).join("\n\n"),
      environment,
      routing: `Routed to ${targetRepo} (${routingTarget === "panel_widget" ? "panel widget" : "host app"}).`,
      pipeline_intake_handoff: `${hint}: ${status} for pipeline intake.`,
      // Counts only: raw console output must not be written to the issue.
      linked_evidence: bullets([
        ["Navigation", args.navigationSummary],
        ...args.attachments.map((a): [string, string] => [oneLine(a.name) || "Attachment", a.url]),
        ["Console errors captured", args.consoleErrorCount ? String(args.consoleErrorCount) : null],
        ["Console warnings captured", args.consoleWarningCount ? String(args.consoleWarningCount) : null],
      ]),
    },
    labels: [...KIND_LABELS[draft.kind], `priority:${priority}`, `severity:${draft.severity}`],
    pipeline_handoff: {
      status,
      pipeline_hint: hint,
      forwardable_metadata_summary: draft.title,
    },
    plain_summary: draft.title,
    technical_details: environment,
    priority,
  };
}
