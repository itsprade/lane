// Links chips, context/comments list (ActivityItem) and the Composer (Flow-08).
import type { ContextKind, ContextRow, LinkRow, Task } from "@lane/core/types";
import { FileText, GitBranch, GitPullRequest, Hash, Link, Plus, Trash, Video, X } from "lucide-react";
import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import { Sparkle } from "../../components/icons";
import { InlineEditable } from "../../components/InlineEditable";
import { Avatar, Button, Checkbox, Chip, IconButton } from "../../components/ui";
import { call } from "../../lib/engine";
import { actorStyle, CONTEXT_LABELS, linkKindFromUrl, MOD, PR_STATE_LABELS, prStateVar, prTitleFromUrl, stamp } from "../../lib/format";
import { openUrl } from "../../lib/native";
import { toast, toastError } from "../../lib/toast";
import { reopenQuestion } from "../../lib/actions";
import { pushUndo } from "../../lib/undo";
import { useQueryClient } from "@tanstack/react-query";

const LINK_ICON: Record<string, React.ReactNode> = {
  pr: <GitPullRequest size={13} strokeWidth={1.5} />,
  branch: <GitBranch size={13} strokeWidth={1.5} />,
  slack: <Hash size={13} strokeWidth={1.5} />,
  meeting: <Video size={13} strokeWidth={1.5} />,
  doc: <FileText size={13} strokeWidth={1.5} />,
  issue: <FileText size={13} strokeWidth={1.5} />,
  other: <Link size={13} strokeWidth={1.5} />,
};

export function LinkChip({ link, onRemove }: { link: LinkRow; onRemove?: () => void }) {
  return (
    <span className="link-chip" title={link.url}>
      <button type="button" className="link-chip-main" onClick={() => void openUrl(link.url)}>
        {LINK_ICON[link.kind] ?? LINK_ICON.other}
        <span className="link-chip-title">{link.title}</span>
        {link.kind === "pr" && (
          <>
            <span className="pr-dot" style={{ background: prStateVar(link.state) }} />
            <span className="muted small">{link.state ? PR_STATE_LABELS[link.state] : ""}</span>
          </>
        )}
      </button>
      {onRemove && (
        <button type="button" className="link-chip-x" aria-label={`Remove ${link.title}`} onClick={onRemove}>
          <X size={11} />
        </button>
      )}
    </span>
  );
}

export function Links({ task }: { task: Task }) {
  const [adding, setAdding] = useState(false);
  const [url, setUrl] = useState("");
  const add = async () => {
    const u = url.trim();
    if (!u) return setAdding(false);
    if (!/^https?:\/\//i.test(u)) return toastError(new Error("Links need an http(s) URL"));
    const kind = linkKindFromUrl(u);
    try {
      await call("addLink", task.id, { kind, url: u, title: kind === "pr" ? prTitleFromUrl(u) : u.replace(/^https?:\/\/(www\.)?/, "").slice(0, 60) });
      setUrl("");
      setAdding(false);
    } catch (e) {
      toastError(e);
    }
  };
  return (
    <section className="detail-section" aria-label="Links">
      <div className="section-head">
        <h2>Links</h2>
      </div>
      <div className="links">
        {task.links.map((l) => (
          <LinkChip key={l.id} link={l} onRemove={() => void call("removeLink", l.id).catch(toastError)} />
        ))}
        {adding ? (
          <input
            autoFocus
            className="input input-sm link-input"
            placeholder="Paste a link"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onBlur={() => void add()}
            onKeyDown={(e) => {
              if (e.key === "Enter") void add();
              if (e.key === "Escape") {
                e.stopPropagation();
                setUrl("");
                setAdding(false);
              }
            }}
          />
        ) : (
          <button type="button" className="add-chip" onClick={() => setAdding(true)}>
            <Plus size={12} /> Add link
          </button>
        )}
      </div>
    </section>
  );
}

const KIND_TONE: Partial<Record<ContextKind, "agent" | "progress" | "waiting" | "week" | "new" | "muted">> = {
  decision: "week",
  finding: "agent",
  left_off: "progress",
  question: "waiting",
  created: "muted",
  note: "muted",
  comment: "muted",
};

/** On an answered question: take the answer back so the question shows again and you can pick another. */
function ChangeAnswer({ contextId, body }: { contextId: number; body: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="link small activity-action"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const qid = await call<number | null>("questionForDecision", contextId);
          if (qid == null) toast("This answer can't be changed: the question is gone", "error");
          else {
            await reopenQuestion(qid);
            const previous = body.split("\nA: ").slice(1).join("\nA: ");
            if (previous) pushUndo("changing the answer", () => call("answerQuestion", qid, previous));
          }
        } catch (e) {
          toastError(e);
        } finally {
          setBusy(false);
        }
      }}
    >
      Change answer
    </button>
  );
}

export function ActivityItem({ c }: { c: ContextRow }) {
  const a = actorStyle(c.author);
  const mine = c.author === "me" && (c.kind === "comment" || c.kind === "decision" || c.kind === "note");
  return (
    <div className={`activity ${c.kind === "created" ? "compact" : ""}`} data-testid="activity">
      <Avatar actor={c.author} size={22} />
      <div className="activity-main">
        <div className="activity-head">
          <span className="activity-author">{a.label}</span>
          <Chip tone={KIND_TONE[c.kind]}>{CONTEXT_LABELS[c.kind]}</Chip>
          {c.ask_agent && (
            <span className="agent-badge" title="The agent was asked to act on this">
              <Sparkle size={10} /> for agent
            </span>
          )}
          <span className="muted small">{stamp(c.at)}</span>
          {c.source?.url && (
            <button type="button" className="link small" onClick={() => void openUrl(c.source!.url!)}>
              {c.source.title ?? "Source"}
            </button>
          )}
          {c.kind === "decision" && <ChangeAnswer contextId={c.id} body={c.body} />}
          {mine && (
            <IconButton label="Delete" className="hover-only" onClick={() => void call("deleteContext", c.id).catch(toastError)}>
              <Trash size={13} strokeWidth={1.5} />
            </IconButton>
          )}
        </div>
        {c.kind !== "created" &&
          (mine ? (
            <InlineEditable className="activity-body" multiline value={c.body} required onSave={(v) => void call("updateContext", c.id, v).catch(toastError)} />
          ) : (
            <div className="activity-body">{c.body}</div>
          ))}
      </div>
    </div>
  );
}

export type ComposerHandle = { focus: () => void };

export const Composer = forwardRef<ComposerHandle, { taskId: string; subtaskId?: number | null; placeholder?: string }>(function Composer({ taskId, subtaskId, placeholder }, ref) {
  const [body, setBody] = useState("");
  const [ask, setAsk] = useState(false);
  const [kind, setKind] = useState<ContextKind>("comment");
  const [expanded, setExpanded] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const qc = useQueryClient();
  useImperativeHandle(ref, () => ({ focus: () => ta.current?.focus() }));

  const send = async () => {
    const b = body.trim();
    if (!b) return;
    setBody("");
    try {
      const t = await call<Task>("addContext", taskId, { kind, body: b, ask_agent: ask, ...(subtaskId ? { subtask_id: subtaskId } : {}) });
      qc.setQueryData(["task", taskId], t);
      setAsk(false);
      setKind("comment");
      setExpanded(false);
      ta.current?.blur();
    } catch (e) {
      setBody(b);
      toastError(e);
    }
  };

  return (
    <div className={`composer ${expanded || body ? "expanded" : ""}`}>
      <textarea
        ref={ta}
        className="composer-input"
        placeholder={placeholder ?? "Leave a comment…"}
        value={body}
        rows={expanded || body ? 3 : 1}
        aria-label="Comment"
        data-testid="composer"
        onFocus={() => setExpanded(true)}
        onBlur={() => !body && setExpanded(false)}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void send();
          }
          if (e.key === "Escape") {
            e.stopPropagation();
            ta.current?.blur();
          }
        }}
      />
      {(expanded || body) && (
        <div className="composer-foot" onMouseDown={(e) => e.target !== e.currentTarget && (e.target as HTMLElement).tagName !== "SELECT" && e.preventDefault()}>
          <label className="check-label">
            <Checkbox checked={ask} onChange={setAsk} label="Ask the agent to act on this" />
            <Sparkle size={11} color="var(--agent-text)" />
            Ask the agent to act on this
          </label>
          <span className="spacer" />
          <select className="select select-sm" value={kind} onChange={(e) => setKind(e.target.value as ContextKind)} aria-label="Kind">
            <option value="comment">Comment</option>
            <option value="decision">Decision</option>
            <option value="note">Note</option>
            <option value="left_off">Left off</option>
          </select>
          <Button size="sm" variant="primary" kbd={`${MOD}↵`} disabled={!body.trim()} onClick={() => void send()}>
            Comment
          </Button>
        </div>
      )}
    </div>
  );
});
