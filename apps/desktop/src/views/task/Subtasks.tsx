// Subtasks inline (Flow-13): tick, inline edit, owner, hover actions, new-subtask row with Me/Agent, ↵ add, ⇥ indent.
import type { SubtaskOwner, SubtaskRow, Task } from "@mellow/core/types";
import { PanelRightOpen, Plus, Trash } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { Sparkle } from "../../components/icons";
import { InlineEditable } from "../../components/InlineEditable";
import { Avatar, Checkbox, IconButton, KeyHint, Segmented } from "../../components/ui";
import { call } from "../../lib/engine";
import { useUpdateSubtask } from "../../lib/queries";
import { href, navigate } from "../../lib/router";
import { toastError } from "../../lib/toast";
import { openHandoff } from "../../lib/ui-store";
import { useQueryClient } from "@tanstack/react-query";

type Node = SubtaskRow & { depth: number };

export function flattenSubtasks(list: SubtaskRow[]): Node[] {
  const ids = new Set(list.map((s) => s.id));
  const kids = new Map<number | null, SubtaskRow[]>();
  for (const s of list) {
    const p = s.parent_id && ids.has(s.parent_id) ? s.parent_id : null;
    (kids.get(p) ?? kids.set(p, []).get(p)!).push(s);
  }
  const out: Node[] = [];
  const walk = (p: number | null, depth: number) => {
    for (const s of kids.get(p) ?? []) {
      out.push({ ...s, depth });
      walk(s.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export function Subtasks({ task }: { task: Task }) {
  const nodes = useMemo(() => flattenSubtasks(task.subtasks), [task.subtasks]);
  const upd = useUpdateSubtask(task.id);
  const qc = useQueryClient();
  const done = task.subtasks.filter((s) => s.done).length;

  const remove = async (id: number) => {
    qc.setQueryData<Task>(["task", task.id], (t) => (t ? { ...t, subtasks: t.subtasks.filter((s) => s.id !== id) } : t));
    try {
      await call("deleteSubtask", id);
    } catch (e) {
      toastError(e);
      void qc.invalidateQueries({ queryKey: ["task", task.id] });
    }
  };

  return (
    <section className="detail-section" aria-label="Subtasks">
      <div className="section-head">
        <h2>Subtasks</h2>
        {task.subtasks.length > 0 && (
          <span className="muted small">
            {done}/{task.subtasks.length}
          </span>
        )}
      </div>
      <div className="subtasks">
        {nodes.map((s) => (
          <div key={s.id} className={`subtask ${s.done ? "done" : ""}`} style={{ paddingLeft: 6 + s.depth * 22 }} data-testid="subtask">
            <Checkbox checked={s.done} label={`Done: ${s.title}`} onChange={(v) => upd.mutate({ id: s.id, patch: { done: v } })} />
            <InlineEditable className="subtask-title" value={s.title} required onSave={(v) => upd.mutate({ id: s.id, patch: { title: v } })} ariaLabel="subtask title" />
            <span className="subtask-actions">
              <IconButton label="Open subtask" onClick={() => navigate(href.task(task.id, s.id))}>
                <PanelRightOpen size={14} strokeWidth={1.5} />
              </IconButton>
              <IconButton label="Hand off this subtask" onClick={() => openHandoff(task.id, s.id)}>
                <Sparkle size={13} />
              </IconButton>
              <IconButton label="Delete subtask" onClick={() => void remove(s.id)}>
                <Trash size={14} strokeWidth={1.5} />
              </IconButton>
            </span>
            <button type="button" className="owner-btn" title={`Owner: ${s.owner === "agent" ? "agent" : "me"} (click to switch)`} onClick={() => upd.mutate({ id: s.id, patch: { owner: s.owner === "agent" ? "me" : "agent" } })}>
              {s.owner === "agent" ? (
                <span className="owner-agent">
                  <Sparkle size={11} />
                </span>
              ) : (
                <Avatar actor="me" size={18} />
              )}
            </button>
          </div>
        ))}
        <NewSubtaskRow task={task} lastTopLevel={nodes.filter((n) => n.depth === 0).at(-1)?.id ?? null} />
      </div>
    </section>
  );
}

function NewSubtaskRow({ task, lastTopLevel }: { task: Task; lastTopLevel: number | null }) {
  const [title, setTitle] = useState("");
  const [owner, setOwner] = useState<SubtaskOwner>("me");
  const [indent, setIndent] = useState(false);
  const [active, setActive] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const qc = useQueryClient();

  const add = async () => {
    const t = title.trim();
    if (!t) return;
    setTitle("");
    try {
      const row = await call<SubtaskRow>("addSubtask", task.id, { title: t, owner, parent_id: indent ? lastTopLevel : null });
      qc.setQueryData<Task>(["task", task.id], (x) => (x ? { ...x, subtasks: [...x.subtasks, row] } : x));
    } catch (e) {
      toastError(e);
      setTitle(t);
    }
  };

  if (!active)
    return (
      <button type="button" className="add-row" onClick={() => setActive(true)} data-testid="add-subtask">
        <Plus size={14} strokeWidth={1.5} /> Add subtask
      </button>
    );
  return (
    <div className="subtask new" style={{ paddingLeft: 6 + (indent ? 22 : 0) }}>
      <span className="checkbox ghost" />
      <input
        ref={ref}
        autoFocus
        className="inline-input subtask-input"
        placeholder="Subtask title"
        value={title}
        aria-label="New subtask"
        onChange={(e) => setTitle(e.target.value)}
        onBlur={() => !title && setActive(false)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void add();
          } else if (e.key === "Tab") {
            e.preventDefault();
            if (lastTopLevel) setIndent(!e.shiftKey);
          } else if (e.key === "Escape") {
            e.stopPropagation();
            setTitle("");
            setActive(false);
          }
        }}
      />
      {/* mousedown would blur (and close) the input */}
      <span onMouseDown={(e) => e.preventDefault()}>
        <Segmented
          size="sm"
          value={owner}
          onChange={(v) => {
            setOwner(v);
            ref.current?.focus();
          }}
          options={[
            { value: "me", label: "Me" },
            { value: "agent", label: <><Sparkle size={10} /> Agent</> },
          ]}
        />
      </span>
      <span className="key-hints nowrap">
        <KeyHint keys="↵">add</KeyHint>
        <KeyHint keys="⇥">indent</KeyHint>
      </span>
    </div>
  );
}
