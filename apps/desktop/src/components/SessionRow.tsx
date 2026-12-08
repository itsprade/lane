// One agent session (a hand-off or a background Enrich run) with a way back into it.
import type { SessionRow as Session } from "@lane/core/types";
import { SquareArrowOutUpRight, Square } from "lucide-react";
import { useState } from "react";
import { call } from "../lib/engine";
import { agentLabel, timeAgo } from "../lib/format";
import { toast, toastError } from "../lib/toast";
import { Avatar, Button, IconButton } from "./ui";

export async function openSession(s: Session) {
  try {
    const r = await call<{ exact: boolean }>("openSession", s.id);
    if (!r.exact) toast(`Lane didn't save this run's id, so ${agentLabel(s.agent)} shows its list of past sessions. Pick this one there.`, "info", { ms: 7000 });
  } catch (e) {
    toastError(e);
  }
}

export function SessionItem({ s, task }: { s: Session; task?: { id: string; title: string } }) {
  const [busy, setBusy] = useState(false);
  const canOpen = s.agent === "claude-code" || s.agent === "codex";
  return (
    <div className="session-row">
      <Avatar actor={s.agent} size={18} />
      <div className="session-main">
        {task && (
          <a className="session-task" href={`#/task/${task.id}`}>
            <span className="mono task-id">{task.id}</span> {task.title}
          </a>
        )}
        <div className="session-meta">
          <span>{agentLabel(s.agent)}</span>
          <span className="session-kind">{s.kind === "enrich" ? "Enrich" : "Hand-off"}</span>
          <span className={`muted small ${s.ended_at ? "" : "session-live"}`}>{s.ended_at ? `finished ${timeAgo(s.ended_at)}` : `working · ${timeAgo(s.last_call_at)}`}</span>
        </div>
        {s.summary && <div className="small session-summary">{s.summary}</div>}
      </div>
      {canOpen && (
        <Button
          size="sm"
          variant="secondary"
          disabled={busy}
          icon={<SquareArrowOutUpRight size={12} />}
          title={s.session_ref ? "Reopen this conversation in Terminal" : "Open in Terminal (pick the session from the list)"}
          onClick={async () => {
            setBusy(true);
            await openSession(s);
            setBusy(false);
          }}
        >
          Open
        </Button>
      )}
      {!s.ended_at && (
        <IconButton label="Mark stopped" onClick={() => void call("closeSession", s.id).catch(toastError)}>
          <Square size={12} />
        </IconButton>
      )}
    </div>
  );
}
