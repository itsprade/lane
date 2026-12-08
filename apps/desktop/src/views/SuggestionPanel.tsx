// A suggested task isn't a task until you approve it, so it has no task page. This panel shows
// everything the agent drafted (and lets you tweak it) before you approve or dismiss.
import type { Lane, NewTaskDraft, Priority, Project, Proposal } from "@mellow/core/types";
import { ExternalLink } from "lucide-react";
import { InlineEditable } from "../components/InlineEditable";
import { SidePanel } from "../components/Overlay";
import { Avatar, Button, Chip } from "../components/ui";
import { call } from "../lib/engine";
import { actorStyle, LANE_LABELS, LANES, PRIORITIES, PRIORITY_LABELS, timeAgo } from "../lib/format";
import { toastError } from "../lib/toast";

export function SuggestionPanel({ p, projects, onClose, onApprove, onSkip }: { p: Proposal; projects: Project[]; onClose: () => void; onApprove: (id: number) => void; onSkip: (id: number) => void }) {
  const d = p.new_task!;
  const who = actorStyle(p.source?.kind === "github" ? "github" : p.created_by).label;
  const save = async (patch: Partial<NewTaskDraft>) => {
    try {
      await call("editProposal", p.id, { new_task: patch });
    } catch (e) {
      toastError(e);
    }
  };
  const known = d.project ? projects.find((x) => x.key === d.project || x.name.toLowerCase() === d.project!.toLowerCase()) : undefined;
  const projectValue = known?.key ?? d.project ?? "";

  return (
    <SidePanel
      onClose={onClose}
      width={520}
      title={
        <span className="row gap-6">
          <Chip tone="new">New</Chip>
          <span className="muted small">Suggested task · not created yet</span>
        </span>
      }
    >
      <div className="sp-title-row">
        <InlineEditable className="sp-title" value={d.title} required onSave={(v) => void save({ title: v })} ariaLabel="suggested title" testId="suggestion-title" />
      </div>
      <div className="sp-props">
        <Prop label="Project">
          <select className="select select-sm" value={projectValue} onChange={(e) => void save({ project: e.target.value || null })} aria-label="Project">
            <option value="">No project</option>
            {!known && d.project && <option value={d.project}>{d.project} (new)</option>}
            {projects.map((x) => (
              <option key={x.key} value={x.key}>
                {x.name}
              </option>
            ))}
          </select>
        </Prop>
        <Prop label="Status">
          <select className="select select-sm" value={d.lane ?? "backlog"} onChange={(e) => void save({ lane: e.target.value as Lane })} aria-label="Status">
            {LANES.filter((l) => l !== "done").map((l) => (
              <option key={l} value={l}>
                {LANE_LABELS[l]}
              </option>
            ))}
          </select>
        </Prop>
        <Prop label="Priority">
          <select className="select select-sm" value={d.priority} onChange={(e) => void save({ priority: e.target.value as Priority })} aria-label="Priority">
            {PRIORITIES.map((x) => (
              <option key={x} value={x}>
                {PRIORITY_LABELS[x]}
              </option>
            ))}
          </select>
        </Prop>
        {(d.lane === "waiting" || d.waiting_on) && (
          <Prop label="Waiting on">
            <InlineEditable value={d.waiting_on ?? null} placeholder="Who or what" onSave={(v) => void save({ waiting_on: v || null })} ariaLabel="waiting on" />
          </Prop>
        )}
        <Prop label="Goal">
          <InlineEditable value={d.goal ?? null} multiline placeholder="Why it matters" onSave={(v) => void save({ goal: v || null })} ariaLabel="goal" />
        </Prop>
        <Prop label="Done when">
          <InlineEditable value={d.done_when ?? null} multiline placeholder="How you'll know it's finished" onSave={(v) => void save({ done_when: v || null })} ariaLabel="done when" />
        </Prop>
        {!!d.tags?.length && (
          <Prop label="Tags">
            <span className="row gap-6">
              {d.tags.map((t) => (
                <Chip key={t} tone="muted">
                  {t}
                </Chip>
              ))}
            </span>
          </Prop>
        )}
      </div>

      {!!d.subtasks?.length && (
        <section className="sp-section">
          <h4 className="sp-h">Subtasks</h4>
          <ul className="sp-list">
            {d.subtasks.map((s, i) => (
              <li key={i}>{s.title}</li>
            ))}
          </ul>
        </section>
      )}

      {!!d.links?.length && (
        <section className="sp-section">
          <h4 className="sp-h">Links</h4>
          <ul className="sp-list">
            {d.links.map((l) => (
              <li key={l.url}>
                <a href={l.url} target="_blank" rel="noreferrer" className="link row gap-6">
                  <ExternalLink size={12} /> {l.title || l.url}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="sp-section">
        <h4 className="sp-h row gap-6">
          <Avatar actor={p.created_by} size={16} /> Why {who} suggests it <span className="muted small">· {timeAgo(p.created_at)}</span>
        </h4>
        <p className="sp-why">{p.reason}</p>
        {p.source?.title &&
          (p.source.url ? (
            <a className="ir-source" href={p.source.url} target="_blank" rel="noreferrer">
              {p.source.title}
            </a>
          ) : (
            <span className="ir-source">{p.source.title}</span>
          ))}
      </section>

      <div className="sp-actions">
        <Button
          variant="ghost"
          onClick={() => {
            onSkip(p.id);
            onClose();
          }}
        >
          Dismiss
        </Button>
        <Button
          variant="primary"
          data-testid="suggestion-approve"
          onClick={() => {
            onApprove(p.id);
            onClose();
          }}
        >
          Approve and create task
        </Button>
      </div>
    </SidePanel>
  );
}

function Prop({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="prop-row">
      <span className="prop-label">{label}</span>
      <div className="prop-cell">{children}</div>
    </div>
  );
}
