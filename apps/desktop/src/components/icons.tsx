import type { Lane, PrState, Priority } from "@mellow/core/types";
import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from "lucide-react";
import { PR_STATE_LABELS, prStateVar } from "../lib/format";
import { type CSSProperties, useId } from "react";

/** 4-point star: marks anything agent-related. Agent UI passes var(--agent-text): drawn with the brand gradient. */
export function Sparkle({ size = 14, color = "currentColor", style }: { size?: number; color?: string; style?: CSSProperties }) {
  const id = useId();
  const gradient = color === "var(--agent-text)" || color === "gradient";
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden style={style}>
      {gradient && (
        <defs>
          <linearGradient id={id} x1="1" y1="2" x2="15" y2="14" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#7FD8F5" />
            <stop offset=".36" stopColor="#9FA8FF" />
            <stop offset=".7" stopColor="#E7A6E0" />
            <stop offset="1" stopColor="#FFC59E" />
          </linearGradient>
        </defs>
      )}
      <path d="M8 1.2c.35 3.4 2.4 5.45 5.8 5.8v.02c-3.4.35-5.45 2.4-5.8 5.8h-.02c-.35-3.4-2.4-5.45-5.8-5.8V7c3.4-.35 5.45-2.4 5.8-5.8H8Z" fill={gradient ? `url(#${id})` : color} />
    </svg>
  );
}

const LANE_VAR: Record<Lane, string> = {
  backlog: "var(--lane-backlog)",
  in_progress: "var(--lane-progress)",
  waiting: "var(--lane-waiting)",
  done_week: "var(--lane-week)",
  done: "var(--lane-done)",
};
export const laneColor = (l: Lane) => LANE_VAR[l];

/** 5 lane variants: dashed ring, half-filled ring, ring, filled, filled + check. */
export function StatusIcon({ lane, size = 14 }: { lane: Lane; size?: number }) {
  const c = LANE_VAR[lane];
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" aria-label={lane} role="img" style={{ flex: "none" }}>
      {lane === "backlog" && <circle cx="7" cy="7" r="5.5" fill="none" stroke={c} strokeWidth="1.5" strokeDasharray="2.2 1.9" />}
      {lane === "in_progress" && (
        <>
          <circle cx="7" cy="7" r="5.5" fill="none" stroke={c} strokeWidth="1.5" />
          <path d="M7 3.5a3.5 3.5 0 0 1 0 7Z" fill={c} />
        </>
      )}
      {lane === "waiting" && (
        <>
          <circle cx="7" cy="7" r="5.5" fill="none" stroke={c} strokeWidth="1.5" />
          <circle cx="7" cy="7" r="1.6" fill={c} />
        </>
      )}
      {(lane === "done_week" || lane === "done") && (
        <>
          <circle cx="7" cy="7" r="6.25" fill={c} />
          <path d="M4.3 7.2 6.2 9l3.5-3.8" fill="none" stroke="var(--bg-app)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
    </svg>
  );
}

const PRIO_VAR: Record<Priority, string> = {
  urgent: "var(--prio-urgent)",
  high: "var(--prio-high)",
  medium: "var(--prio-medium)",
  low: "var(--prio-low)",
  none: "var(--prio-low)",
};

/** Signal bars; urgent is a filled square with "!". */
export function PriorityIcon({ priority, size = 14 }: { priority: Priority; size?: number }) {
  const c = PRIO_VAR[priority];
  if (priority === "urgent") {
    return (
      <svg width={size} height={size} viewBox="0 0 14 14" role="img" aria-label="urgent" style={{ flex: "none" }}>
        <rect x="1.5" y="1.5" width="11" height="11" rx="2.5" fill={c} />
        <path d="M7 4v3.6" stroke="var(--bg-app)" strokeWidth="1.6" strokeLinecap="round" />
        <circle cx="7" cy="9.9" r=".95" fill="var(--bg-app)" />
      </svg>
    );
  }
  if (priority === "none") {
    return (
      <svg width={size} height={size} viewBox="0 0 14 14" role="img" aria-label="no priority" style={{ flex: "none" }}>
        {[2.5, 6, 9.5].map((x) => (
          <rect key={x} x={x} y="6.4" width="2.2" height="1.4" rx=".6" fill="var(--text-4)" />
        ))}
      </svg>
    );
  }
  const level = priority === "high" ? 3 : priority === "medium" ? 2 : 1;
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" role="img" aria-label={priority} style={{ flex: "none" }}>
      {[0, 1, 2].map((i) => (
        <rect key={i} x={2 + i * 3.6} y={9 - i * 3} width="2.4" height={3 + i * 3} rx=".7" fill={i < level ? c : "var(--border-3)"} />
      ))}
    </svg>
  );
}

export function PriorityDot({ priority }: { priority: Priority }) {
  return <span className="dot" style={{ background: PRIO_VAR[priority] }} />;
}

export function ProjectDot({ color, size = 8 }: { color: string | null | undefined; size?: number }) {
  return <span className="proj-dot" style={{ background: color ?? "var(--text-4)", width: size, height: size }} />;
}

export function MellowMark({ size = 20 }: { size?: number }) {
  return (
    <span className="lane-mark" style={{ width: size, height: size }}>
      <svg width={size * 0.6} height={size * 0.6} viewBox="0 0 12 12" aria-hidden>
        <path d="M3 2v8h6" fill="none" stroke="var(--on-brand)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

export type NavKind = "inbox" | "all" | "this_week" | "sessions";

/**
 * Sidebar places, drawn in the same language as StatusIcon: 14px grid, 1.5 strokes, one colour each,
 * solid shapes with see-through cut-outs (masks, so they stay clean on the glass sidebar).
 */
export function NavIcon({ kind, size = 14 }: { kind: NavKind; size?: number }) {
  const c = `var(--nav-${kind.replace("_", "-")})`;
  const id = useId();
  const cut = { fill: "none", stroke: "#000", strokeLinecap: "round", strokeLinejoin: "round" } as const;
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" role="img" aria-hidden style={{ flex: "none" }}>
      {kind === "inbox" && (
        <>
          <mask id={id}>
            <rect x="1" y="2" width="12" height="10" rx="2.75" fill="#fff" />
            <path d="M1.75 7.6h2.6l.9 1.5h3.5l.9-1.5h2.6" strokeWidth="1.3" {...cut} />
          </mask>
          <rect x="1" y="2" width="12" height="10" rx="2.75" fill={c} mask={`url(#${id})`} />
        </>
      )}
      {kind === "all" && (
        <>
          <mask id={id}>
            <rect width="14" height="14" fill="#fff" />
            <rect x="0.4" y="3.6" width="10.6" height="10.6" rx="3" fill="#000" />
          </mask>
          <rect x="4.6" y="1.4" width="8" height="8" rx="2.2" fill="none" stroke={c} strokeWidth="1.5" mask={`url(#${id})`} />
          <rect x="1.4" y="4.6" width="8.6" height="8.6" rx="2.3" fill={c} />
        </>
      )}
      {kind === "this_week" && (
        <>
          <mask id={id}>
            <rect x="1" y="2.4" width="12" height="10.6" rx="2.75" fill="#fff" />
            <path d="M0 5.9h14" stroke="#000" strokeWidth="1.2" />
          </mask>
          <rect x="1" y="2.4" width="12" height="10.6" rx="2.75" fill={c} mask={`url(#${id})`} />
          <path d="M4.4 1v2.4M9.6 1v2.4" stroke={c} strokeWidth="1.5" strokeLinecap="round" />
        </>
      )}
      {kind === "sessions" && (
        <>
          <rect x="1.25" y="1.75" width="11.5" height="10.5" rx="2.75" fill="none" stroke={c} strokeWidth="1.5" />
          <path d="m4.2 5.3 1.9 1.7-1.9 1.7" fill="none" stroke={c} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M7.6 8.8h2.3" stroke={c} strokeWidth="1.5" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
}

/** A pull request the way GitHub draws it: the icon and colour follow its state. */
export function PrIcon({ state, size = 13 }: { state: PrState | null | undefined; size?: number }) {
  const Icon = state === "merged" ? GitMerge : state === "draft" ? GitPullRequestDraft : state === "closed" ? GitPullRequestClosed : GitPullRequest;
  return <Icon size={size} strokeWidth={1.8} color={prStateVar(state)} aria-label={state ? PR_STATE_LABELS[state] : "Pull request"} style={{ flex: "none" }} />;
}
