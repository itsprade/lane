// One agent session (a hand-off or a background Enrich run) with a way back into it.
import type { SessionRow as Session } from "@mellow/core/types";
import { SquareArrowOutUpRight, Square } from "lucide-react";
import { useState } from "react";
import { call } from "../lib/engine";
import { agentLabel, timeAgo } from "../lib/format";
import { toast, toastError } from "../lib/toast";
import { Avatar, Button, IconButton } from "./ui";

export async function openSession(s: Session) {
  try {
    const r = await call<{ exact: boolean }>("openSession", s.id);
    if (!r.exact) toast(`Mellow didn't save this run's id, so ${agentLabel(s.agent)} shows its list of past sessions. Pick this one there.`, "info", { ms: 7000 });
  } catch (e) {
    toastError(e);
  }
}

export function SessionItem({ s, task, compact = false }: { s: Session; task?: { id: string; title: string }; compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const canOpen = s.agent === "claude-code" || s.agent === "codex";
  const long = (s.summary?.length ?? 0) > (compact ? 140 : 170);
  const open = async () => {
    setBusy(true);
    await openSession(s);
    setBusy(false);
  };
  const title = s.session_ref ? "Reopen this conversation" : "Open (pick the session from the list)";
  return (
    <div className={`session-row ${compact ? "compact" : ""} ${s.ended_at ? "" : "live"}`}>
      <Avatar actor={s.agent} size={compact ? 16 : 18} />
      <div className="session-main">
        {task && (
          <a className="session-task" href={`#/task/${task.id}`}>
            <span className="mono task-id">{task.id}</span> {task.title}
          </a>
        )}
        <div className="session-meta">
          <span className="session-agent">{agentLabel(s.agent)}</span>
          <span className="session-dim">{s.kind === "enrich" ? "Enrich" : "Hand-off"}</span>
          <span className={s.ended_at ? "session-dim" : "session-live"}>{s.ended_at ? timeAgo(s.ended_at) : `working · ${timeAgo(s.last_call_at)}`}</span>
        </div>
      </div>
      <div className="session-actions">
        {canOpen &&
          (compact ? (
            <IconButton label={title} disabled={busy} onClick={() => void open()}>
              <SquareArrowOutUpRight size={13} />
            </IconButton>
          ) : (
            <Button size="sm" variant="secondary" disabled={busy} icon={<SquareArrowOutUpRight size={12} />} title={title} onClick={() => void open()}>
              Open
            </Button>
          ))}
        {!s.ended_at && (
          <IconButton label="Mark stopped" onClick={() => void call("closeSession", s.id).catch(toastError)}>
            <Square size={12} />
          </IconButton>
        )}
      </div>
      {s.summary && (
        <div className="session-summary">
          <div className={long && !more ? "clamped" : undefined}>{s.summary}</div>
          {long && (
            <button type="button" className="session-more" onClick={() => setMore((m) => !m)}>
              {more ? "Show less" : "Show more"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
