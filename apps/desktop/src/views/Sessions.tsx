// Agent sessions: every hand-off and Enrich run, newest first, each one reopenable.
import type { SessionRow } from "@mellow/core/types";
import { SquareTerminal } from "lucide-react";
import { NavIcon } from "../components/icons";
import { useQuery } from "@tanstack/react-query";
import { SessionItem } from "../components/SessionRow";
import { Empty, Spinner } from "../components/ui";
import { call } from "../lib/engine";
import { Header } from "../shell/Header";

type Row = SessionRow & { task_title: string };

export function SessionsPage() {
  const q = useQuery({ queryKey: ["sessions"], queryFn: () => call<Row[]>("listSessions"), refetchInterval: 10_000 });
  const rows = q.data ?? [];
  const live = rows.filter((s) => !s.ended_at);
  const done = rows.filter((s) => s.ended_at);
  return (
    <div className="page">
      <Header title="Agent sessions" icon={<NavIcon kind="sessions" size={16} />} showFilter={false} />
      <div className="page-body">
        <div className="sessions">
          {q.isLoading && <Spinner />}
          {q.data && rows.length === 0 && (
            <Empty center title="No agent sessions yet" icon={<SquareTerminal size={22} />}>
              Hand off a task or press Enrich, and the run shows up here so you can reopen it.
            </Empty>
          )}
          {live.length > 0 && (
            <section className="sessions-group">
              <div className="sessions-head">Working now</div>
              {live.map((s) => (
                <SessionItem key={s.id} s={s} task={{ id: s.task_id, title: s.task_title }} />
              ))}
            </section>
          )}
          {done.length > 0 && (
            <section className="sessions-group">
              <div className="sessions-head">Finished</div>
              {done.map((s) => (
                <SessionItem key={s.id} s={s} task={{ id: s.task_id, title: s.task_title }} />
              ))}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
