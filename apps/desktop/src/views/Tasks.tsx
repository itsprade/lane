// All tasks / lane list / board / project views (Flow-04, Flow-05) and the header switch.
import type { Lane, Proposal, TaskSummary } from "@mellow/core/types";
import { useMemo, useState } from "react";
import { describeProposal, ListCard, type Suggestion, TaskRow } from "../components/Cards";
import { NavIcon, StatusIcon } from "../components/icons";
import { Empty } from "../components/ui";
import { approveWithToast } from "../lib/actions";
import { LANE_LABELS, LANES, MOD } from "../lib/format";
import { useListNav } from "../lib/hooks";
import { type ListFilter, useInbox, useProjects, useTasks } from "../lib/queries";
import { href, navigate, saveView } from "../lib/router";
import { openHandoff, openNewTask, useUi } from "../lib/ui-store";
import { Header, type ViewKind } from "../shell/Header";
import { Board } from "./Board";

type Scope = { kind: "all" } | { kind: "lane"; lane: Lane } | { kind: "project"; key: string };

function useFiltered(tasks: TaskSummary[] | undefined) {
  const filter = useUi((s) => s.filter);
  return useMemo(() => (tasks ?? []).filter((t) => (!filter.project || t.projects.some((p) => p.key === filter.project)) && (!filter.priority || t.priority === filter.priority)), [tasks, filter]);
}

export function TasksPage({ scope, view }: { scope: Scope; view: ViewKind }) {
  const projects = useProjects().data ?? [];
  const project = scope.kind === "project" ? projects.find((p) => p.key === scope.key) : undefined;
  const title = scope.kind === "lane" ? LANE_LABELS[scope.lane] : scope.kind === "project" ? (project?.name ?? scope.key) : "All tasks";
  const icon = scope.kind === "lane" ? <StatusIcon lane={scope.lane} size={16} /> : scope.kind === "project" ? <span className="proj-square lg" style={{ background: project?.color }} /> : <NavIcon kind="all" size={16} />;

  // All tasks and projects switch between board and list; lanes are always a list.
  const switchable = scope.kind !== "lane";
  const onView = (v: ViewKind) => {
    saveView(v);
    return scope.kind === "project" ? navigate(href.project(scope.key, v)) : navigate(v === "board" ? "/board" : "/all");
  };

  return (
    <div className="page">
      <Header
        title={title}
        icon={icon}
        doneToggle={switchable && view === "list"}
        view={switchable ? view : undefined}
        onView={switchable ? onView : undefined}
        newTaskDefaults={{ ...(scope.kind === "lane" ? { lane: scope.lane } : {}), ...(scope.kind === "project" ? { project: scope.key } : {}) }}
      />
      {view === "board" && switchable && <BoardFor scope={scope} />}
      {(view === "list" || !switchable) && (scope.kind === "lane" ? <LaneList lane={scope.lane} /> : <GroupedList scope={scope} />)}
    </div>
  );
}

function scopeFilter(scope: Scope, includeDone: boolean): ListFilter {
  if (scope.kind === "lane") return { lane: scope.lane };
  if (scope.kind === "project") return { project: scope.key, include_done: includeDone };
  return { include_done: includeDone };
}

function BoardFor({ scope }: { scope: Scope }) {
  const q = useTasks(scopeFilter(scope, true));
  const tasks = useFiltered(q.data);
  return <Board tasks={tasks} loading={q.isLoading} project={scope.kind === "project" ? scope.key : undefined} />;
}

/** Proposals and next actions → one inline suggestion per task (no per-card queries). */
function useSuggestions() {
  const inbox = useInbox().data;
  return useMemo(() => {
    const m = new Map<string, Suggestion>();
    if (!inbox) return m;
    for (const b of inbox.buckets) {
      for (const it of b.items) {
        if (it.type === "proposal") {
          const p: Proposal = it.proposal;
          if (!p.task_id || m.has(p.task_id)) continue;
          if (p.kind === "question") m.set(p.task_id, { text: p.question, action: "Answer", run: () => navigate(href.task(p.task_id!)) });
          else m.set(p.task_id, { text: <>{describeProposal(p)} <span className="muted">· {p.reason}</span></>, action: "Approve", run: () => void approveWithToast([p.id]) });
        } else if (!m.has(it.task.id)) {
          const t = it.task;
          if (it.bucket === "ready_to_hand_off") m.set(t.id, { text: it.reason, action: "Hand off", run: () => openHandoff(t.id) });
          else if (it.bucket === "drifting") m.set(t.id, { text: it.reason, action: "Open", run: () => navigate(href.task(t.id)) });
        }
      }
    }
    return m;
  }, [inbox]);
}

function LaneList({ lane }: { lane: Lane }) {
  const q = useTasks({ lane });
  const tasks = useFiltered(q.data);
  const suggestions = useSuggestions();
  const focused = useListNav(useMemo(() => tasks.map((t) => t.id), [tasks]));
  if (q.isLoading) return <div className="page-body loading" />;
  return (
    <div className="page-body">
      <div className="list-wrap">
        {lane === "in_progress" && tasks.length > 3 && (
          <div className="list-summary">
            <span className="wip-warn">More than 3 at once. Try finishing one before starting another.</span>
          </div>
        )}
        {tasks.map((t) => (
          <ListCard key={t.id} t={t} focused={focused === t.id} suggestion={suggestions.get(t.id) ?? null} />
        ))}
        {tasks.length === 0 && (
          <Empty center title={`Nothing in ${LANE_LABELS[lane]}`}>
            <button type="button" className="link" onClick={() => openNewTask({ lane })}>
              Create a task
            </button>
          </Empty>
        )}
      </div>
    </div>
  );
}

function GroupedList({ scope }: { scope: Scope }) {
  const showDone = useUi((s) => s.filter.showDone);
  const q = useTasks(scopeFilter(scope, showDone));
  const tasks = useFiltered(q.data);
  const groups = useMemo(() => LANES.map((l) => ({ lane: l, items: tasks.filter((t) => t.lane === l) })).filter((g) => g.items.length > 0), [tasks]);
  const focused = useListNav(useMemo(() => groups.flatMap((g) => g.items.map((t) => t.id)), [groups]));
  if (q.isLoading) return <div className="page-body loading" />;
  return (
    <div className="page-body">
      <div className="list-wrap wide">
        {groups.map((g) => (
          <section key={g.lane} className="group">
            <a className="group-head" href={href.lane(g.lane)}>
              <StatusIcon lane={g.lane} />
              {LANE_LABELS[g.lane]}
              <span className="nav-count">{g.items.length}</span>
            </a>
            {g.items.map((t) => (
              <TaskRow key={t.id} t={t} focused={focused === t.id} />
            ))}
          </section>
        ))}
        {groups.length === 0 && <Empty center title="No tasks yet">Press {MOD}N to add one.</Empty>}
      </div>
    </div>
  );
}
