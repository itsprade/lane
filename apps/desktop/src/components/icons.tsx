import type { Lane, Priority } from "@lane/core/types";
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

export function LaneMark({ size = 20 }: { size?: number }) {
  return (
    <span className="lane-mark" style={{ width: size, height: size }}>
      <svg width={size * 0.6} height={size * 0.6} viewBox="0 0 12 12" aria-hidden>
        <path d="M3 2v8h6" fill="none" stroke="var(--on-brand)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}
