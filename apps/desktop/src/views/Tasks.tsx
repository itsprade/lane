// All tasks / lane list / board / project views (Flow-04, Flow-05) and the header switch.
import type { Lane, Proposal, TaskSummary } from "@lane/core/types";
import { Layers } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { BoardCard, describeProposal, ListCard, type Suggestion, TaskRow } from "../components/Cards";
import { StatusIcon } from "../components/icons";
import { Empty } from "../components/ui";
import { approveWithToast } from "../lib/actions";
import { LANE_LABELS, LANES, MOD } from "../lib/format";
import { useListNav } from "../lib/hooks";
import { type ListFilter, useInbox, useMoveTask, useProjects, useTasks } from "../lib/queries";
import { href, navigate } from "../lib/router";
import { openHandoff, openNewTask, useUi } from "../lib/ui-store";
import { Header, type ViewKind } from "../shell/Header";
import { WeekView } from "./Week";

type Scope = { kind: "all" } | { kind: "lane"; lane: Lane } | { kind: "project"; key: string };

function useFiltered(tasks: TaskSummary[] | undefined) {
  const filter = useUi((s) => s.filter);
  return useMemo(() => (tasks ?? []).filter((t) => (!filter.project || t.project === filter.project) && (!filter.priority || t.priority === filter.priority)), [tasks, filter]);
}

export function TasksPage({ scope, view }: { scope: Scope; view: ViewKind }) {
  const projects = useProjects().data ?? [];
  const project = scope.kind === "project" ? projects.find((p) => p.key === scope.key) : undefined;
  const title = scope.kind === "lane" ? LANE_LABELS[scope.lane] : scope.kind === "project" ? (project?.name ?? scope.key) : "All tasks";
  const icon = scope.kind === "lane" ? <StatusIcon lane={scope.lane} size={16} /> : scope.kind === "project" ? <span className="proj-square lg" style={{ background: project?.color }} /> : <Layers size={16} strokeWidth={1.5} />;

  const onView = (v: ViewKind) => {
    if (scope.kind === "project") return navigate(href.project(scope.key, v));
    if (v === "board") return navigate("/board");
    if (v === "week") return navigate("/week");
    return navigate(scope.kind === "lane" ? href.lane(scope.lane) : "/all");
  };

  return (
    <div className="page">
      <Header
        title={title}
        icon={icon}
        view={view}
        onView={onView}
        newTaskDefaults={{ ...(scope.kind === "lane" ? { lane: scope.lane } : {}), ...(scope.kind === "project" ? { project: scope.key } : {}) }}
      />
      {view === "board" && <Board scope={scope} />}
      {view === "list" && (scope.kind === "lane" ? <LaneList lane={scope.lane} /> : <GroupedList scope={scope} />)}
      {view === "week" && <WeekView project={scope.kind === "project" ? scope.key : null} />}
    </div>
  );
}

function scopeFilter(scope: Scope, includeDone: boolean): ListFilter {
  if (scope.kind === "lane") return { lane: scope.lane };
  if (scope.kind === "project") return { project: scope.key, include_done: includeDone };
  return { include_done: includeDone };
}

const DONE_PREVIEW = 30;

function Board({ scope }: { scope: Scope }) {
  const q = useTasks(scopeFilter(scope, true));
  const tasks = useFiltered(q.data);
  const move = useMoveTask();
  const [dragOver, setDragOver] = useState<Lane | null>(null);
  const [showAllDone, setShowAllDone] = useState(false);
  const cols = useMemo(() => {
    const m = new Map<Lane, TaskSummary[]>(LANES.map((l) => [l, []]));
    for (const t of tasks) m.get(t.lane)!.push(t);
    return m;
  }, [tasks]);
  const navIds = useMemo(() => LANES.flatMap((l) => (l === "done" && !showAllDone ? cols.get(l)!.slice(0, DONE_PREVIEW) : cols.get(l)!).map((t) => t.id)), [cols, showAllDone]);
  const focused = useListNav(navIds);
  const onDragStart = useCallback((e: React.DragEvent, id: string) => {
    e.dataTransfer.setData("text/lane-task", id);
    e.dataTransfer.effectAllowed = "move";
  }, []);

  if (q.isLoading) return <div className="page-body loading" />;
  return (
    <div className="board" data-testid="board">
      {LANES.map((l) => {
        const items = cols.get(l)!;
        const shown = l === "done" && !showAllDone ? items.slice(0, DONE_PREVIEW) : items;
        return (
          <section
            key={l}
            className={`board-col ${dragOver === l ? "drag-over" : ""}`}
            aria-label={LANE_LABELS[l]}
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes("text/lane-task")) {
                e.preventDefault();
                setDragOver(l);
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(null);
              const id = e.dataTransfer.getData("text/lane-task");
              const t = tasks.find((x) => x.id === id);
              if (t && t.lane !== l) move.mutate({ id, lane: l });
            }}
          >
            <div className="board-col-head">
              <StatusIcon lane={l} />
              <span>{LANE_LABELS[l]}</span>
              <span className="nav-count">{items.length}</span>
              <span className="spacer" />
              {l !== "done" && (
                <button type="button" className="icon-btn" aria-label={`New task in ${LANE_LABELS[l]}`} onClick={() => openNewTask({ lane: l, ...(scope.kind === "project" ? { project: scope.key } : {}) })}>
                  +
                </button>
              )}
            </div>
            <div className="board-col-body">
              {shown.map((t) => (
                <BoardCard key={t.id} t={t} focused={focused === t.id} onDragStart={onDragStart} />
              ))}
              {l === "done" && items.length > DONE_PREVIEW && !showAllDone && (
                <button type="button" className="board-more" onClick={() => setShowAllDone(true)}>
                  Show all {items.length}
                </button>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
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
          <Empty title={`Nothing in ${LANE_LABELS[lane]}`}>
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
  const [showDone, setShowDone] = useState(false);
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
        {groups.length === 0 && <Empty title="No tasks yet">Press {MOD}N to add one.</Empty>}
        <button type="button" className="link show-done" onClick={() => setShowDone((s) => !s)}>
          {showDone ? "Hide done" : "Show done"}
        </button>
      </div>
    </div>
  );
}
