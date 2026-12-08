// Task detail (Flow-07, 10, 12): header with breadcrumb + Status + Hand off; main column; right panel.
import { dismiss } from "../../lib/actions";
import type { Task } from "@mellow/core/types";
import { ChevronRight, Copy, Ellipsis, SquareTerminal, Trash } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AnswerForm, ChangeList } from "../../components/Suggestion";
import { Sparkle } from "../../components/icons";
import { InlineEditable } from "../../components/InlineEditable";
import { Dropdown, MenuList } from "../../components/Menu";
import { Banner } from "../../components/Overlay";
import { Button, Empty, IconButton, Spinner } from "../../components/ui";
import { approveWithToast } from "../../lib/actions";
import { call } from "../../lib/engine";
import { actorStyle, agentLabel, isTypingTarget, LANE_LABELS, timeAgo } from "../../lib/format";
import { useNow } from "../../lib/hooks";
import { copyText, openPath } from "../../lib/native";
import { useEnrichState, useProjects, useSettings, useTask, useUpdateTask } from "../../lib/queries";
import { useQueryClient } from "@tanstack/react-query";
import { href, navigate, parseHash } from "../../lib/router";
import { backTarget, goBack } from "../../lib/nav-memory";
import { toast, toastError } from "../../lib/toast";
import { getUi, openHandoff } from "../../lib/ui-store";
import { ActivityItem, Composer, type ComposerHandle, Links } from "./Activity";
import { RightPanel } from "./RightPanel";
import { StatusMenu } from "./StatusMenu";
import { SubtaskPanel } from "./SubtaskPanel";
import { Subtasks } from "./Subtasks";

export function TaskDetailPage({ id, subtask }: { id: string; subtask: number | null }) {
  const q = useTask(id);
  if (q.isLoading) return <div className="page loading" />;
  if (q.error || !q.data)
    return (
      <div className="page">
        <div className="header" data-tauri-drag-region />
        <Empty center title={`Task ${id} not found`}>
          <a className="link" href={href.all()}>
            Back to all tasks
          </a>
        </Empty>
      </div>
    );
  return <TaskDetail task={q.data} subtask={subtask} />;
}

function TaskDetail({ task, subtask }: { task: Task; subtask: number | null }) {
  const update = useUpdateTask();
  const [editingTitle, setEditingTitle] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const composer = useRef<ComposerHandle>(null);
  const save = (patch: Parameters<typeof update.mutate>[0]["patch"]) => update.mutate({ id: task.id, patch });

  // E edit title, C comment, H hand off, S status, J/K next/prev task in the last list.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target) || document.querySelector(".scrim, .menu")) return;
      // Back to the screen this task was opened from: Esc or ⌘[.
      if ((e.key === "Escape" && !e.metaKey && !e.ctrlKey) || ((e.metaKey || e.ctrlKey) && e.key === "[")) {
        e.preventDefault();
        goBack(href.lane(task.lane));
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "e") {
        e.preventDefault();
        setEditingTitle(true);
      } else if (k === "c") {
        e.preventDefault();
        composer.current?.focus();
      } else if (k === "h") {
        e.preventDefault();
        openHandoff(task.id);
      } else if (k === "s") {
        e.preventDefault();
        setStatusOpen(true);
      } else if (k === "j" || k === "k") {
        const list = getUi().lastList;
        const i = list.indexOf(task.id);
        const next = list[k === "j" ? i + 1 : i - 1];
        if (i >= 0 && next) navigate(href.task(next));
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [task.id]);

  const comments = task.context.filter((c) => !c.subtask_id);

  return (
    <div className="page">
      <header className="header detail-header" data-tauri-drag-region>
        <nav className="breadcrumb" aria-label="Breadcrumb">
          <BackCrumb task={task} />
          <ChevronRight size={13} className="muted" />
          <span className="mono">{task.id}</span>
        </nav>
        <span className="spacer" data-tauri-drag-region />
        <StatusMenu task={task} open={statusOpen} onOpenChange={setStatusOpen} />
        <EnrichButton taskId={task.id} />
        <Button variant="primary" size="sm" kbd="H" onClick={() => openHandoff(task.id)} data-testid="handoff-btn">
          Hand off to agent
        </Button>
        <Dropdown
          align="end"
          width={200}
          trigger={({ toggle }) => (
            <IconButton label="More" onClick={toggle}>
              <Ellipsis size={16} />
            </IconButton>
          )}
        >
          {(close) => (
            <MenuList
              close={close}
              items={[
                { key: "copy", label: "Copy ID", icon: <Copy size={14} />, onSelect: () => void copyText(task.id).then(() => toast(`Copied ${task.id}`)) },
                {
                  key: "del",
                  label: "Delete task",
                  icon: <Trash size={14} />,
                  danger: true,
                  onSelect: async () => {
                    if (!window.confirm(`Delete ${task.id}? This can't be undone.`)) return;
                    try {
                      await call("deleteTask", task.id);
                      toast(`Deleted ${task.id}`);
                      navigate(href.lane(task.lane));
                    } catch (e) {
                      toastError(e);
                    }
                  },
                },
              ]}
            />
          )}
        </Dropdown>
      </header>

      <div className="detail">
        <div className="detail-main">
          <div className="detail-col">
            {task.agent && <WorkingBanner task={task} />}
            {task.proposals.length > 0 && <TaskProposals task={task} />}

            <InlineEditable
              className="detail-title"
              value={task.title}
              required
              hint
              editing={editingTitle}
              onEditingChange={setEditingTitle}
              onSave={(v) => save({ title: v })}
              ariaLabel="title"
              testId="task-title"
            />

            <div className="fields">
              <div className="field-row">
                <span className="field-label">Goal</span>
                <InlineEditable className="field-value" multiline value={task.goal} placeholder="What should be true when this is done, and why" onSave={(v) => save({ goal: v || null })} ariaLabel="goal" />
              </div>
              <div className="field-row">
                <span className="field-label">Done when</span>
                <InlineEditable className="field-value" multiline value={task.done_when} placeholder="How you'll know it's finished" onSave={(v) => save({ done_when: v || null })} ariaLabel="done when" />
              </div>
              <div className="field-row">
                <span className="field-label">Notes</span>
                <InlineEditable className="field-value" multiline value={task.description} placeholder="Add a description" onSave={(v) => save({ description: v || null })} ariaLabel="description" />
              </div>
            </div>

            <Subtasks task={task} />
            <Links task={task} />

            <section className="detail-section" aria-label="Comments">
              <div className="section-head">
                <h2>Comments</h2>
              </div>
              <div className="activity-list">
                {comments.map((c) => (
                  <ActivityItem key={c.id} c={c} />
                ))}
              </div>
              <Composer ref={composer} taskId={task.id} />
            </section>
          </div>
        </div>
        <RightPanel task={task} />
      </div>
      {subtask && <SubtaskPanel task={task} subtaskId={subtask} />}
    </div>
  );
}

function WorkingBanner({ task }: { task: Task }) {
  const now = useNow(5_000);
  const projects = useProjects().data ?? [];
  const a = task.agent!;
  const repo = projects.find((p) => p.key === task.project)?.repo_path;
  return (
    <Banner
      tone="working"
      icon={<Sparkle size={14} color="var(--working-text)" style={{ animation: "pulse 1.6s ease-in-out infinite" }} />}
      actions={
        <>
          {repo && (
            <Button
              size="sm"
              variant="ghost"
              icon={<SquareTerminal size={13} />}
              onClick={async () => {
                try {
                  if (!(await openPath(repo))) {
                    await copyText(repo);
                    toast("Folder path copied");
                  }
                } catch (e) {
                  toastError(e);
                }
              }}
            >
              Open terminal
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => void call("closeSession", a.session_id).catch(toastError)}>
            Mark stopped
          </Button>
        </>
      }
    >
      <strong>{agentLabel(a.agent)} is working on this</strong>
      {a.subtask && <> · {a.subtask}</>} · active {timeAgo(a.last_call_at, now)}
    </Banner>
  );
}

/** Breadcrumb root: the screen you opened this task from (Inbox, a project board…), else its status list. */
function BackCrumb({ task }: { task: Task }) {
  const projects = useProjects().data ?? [];
  const back = backTarget();
  const r = back ? parseHash(back) : null;
  const label =
    !r || r.name === "task"
      ? LANE_LABELS[task.lane]
      : r.name === "inbox"
        ? "Inbox"
        : r.name === "all"
          ? "All tasks"
          : r.name === "board"
            ? "Board"
            : r.name === "this_week"
                ? "This week"
              : r.name === "lane"
                ? LANE_LABELS[r.lane]
                : r.name === "project"
                  ? (projects.find((p) => p.key === r.key)?.name ?? r.key)
                  : r.name === "sync"
                    ? "Get updates"
                    : r.name === "settings"
                      ? "Settings"
                      : LANE_LABELS[task.lane];
  return (
    <a
      href={back ?? href.lane(task.lane)}
      onClick={(e) => {
        e.preventDefault();
        goBack(href.lane(task.lane));
      }}
    >
      {label}
    </a>
  );
}

function TaskProposals({ task }: { task: Task }) {
  return (
    <div className="task-proposals">
      {task.proposals.map((p) => {
        const who = actorStyle(p.created_by).label;
        const reason = p.reason && p.reason !== p.question ? p.reason : null;
        return (
          <div key={p.id} className={`suggestion ${p.kind === "question" ? "is-question" : ""}`}>
            <div className="suggestion-head">
              <span className="suggestion-who agent-gradient-text">{p.kind === "question" ? `${who} asks` : `${who} suggests`}</span>
              <span className="suggestion-time">{timeAgo(p.created_at)}</span>
              <span className="spacer" />
              {p.kind === "question" ? (
                <Button size="sm" variant="ghost" onClick={() => void dismiss([p.id])}>
                  Dismiss
                </Button>
              ) : (
                <>
                  <Button size="sm" variant="ghost" onClick={() => void dismiss([p.id])}>
                    Dismiss
                  </Button>
                  <Button size="sm" variant="primary" onClick={() => void approveWithToast([p.id])}>
                    Approve
                  </Button>
                </>
              )}
            </div>
            {p.kind === "question" ? <AnswerForm p={p} /> : p.changes && <ChangeList changes={p.changes} />}
            {reason && (
              <div className="change-field suggestion-why">
                <div className="change-label">Why</div>
                <div className="change-why">{reason}</div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function EnrichButton({ taskId }: { taskId: string }) {
  const qc = useQueryClient();
  const jobs = useEnrichState().data ?? [];
  const agent = agentLabel(useSettings().data?.default_agent ?? "claude-code");
  const [starting, setStarting] = useState(false);
  const running = starting || jobs.some((j) => j.task_id === taskId);
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && !running) toast("Enrich finished");
    wasRunning.current = running;
  }, [running]);
  return (
    <Button
      size="sm"
      icon={running ? <Spinner size={12} /> : undefined}
      disabled={running}
      title={`Ask ${agent} to find links, context and steps for this task`}
      data-testid="enrich-btn"
      onClick={async () => {
        setStarting(true);
        try {
          qc.setQueryData(["enrich"], await call("enrichTask", taskId));
        } catch (e) {
          toastError(e);
        } finally {
          setStarting(false);
        }
      }}
    >
      <span className="agent-gradient-text">{running ? "Enriching…" : "Enrich"}</span>
    </Button>
  );
}
