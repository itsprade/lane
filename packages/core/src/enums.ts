export const LANES = ["backlog", "in_progress", "waiting", "done_week", "done"] as const;
export type Lane = (typeof LANES)[number];
export const LANE_LABELS: Record<Lane, string> = {
  backlog: "Backlog",
  in_progress: "In progress",
  waiting: "Waiting",
  done_week: "Done this week",
  done: "Done",
};

export const PRIORITIES = ["urgent", "high", "medium", "low", "none"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const LINK_KINDS = ["pr", "branch", "slack", "meeting", "doc", "issue", "other"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

export const PR_STATES = ["draft", "open", "changes", "approved", "merged", "closed"] as const;
export type PrState = (typeof PR_STATES)[number];

export const CONTEXT_KINDS = ["comment", "decision", "finding", "left_off", "question", "note", "created"] as const;
export type ContextKind = (typeof CONTEXT_KINDS)[number];

export const BUCKETS = ["approve", "needs_input", "review", "blocked", "ready_to_hand_off", "drifting", "fyi"] as const;
export type Bucket = (typeof BUCKETS)[number];
export const BUCKET_LABELS: Record<Bucket, string> = {
  approve: "Approve",
  needs_input: "Needs input",
  review: "Review",
  blocked: "Blocked",
  ready_to_hand_off: "Ready for an agent",
  drifting: "Drifting",
  fyi: "FYI",
};

export const CONFIDENCES = ["high", "medium", "low"] as const;
export type Confidence = (typeof CONFIDENCES)[number];

export const PROPOSAL_STATUSES = ["open", "applied", "skipped"] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

export const PROPOSAL_KINDS = ["change", "new_task", "question"] as const;
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];

export const NEXT_ACTION_OWNERS = ["me", "agent", "person"] as const;
export type NextActionOwner = (typeof NEXT_ACTION_OWNERS)[number];

export const SUBTASK_OWNERS = ["me", "agent"] as const;
export type SubtaskOwner = (typeof SUBTASK_OWNERS)[number];

export const AGENTS = ["claude-code", "codex"] as const;
export type AgentName = (typeof AGENTS)[number];

/** Fields propose_change accepts. */
export const CHANGEABLE_FIELDS = ["lane", "priority", "project", "projects", "title", "waiting_on", "goal", "done_when"] as const;
export type ChangeableField = (typeof CHANGEABLE_FIELDS)[number];

/** Trust categories (§6.6). */
export const TRUST_KEYS = ["lane_pr_event", "new_task", "priority_project_waiting", "lane_other"] as const;
export type TrustKey = (typeof TRUST_KEYS)[number];
export type TrustLevel = "auto" | "propose";
