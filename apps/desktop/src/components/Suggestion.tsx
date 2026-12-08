// Shared pieces for agent suggestions: what would change, and answering a question.
// Used by the Inbox and the task page so both look and behave the same.
import { forgetUndo, pushUndo } from "../lib/undo";
import { reopenQuestion } from "../lib/actions";
import type { Continuation, Proposal } from "@mellow/core/types";
import { useQueryClient } from "@tanstack/react-query";
import { CornerDownLeft } from "lucide-react";
import { useState } from "react";
import { call } from "../lib/engine";
import { agentLabel, fieldLabel, fmtValue } from "../lib/format";
import { toast, toastError } from "../lib/toast";
import { Button, FromToChip } from "./ui";

/** Fields whose values are short enough for a from → to chip. */
const SHORT = new Set(["lane", "priority", "project"]);

/** Proposed changes: short fields as chips, long text as a readable block. */
export function ChangeList({ changes }: { changes: NonNullable<Proposal["changes"]> }) {
  return (
    <div className="change-list">
      {Object.entries(changes).map(([k, v]) => (
        <div key={k} className="change-field">
          <div className="change-label">{fieldLabel(k)}</div>
          {SHORT.has(k) ? (
            <div className="change-chips">
              <FromToChip field={k} from={v.from} to={v.to} hideLabel />
            </div>
          ) : (
            <div className="change-value">
              {fmtValue(v.to)}
              {v.from != null && v.from !== "" && <div className="change-was">Was: {fmtValue(v.from)}</div>}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/** A question from an agent: options as one-click answers, or a written reply. */
export function AnswerForm({ p, onDone }: { p: Proposal; onDone?: () => void }) {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [sending, setSending] = useState<string | null>(null);
  const send = async (answer: string) => {
    const a = answer.trim();
    if (!a || sending) return;
    setSending(a);
    try {
      await call("answerQuestion", p.id, a);
      // Carry on the agent session that asked, in the same conversation.
      const c = await call<Continuation>("continueAfterAnswer", p.id).catch((e) => {
        toastError(e);
        return { continued: null } as Continuation;
      });
      void qc.invalidateQueries();
      const who = c.agent ? agentLabel(c.agent) : "The agent";
      if (c.continued) {
        // The agent already has the answer, so there's nothing to take back.
        toast(
          c.continued === "app"
            ? `Opened ${who} in the Claude app. Your answer is copied: paste it (⌘V) and send.`
            : c.continued === "terminal"
              ? `Answer sent. ${who} is carrying on in Terminal.`
              : `Answer sent. ${who} is carrying on.`,
          "success",
          c.continued === "app" ? { ms: 10000 } : undefined,
        );
      } else {
        pushUndo("your answer", () => call("reopenQuestion", p.id), `answer:${p.id}`);
        toast("Answer saved. The next agent on this task will see it.", "info", {
          ms: 8000,
          action: {
            label: "Undo",
            run: () => {
              forgetUndo(`answer:${p.id}`);
              void reopenQuestion(p.id);
            },
          },
        });
      }
      setText("");
      onDone?.();
    } catch (e) {
      toastError(e);
    } finally {
      setSending(null);
    }
  };
  return (
    <div className="answer-form" onClick={(e) => e.stopPropagation()}>
      {p.question && <p className="answer-question">{p.question}</p>}
      {(p.options?.length ?? 0) > 0 && (
        <div className="answer-options" role="group" aria-label="Answers">
          {p.options!.map((o) => (
            <button key={o} type="button" className="answer-option" disabled={!!sending} onClick={() => void send(o)}>
              <span className="answer-radio" aria-hidden />
              <span className="answer-text">{o}</span>
              {sending === o && <span className="muted small">Sending…</span>}
            </button>
          ))}
        </div>
      )}
      <div className="answer-write">
        <textarea
          className="answer-input"
          rows={1}
          placeholder={(p.options?.length ?? 0) > 0 ? "Or write your own answer" : "Write your answer"}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            e.target.style.height = "auto";
            e.target.style.height = `${e.target.scrollHeight}px`;
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send(text);
            }
          }}
        />
        <Button size="sm" variant="primary" disabled={!text.trim() || !!sending} icon={<CornerDownLeft size={13} />} onClick={() => void send(text)}>
          Send
        </Button>
      </div>
    </div>
  );
}
