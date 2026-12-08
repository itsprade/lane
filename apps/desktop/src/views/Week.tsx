// Week view (Flow-06): rows = tasks, 7 day columns, coloured segments; today highlighted.
import type { WeekRow } from "@lane/core/types";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { ProjectDot, StatusIcon } from "../components/icons";
import { Button, Empty, IconButton } from "../components/ui";
import { useListNav } from "../lib/hooks";
import { useWeek } from "../lib/queries";
import { href } from "../lib/router";
import { useUi } from "../lib/ui-store";

type Kind = WeekRow["days"][number][number];
const KINDS: { kind: Kind; label: string; color: string }[] = [
  { kind: "in_progress", label: "In progress", color: "var(--lane-progress)" },
  { kind: "waiting", label: "Waiting", color: "var(--lane-waiting)" },
  { kind: "agent", label: "Agent working", color: "var(--agent-text)" },
  { kind: "merged", label: "Merged", color: "var(--pr-merged)" },
  { kind: "done", label: "Done", color: "var(--lane-done)" },
];
const COLOR = Object.fromEntries(KINDS.map((k) => [k.kind, k.color])) as Record<Kind, string>;

export function WeekView({ project }: { project: string | null }) {
  const [start, setStart] = useState<string | null>(null);
  const q = useWeek(start);
  const filter = useUi((s) => s.filter);
  const weekStart = q.data ? new Date(q.data.start) : null;
  const days = useMemo(() => (weekStart ? Array.from({ length: 7 }, (_, i) => new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + i)) : []), [q.data?.start]);
  const today = new Date().toDateString();
  const rows = useMemo(
    () => (q.data?.rows ?? []).filter((r) => (!project || r.task.project === project) && (!filter.project || r.task.project === filter.project) && (!filter.priority || r.task.priority === filter.priority)),
    [q.data, project, filter],
  );
  const focused = useListNav(useMemo(() => rows.map((r) => r.task.id), [rows]));
  const shift = (n: number) => {
    if (!weekStart) return;
    const d = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + n * 7);
    setStart(d.toISOString());
  };

  return (
    <div className="page-body">
      <div className="week">
        <div className="week-toolbar">
          <IconButton label="Previous week" onClick={() => shift(-1)}>
            <ChevronLeft size={16} />
          </IconButton>
          <span className="week-range">{days.length ? `${days[0]!.toLocaleDateString(undefined, { month: "short", day: "numeric" })} – ${days[6]!.toLocaleDateString(undefined, { month: "short", day: "numeric" })}` : ""}</span>
          <IconButton label="Next week" onClick={() => shift(1)}>
            <ChevronRight size={16} />
          </IconButton>
          {start && (
            <Button size="sm" variant="ghost" onClick={() => setStart(null)}>
              This week
            </Button>
          )}
          <span className="spacer" />
          <div className="week-legend">
            {KINDS.map((k) => (
              <span key={k.kind}>
                <span className="legend-sw" style={{ background: k.color }} />
                {k.label}
              </span>
            ))}
          </div>
        </div>
        <div className="week-grid" role="table">
          <div className="week-row week-head" role="row">
            <div className="week-task" role="columnheader">
              Task
            </div>
            {days.map((d) => (
              <div key={d.toISOString()} role="columnheader" className={`week-day ${d.toDateString() === today ? "today" : ""}`}>
                <span>{d.toLocaleDateString(undefined, { weekday: "short" })}</span>
                <span className="week-date">{d.getDate()}</span>
              </div>
            ))}
          </div>
          {rows.map((r) => (
            <div key={r.task.id} role="row" className={`week-row ${focused === r.task.id ? "focused" : ""}`} data-task-id={r.task.id}>
              <a className="week-task" href={href.task(r.task.id)}>
                <StatusIcon lane={r.task.lane} size={13} />
                <span className="mono task-id">{r.task.id}</span>
                <span className="week-title">{r.task.title}</span>
                {r.task.project && <ProjectDot color={r.task.project_color} size={7} />}
              </a>
              {r.days.map((kinds, i) => {
                const slots = KINDS.filter((k) => r.days.some((d) => d.includes(k.kind)));
                const prev = r.days[i - 1] ?? [];
                const next = r.days[i + 1] ?? [];
                return (
                  <div key={i} role="cell" className={`week-cell ${days[i]?.toDateString() === today ? "today" : ""}`}>
                    {slots.map((k) => (
                      <span
                        key={k.kind}
                        title={k.label}
                        data-off={kinds.includes(k.kind) ? undefined : ""}
                        className={`seg ${prev.includes(k.kind) ? "join-l" : ""} ${next.includes(k.kind) ? "join-r" : ""} ${k.kind === "merged" || k.kind === "done" ? "seg-point" : ""}`}
                        style={{ background: COLOR[k.kind] }}
                      />
                    ))}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {q.data && rows.length === 0 && <Empty title="Nothing this week yet">Tasks you work on show up here.</Empty>}
      </div>
    </div>
  );
}
