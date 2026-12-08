// This week: what you planned to do this week, what carried over from last week, and what's done.
import type { TaskSummary } from "@mellow/core/types";
import { useQuery } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { NavIcon } from "../components/icons";
import { useMemo, useState } from "react";
import { TaskRow } from "../components/Cards";
import { Empty, IconButton } from "../components/ui";
import { call } from "../lib/engine";
import { useListNav } from "../lib/hooks";
import { setPlanned } from "../lib/plan";
import { Header } from "../shell/Header";

type Plan = { week: string; tasks: (TaskSummary & { carried: boolean })[]; candidates: TaskSummary[] };

export const usePlan = () => useQuery({ queryKey: ["plan"], queryFn: () => call<Plan>("getPlan") });

function weekRange(week: string) {
  const [y, m, d] = week.split("-").map(Number) as [number, number, number];
  const start = new Date(y, m - 1, d);
  const end = new Date(y, m - 1, d + 6);
  const f = (x: Date) => x.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return `${f(start)} – ${f(end)}`;
}

function PlanRow({ t, focused, carried }: { t: TaskSummary; focused: boolean; carried?: boolean }) {
  return (
    <div className="plan-row">
      <TaskRow t={t} focused={focused} />
      {carried && <span className="plan-carried">From last week</span>}
      <IconButton label={`Remove ${t.id} from this week`} className="plan-remove" onClick={() => void setPlanned([t.id], false)}>
        <X size={14} />
      </IconButton>
    </div>
  );
}

export function ThisWeekPage() {
  const q = usePlan();
  const [adding, setAdding] = useState(false);
  const tasks = q.data?.tasks ?? [];
  const open = tasks.filter((t) => t.lane !== "done" && t.lane !== "done_week");
  const done = tasks.filter((t) => t.lane === "done" || t.lane === "done_week");
  const carried = open.filter((t) => t.carried);
  const planned = open.filter((t) => !t.carried);
  const candidates = q.data?.candidates ?? [];
  const navIds = useMemo(() => [...carried, ...planned, ...done].map((t) => t.id), [q.data]);
  const focused = useListNav(navIds);
  const pct = tasks.length ? Math.round((done.length / tasks.length) * 100) : 0;

  return (
    <div className="page">
      <Header title="This week" icon={<NavIcon kind="this_week" size={16} />} showFilter={false} />
      <div className="page-body">
        <div className="list-wrap wide plan">
          {q.data && (
            <div className="plan-summary">
              <span className="plan-range">{weekRange(q.data.week)}</span>
              {tasks.length > 0 && (
                <>
                  <span className="plan-progress" aria-hidden>
                    <span style={{ width: `${pct}%` }} />
                  </span>
                  <span className="muted small">
                    {done.length} of {tasks.length} done
                  </span>
                </>
              )}
            </div>
          )}

          {carried.length > 0 && (
            <section className="group">
              <div className="group-head">
                Carried over <span className="nav-count">{carried.length}</span>
                <span className="spacer" />
                <button type="button" className="link small" onClick={() => void setPlanned(carried.map((t) => t.id), true, { quiet: true })}>
                  Keep for this week
                </button>
              </div>
              {carried.map((t) => (
                <PlanRow key={t.id} t={t} focused={focused === t.id} carried />
              ))}
            </section>
          )}

          <section className="group">
            <div className="group-head">
              To do <span className="nav-count">{planned.length}</span>
            </div>
            {planned.map((t) => (
              <PlanRow key={t.id} t={t} focused={focused === t.id} />
            ))}
            {q.data && planned.length === 0 && carried.length === 0 && (
              <Empty title="Nothing planned yet">Add what you want to get done this week. Press W on any task, or pick from your tasks below.</Empty>
            )}
          </section>

          {done.length > 0 && (
            <section className="group">
              <div className="group-head">
                Done <span className="nav-count">{done.length}</span>
              </div>
              {done.map((t) => (
                <PlanRow key={t.id} t={t} focused={focused === t.id} />
              ))}
            </section>
          )}

          {candidates.length > 0 && (
            <section className="group plan-add">
              <button type="button" className="group-head plan-add-head" aria-expanded={adding} onClick={() => setAdding((a) => !a)}>
                <Plus size={14} /> Add from your tasks <span className="nav-count">{candidates.length}</span>
              </button>
              {adding &&
                candidates.map((t) => (
                  <div key={t.id} className="plan-row">
                    <TaskRow t={t} />
                    <button type="button" className="btn btn-secondary btn-sm plan-add-btn" onClick={() => void setPlanned([t.id], true, { quiet: true })}>
                      <Plus size={13} /> This week
                    </button>
                  </div>
                ))}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
