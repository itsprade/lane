import type { Bucket, ContextKind, Lane, PrState, Priority } from "@mellow/core/types";

/** Mirrors packages/core/src/name.ts (can't runtime-import @mellow/core in the browser). */
export const APP_NAME = "Mellow";

export const LANES: Lane[] = ["backlog", "in_progress", "waiting", "done_week", "done"];
export const LANE_LABELS: Record<Lane, string> = {
  backlog: "Backlog",
  in_progress: "In progress",
  waiting: "Waiting",
  done_week: "Done this week",
  done: "Done",
};
export const PRIORITIES: Priority[] = ["urgent", "high", "medium", "low", "none"];
export const PRIORITY_LABELS: Record<Priority, string> = { urgent: "Urgent", high: "High", medium: "Medium", low: "Low", none: "No priority" };
export const BUCKETS: Bucket[] = ["approve", "needs_input", "review", "blocked", "ready_to_hand_off", "drifting", "fyi"];
export const BUCKET_LABELS: Record<Bucket, string> = {
  approve: "Approve",
  needs_input: "Needs input",
  review: "Review",
  blocked: "Blocked",
  ready_to_hand_off: "Ready for an agent",
  drifting: "Drifting",
  fyi: "FYI",
};
export const CONTEXT_LABELS: Record<ContextKind, string> = {
  comment: "comment",
  decision: "decision",
  finding: "finding",
  left_off: "left off",
  question: "question",
  note: "note",
  created: "created",
};
export const PR_STATE_LABELS: Record<PrState, string> = {
  draft: "Draft",
  open: "Open",
  changes: "Changes requested",
  approved: "Approved",
  merged: "Merged",
  closed: "Closed",
};
export const prStateVar = (s: PrState | null | undefined) =>
  s === "merged" ? "var(--pr-merged)" : s === "changes" ? "var(--pr-changes)" : s === "draft" || s === "closed" ? "var(--pr-draft)" : s === "approved" ? "var(--pr-open)" : s === "open" ? "var(--pr-review)" : "var(--text-4)";

/** Task field names as people say them ("lane" → "Status"). */
const FIELD_LABELS: Record<string, string> = {
  lane: "Status",
  priority: "Priority",
  project: "Project",
  waiting_on: "Waiting on",
  blocked_by: "Blocked by",
  done_when: "Done when",
  goal: "Goal",
  title: "Title",
  tags: "Tags",
  description: "Notes",
  next_action: "Next step",
};
export const fieldLabel = (f: string) => FIELD_LABELS[f] ?? f.replace(/_/g, " ");

export const AGENT_LABELS: Record<string, string> = { "claude-code": "Claude Code", codex: "Codex" };
export const agentLabel = (a: string) => AGENT_LABELS[a] ?? a;

/** Actor → avatar initials + colour. */
export function actorStyle(actor: string | null | undefined): { initials: string; color: string; label: string } {
  const a = (actor ?? "").toLowerCase();
  if (a === "me" || a === "") return { initials: "ME", color: "var(--av-me)", label: "You" };
  if (a.includes("claude")) return { initials: "CC", color: "var(--av-claude)", label: "Claude Code" };
  if (a.includes("codex")) return { initials: "CX", color: "var(--av-codex)", label: "Codex" };
  if (a.includes("github") || a === "gh") return { initials: "GH", color: "var(--av-github)", label: "GitHub" };
  if (a === "git") return { initials: "GT", color: "var(--av-github)", label: "Git" };
  if (a.includes("slack")) return { initials: "SL", color: "var(--av-slack)", label: "Slack" };
  if (a.includes("meeting")) return { initials: "MT", color: "var(--av-meeting)", label: "Meeting" };
  // "lane" is what rows written before the rename to Mellow carry.
  if (a === "mellow" || a === "lane") return { initials: "M", color: "var(--brand-solid)", label: APP_NAME };
  const words = actor!.replace(/[^a-zA-Z0-9 ]/g, " ").trim().split(/\s+/);
  const initials = ((words[0]?.[0] ?? "?") + (words[1]?.[0] ?? words[0]?.[1] ?? "")).toUpperCase();
  return { initials, color: "var(--text-3)", label: actor! };
}

export function timeAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "";
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 45) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** Friendly relative time: "just now", "3 min ago", "1 hr ago", "2 days ago"; older than a week shows the date. */
export function relativeTime(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "";
  const s = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return d === 1 ? "1 day ago" : `${d} days ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function clock(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
}

export function shortDate(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function stamp(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  return sameDay ? clock(iso) : `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${clock(iso)}`;
}

export const PR_URL_RE = /https?:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)/i;
export function findPrUrls(text: string): string[] {
  const re = new RegExp(PR_URL_RE.source, "gi");
  return [...new Set([...text.matchAll(re)].map((m) => m[0]))];
}
export function prTitleFromUrl(url: string): string {
  const m = PR_URL_RE.exec(url);
  return m ? `${m[1]!.split("/")[1]} #${m[2]}` : url;
}
export function linkKindFromUrl(url: string): "pr" | "slack" | "meeting" | "issue" | "doc" | "branch" | "other" {
  if (PR_URL_RE.test(url)) return "pr";
  if (/slack\.com/i.test(url)) return "slack";
  if (/github\.com\/[^/]+\/[^/]+\/issues\/\d+/i.test(url)) return "issue";
  if (/github\.com\/[^/]+\/[^/]+\/tree\//i.test(url)) return "branch";
  if (/zoom\.us|meet\.google|granola|fireflies|otter\.ai|fathom/i.test(url)) return "meeting";
  if (/docs\.google|notion\.so|figma\.com|linear\.app/i.test(url)) return "doc";
  return "other";
}

export function plural(n: number, word: string, pluralWord = `${word}s`) {
  return `${n} ${n === 1 ? word : pluralWord}`;
}

export function fmtValue(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "string") return (LANE_LABELS as Record<string, string>)[v] ?? (PRIORITY_LABELS as Record<string, string>)[v] ?? v;
  if (Array.isArray(v)) return v.join(", ");
  return String(v);
}

export const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent);
export const MOD = isMac ? "⌘" : "Ctrl+";

export function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

/** A proposed change as one short line: "Move to Waiting on Maya", "Set priority to High, rename". */
export function summarizeChanges(changes: Record<string, { from?: unknown; to?: unknown }>): string {
  const to = (k: string) => changes[k]?.to;
  const parts: string[] = [];
  const lane = to("lane") as Lane | undefined;
  const waiting = to("waiting_on") as string | null | undefined;
  if (lane) parts.push(`Move to ${LANE_LABELS[lane] ?? lane}${lane === "waiting" && waiting ? ` on ${waiting}` : ""}`);
  else if (waiting) parts.push(`Waiting on ${waiting}`);
  else if ("waiting_on" in changes) parts.push("No longer waiting");
  const pr = to("priority") as Priority | undefined;
  if (pr) parts.push(`${parts.length ? "priority" : "Priority"} ${PRIORITY_LABELS[pr]?.toLowerCase() ?? pr}`);
  const projs = (to("projects") as string[] | undefined) ?? (to("project") ? [to("project") as string] : undefined);
  if (projs) parts.push(projs.length ? `${parts.length ? "tag" : "Tag"} ${projs.join(", ")}` : parts.length ? "remove projects" : "Remove projects");
  if ("title" in changes) parts.push(parts.length ? "rename" : `Rename to “${String(to("title") ?? "")}”`);
  if ("goal" in changes) parts.push(parts.length ? "new goal" : "Update the goal");
  if ("done_when" in changes) parts.push(parts.length ? "new done-when" : "Update when it's done");
  return parts.join(", ");
}
