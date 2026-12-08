import type { Proposal, TaskSummary } from "@mellow/core/types";
import { GitPullRequest, ListChecks } from "lucide-react";
import { memo } from "react";
import { agentLabel, fieldLabel, fmtValue, PR_STATE_LABELS, prStateVar } from "../lib/format";
import { href } from "../lib/router";
import { PriorityIcon, ProjectDot, Sparkle, StatusIcon } from "./icons";
import { Button } from "./ui";

export function PrLine({ pr, compact }: { pr: TaskSummary["pr"]; compact?: boolean }) {
  if (!pr) return null;
  return (
    <span className="pr-line" title={pr.url}>
      <GitPullRequest size={12} strokeWidth={1.5} />
      <span className="mono">{pr.repo ? `${compact ? "" : `${pr.repo.split("/")[1]} `}#${pr.number}` : pr.title}</span>
      <span className="pr-dot" style={{ background: prStateVar(pr.state) }} />
      <span className="pr-state">{pr.state ? PR_STATE_LABELS[pr.state] : "PR"}</span>
    </span>
  );
}

function AgentBadge({ t }: { t: TaskSummary }) {
  if (!t.agent) return null;
  return (
    <span className="agent-badge" title={`${agentLabel(t.agent.agent)} is working on this`}>
      <Sparkle size={11} />
      {agentLabel(t.agent.agent)}
    </span>
  );
}

/** Compact board card. Memoised: the board re-renders often and can hold 500 tasks. */
export const BoardCard = memo(function BoardCard({ t, focused, className, onPointerDown }: { t: TaskSummary; focused?: boolean; className?: string; onPointerDown?: (e: React.PointerEvent, t: TaskSummary) => void }) {
  return (
    <a
      href={href.task(t.id)}
      className={`board-card ${focused ? "focused" : ""} ${className ?? ""}`}
      data-task-id={t.id}
      draggable={false}
      onDragStart={(e) => e.preventDefault()}
      onPointerDown={onPointerDown ? (e) => onPointerDown(e, t) : undefined}
    >
      <div className="bc-top">
        <span className="mono task-id">{t.id}</span>
        <AgentBadge t={t} />
        <span className="spacer" />
        <PriorityIcon priority={t.priority} size={13} />
      </div>
      <div className="bc-title">{t.title}</div>
      <div className="bc-meta">
        {t.project && (
          <span className="bc-proj">
            <ProjectDot color={t.project_color} size={7} />
            {t.project}
          </span>
        )}
        {t.subtasks_total > 0 && (
          <span className="bc-sub">
            <ListChecks size={12} strokeWidth={1.5} /> {t.subtasks_done}/{t.subtasks_total}
          </span>
        )}
        {t.pr && <PrLine pr={t.pr} compact />}
        {!t.pr && t.waiting_on && <span className="bc-waiting">on {t.waiting_on}</span>}
      </div>
    </a>
  );
});

export type Suggestion = { text: React.ReactNode; action: string; run: () => void };

/** Large list card (Flow-04) with an optional single inline agent suggestion. */
export const ListCard = memo(function ListCard({ t, focused, suggestion }: { t: TaskSummary; focused?: boolean; suggestion?: Suggestion | null }) {
  return (
    <div className={`list-card ${focused ? "focused" : ""}`} data-task-id={t.id}>
      <a href={href.task(t.id)} className="lc-main">
        <div className="lc-top">
          <StatusIcon lane={t.lane} />
          <span className="mono task-id">{t.id}</span>
          {t.project && (
            <span className="lc-proj">
              <ProjectDot color={t.project_color} size={7} /> {t.project}
            </span>
          )}
          <span className="lc-prio">
            <PriorityIcon priority={t.priority} size={13} /> {fmtValue(t.priority)}
          </span>
          {t.subtasks_total > 0 && (
            <span className="lc-sub">
              <ListChecks size={13} strokeWidth={1.5} /> {t.subtasks_done}/{t.subtasks_total}
            </span>
          )}
          <AgentBadge t={t} />
          {t.waiting_on && <span className="lc-waiting">Waiting on {t.waiting_on}</span>}
        </div>
        <div className="lc-title">{t.title}</div>
        {t.pr && (
          <div className="lc-pr">
            <PrLine pr={t.pr} />
            <span className="lc-pr-title">{t.pr.title}</span>
          </div>
        )}
      </a>
      {suggestion && (
        <div className="lc-suggest">
          <Sparkle size={12} color="var(--agent-text)" />
          <span className="lc-suggest-text">{suggestion.text}</span>
          <Button size="sm" variant="agent" onClick={suggestion.run}>
            {suggestion.action}
          </Button>
        </div>
      )}
    </div>
  );
});

/** Dense row for "All tasks" list. */
export const TaskRow = memo(function TaskRow({ t, focused }: { t: TaskSummary; focused?: boolean }) {
  return (
    <a href={href.task(t.id)} className={`task-row ${focused ? "focused" : ""}`} data-task-id={t.id}>
      <PriorityIcon priority={t.priority} />
      <span className="mono task-id">{t.id}</span>
      <StatusIcon lane={t.lane} />
      <span className="tr-title">{t.title}</span>
      <AgentBadge t={t} />
      <span className="spacer" />
      {t.subtasks_total > 0 && (
        <span className="tr-sub">
          {t.subtasks_done}/{t.subtasks_total}
        </span>
      )}
      {t.pr && <PrLine pr={t.pr} compact />}
      {t.project && (
        <span className="tr-proj">
          <ProjectDot color={t.project_color} size={7} /> {t.project}
        </span>
      )}
    </a>
  );
});

export function describeProposal(p: Proposal): string {
  if (p.kind === "question") return p.question ?? p.reason;
  if (p.kind === "new_task") return `New task: ${p.new_task?.title ?? ""}`;
  return Object.entries(p.changes ?? {})
    .map(([k, v]) => `${fieldLabel(k)} → ${fmtValue(v.to)}`)
    .join(", ");
}
