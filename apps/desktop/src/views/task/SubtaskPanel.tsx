// Subtask side panel (Flow-14, 460 px).
import type { Task } from "@mellow/core/types";
import { ArrowUpRight, Trash } from "lucide-react";
import { Sparkle } from "../../components/icons";
import { InlineEditable } from "../../components/InlineEditable";
import { SidePanel } from "../../components/Overlay";
import { Button, Checkbox, Segmented } from "../../components/ui";
import { call } from "../../lib/engine";
import { useUpdateSubtask } from "../../lib/queries";
import { href, navigate } from "../../lib/router";
import { toast, toastError } from "../../lib/toast";
import { openHandoff } from "../../lib/ui-store";
import { ActivityItem, Composer } from "./Activity";

export function SubtaskPanel({ task, subtaskId }: { task: Task; subtaskId: number }) {
  const s = task.subtasks.find((x) => x.id === subtaskId);
  const upd = useUpdateSubtask(task.id);
  const close = () => navigate(href.task(task.id));
  if (!s) return null;
  const save = (patch: Parameters<typeof upd.mutate>[0]["patch"]) => upd.mutate({ id: s.id, patch });
  const ctx = task.context.filter((c) => c.subtask_id === s.id);

  return (
    <SidePanel
      onClose={close}
      title={
        <span className="muted small">Subtask</span>
      }
    >
      <div className="sp-title-row">
        <Checkbox checked={s.done} size={16} label="Done" onChange={(v) => save({ done: v })} />
        <InlineEditable className="sp-title" value={s.title} required onSave={(v) => save({ title: v })} ariaLabel="subtask title" />
      </div>
      <div className="sp-props">
        <div className="prop-row">
          <span className="prop-label">Status</span>
          <div className="prop-cell">
            <Segmented size="sm" value={s.done ? "done" : "open"} onChange={(v) => save({ done: v === "done" })} options={[{ value: "open", label: "Open" }, { value: "done", label: "Done" }]} />
          </div>
        </div>
        <div className="prop-row">
          <span className="prop-label">Owner</span>
          <div className="prop-cell">
            <Segmented size="sm" value={s.owner} onChange={(v) => save({ owner: v })} options={[{ value: "me", label: "Me" }, { value: "agent", label: <><Sparkle size={10} /> Agent</> }]} />
          </div>
        </div>
        <div className="prop-row">
          <span className="prop-label">Commit</span>
          <div className="prop-cell">
            <InlineEditable className="prop-inline mono" value={s.commit} placeholder="Add commit" onSave={(v) => save({ commit: v || null })} />
          </div>
        </div>
        <div className="prop-row">
          <span className="prop-label">Blocks</span>
          <div className="prop-cell">
            <InlineEditable className="prop-inline" value={s.blocks} placeholder="Nothing" onSave={(v) => save({ blocks: v || null })} />
          </div>
        </div>
      </div>
      <div className="sp-section">
        <div className="rp-head">Notes</div>
        <InlineEditable className="sp-notes" multiline value={s.notes} placeholder="Add notes for whoever picks this up…" onSave={(v) => save({ notes: v || null })} />
      </div>
      <div className="sp-section">
        <div className="rp-head">Comments</div>
        {ctx.map((c) => (
          <ActivityItem key={c.id} c={c} />
        ))}
        <Composer taskId={task.id} subtaskId={s.id} placeholder="Leave a comment…" />
      </div>
      <div className="sp-actions">
        <Button variant="primary" icon={<Sparkle size={13} />} onClick={() => openHandoff(task.id, s.id)}>
          Hand off this subtask
        </Button>
        <Button
          icon={<ArrowUpRight size={14} />}
          onClick={async () => {
            try {
              const t = await call<Task>("subtaskToTask", s.id);
              toast(`Created ${t.id}`, "success");
              navigate(href.task(t.id));
            } catch (e) {
              toastError(e);
            }
          }}
        >
          Make it a task
        </Button>
        <span className="spacer" />
        <Button
          variant="danger"
          icon={<Trash size={14} />}
          onClick={async () => {
            try {
              await call("deleteSubtask", s.id);
              close();
            } catch (e) {
              toastError(e);
            }
          }}
        >
          Delete
        </Button>
      </div>
    </SidePanel>
  );
}
