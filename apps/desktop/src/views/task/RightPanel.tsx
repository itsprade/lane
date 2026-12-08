// Right panel (280 px): Status, Priority, Project, Next action, Waiting on, Tags, Created; Agent sessions.
import { SessionItem } from "../../components/SessionRow";
import type { NextActionOwner, Task } from "@mellow/core/types";
import { CalendarCheck, Square } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { setPlanned } from "../../lib/plan";
import { useState } from "react";
import { PriorityIcon, ProjectDot, Sparkle } from "../../components/icons";
import { Dropdown, MenuList } from "../../components/Menu";
import { Avatar, Button, IconButton, KeyHint, Segmented } from "../../components/ui";
import { call } from "../../lib/engine";
import { actorStyle, agentLabel, PRIORITIES, PRIORITY_LABELS, shortDate, timeAgo } from "../../lib/format";
import { useProjects, useUpdateTask } from "../../lib/queries";
import { toastError } from "../../lib/toast";
import { StatusMenu } from "./StatusMenu";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="prop-row">
      <span className="prop-label">{label}</span>
      <div className="prop-cell">{children}</div>
    </div>
  );
}

function TextPopover({ value, placeholder, onSave, display, testId }: { value: string; placeholder: string; onSave: (v: string) => void; display: React.ReactNode; testId?: string }) {
  const [draft, setDraft] = useState(value);
  return (
    <Dropdown
      align="end"
      width={240}
      block
      onOpenChange={(o) => o && setDraft(value)}
      trigger={({ toggle }) => (
        <button type="button" className="prop-value" onClick={toggle} data-testid={testId}>
          {display}
        </button>
      )}
    >
      {(close) => (
        <div className="menu-field">
          <input
            autoFocus
            className="input input-sm"
            placeholder={placeholder}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                onSave(draft.trim());
                close();
              }
            }}
          />
          <div className="menu-field-hint key-hints">
            <KeyHint keys="↵">save</KeyHint>
            <KeyHint keys="esc">cancel</KeyHint>
          </div>
        </div>
      )}
    </Dropdown>
  );
}

/** Adds the task to this week's plan, or takes it off. */
function PlanToggle({ id }: { id: string }) {
  const planned = useQuery({ queryKey: ["plannedIds"], queryFn: () => call<string[]>("plannedIds") });
  const on = planned.data?.includes(id) ?? false;
  return (
    <button type="button" className={`prop-value plan-toggle ${on ? "on" : ""}`} aria-pressed={on} onClick={() => void setPlanned([id], !on)}>
      <CalendarCheck size={13} strokeWidth={1.6} />
      {on ? "Planned" : <span className="muted">Add to this week</span>}
    </button>
  );
}

export function RightPanel({ task, priorityOpen, onPriorityOpen }: { task: Task; priorityOpen?: boolean; onPriorityOpen?: (o: boolean) => void }) {
  const update = useUpdateTask();
  const projects = useProjects().data ?? [];
  const save = (patch: Parameters<typeof update.mutate>[0]["patch"]) => update.mutate({ id: task.id, patch });
  const proj = projects.find((p) => p.key === task.project);

  return (
    <aside className="right-panel" aria-label="Properties">
      <Row label="Status">
        <StatusMenu task={task} variant="row" />
      </Row>
      <Row label="This week">
        <PlanToggle id={task.id} />
      </Row>
      <Row label="Priority">
        <Dropdown
          align="end"
          block
          open={priorityOpen}
          onOpenChange={onPriorityOpen}
          trigger={({ toggle }) => (
            <button type="button" className="prop-value" onClick={toggle} data-testid="priority-row">
              <PriorityIcon priority={task.priority} /> {PRIORITY_LABELS[task.priority]}
            </button>
          )}
        >
          {(close) => <MenuList close={close} items={PRIORITIES.map((p) => ({ key: p, label: PRIORITY_LABELS[p], icon: <PriorityIcon priority={p} />, selected: task.priority === p, onSelect: () => save({ priority: p }) }))} />}
        </Dropdown>
      </Row>
      <Row label="Project">
        <Dropdown
          align="end"
          block
          trigger={({ toggle }) => (
            <button type="button" className="prop-value" onClick={toggle}>
              {proj ? (
                <>
                  <ProjectDot color={proj.color} /> {proj.name}
                </>
              ) : (
                <span className="muted">No project</span>
              )}
            </button>
          )}
        >
          {(close) => (
            <MenuList
              close={close}
              items={[
                ...projects.map((p) => ({ key: p.key, label: p.name, icon: <ProjectDot color={p.color} />, selected: p.key === task.project, onSelect: () => save({ project: p.key }) })),
                { key: "none", label: "No project", selected: !task.project, onSelect: () => save({ project: null }) },
              ]}
            />
          )}
        </Dropdown>
      </Row>
      <Row label="Next action">
        <NextActionPopover task={task} />
      </Row>
      <Row label="Waiting on">
        <TextPopover value={task.waiting_on ?? ""} placeholder="Who or what?" onSave={(v) => save({ waiting_on: v || null })} display={task.waiting_on ?? <span className="muted">Nobody</span>} testId="waiting-row" />
      </Row>
      <Row label="Tags">
        <TextPopover
          value={task.tags.join(", ")}
          placeholder="Comma separated, e.g. auth, perf"
          onSave={(v) => save({ tags: v.split(/[,\s]+/).filter(Boolean) })}
          display={task.tags.length ? <span className="tags">{task.tags.map((t) => <span key={t} className="tag">#{t}</span>)}</span> : <span className="muted">Add tags</span>}
        />
      </Row>
      <Row label="Created">
        <span className="prop-static" title={task.created_at}>
          {shortDate(task.created_at)} · {actorStyle(task.created_by).label}
        </span>
      </Row>

      <div className="rp-section">
        <div className="rp-head">Agent work</div>
        {task.sessions.length === 0 && <div className="muted small">None yet. Hand off to start one.</div>}
        {task.sessions.map((s) => (
          <SessionItem key={s.id} s={s} compact />
        ))}
      </div>
    </aside>
  );
}

function NextActionPopover({ task }: { task: Task }) {
  const na = task.next_action;
  const [owner, setOwner] = useState<NextActionOwner>(na?.owner ?? "me");
  const [who, setWho] = useState(na?.who ?? "");
  const [what, setWhat] = useState(na?.what ?? "");
  const submit = async (close: () => void) => {
    try {
      if (!what.trim()) await call("clearNextAction", task.id);
      else await call("setNextAction", task.id, { owner, what: what.trim(), ...(owner === "person" && who.trim() ? { who: who.trim() } : {}) }, "me");
      close();
    } catch (e) {
      toastError(e);
    }
  };
  return (
    <Dropdown
      align="end"
      width={260}
      block
      onOpenChange={(o) => {
        if (o) {
          setOwner(na?.owner ?? "me");
          setWho(na?.who ?? "");
          setWhat(na?.what ?? "");
        }
      }}
      trigger={({ toggle }) => (
        <button type="button" className="prop-value" onClick={toggle}>
          {na ? (
            <>
              {na.owner === "agent" ? <Sparkle size={11} color="var(--agent-text)" /> : <Avatar actor={na.owner === "person" ? (na.who ?? "?") : "me"} size={16} />}
              <span className="ellipsis">{na.what}</span>
            </>
          ) : (
            <span className="muted">None</span>
          )}
        </button>
      )}
    >
      {(close) => (
        <div className="menu-field">
          <Segmented
            size="sm"
            value={owner}
            onChange={setOwner}
            options={[
              { value: "me", label: "Me" },
              { value: "agent", label: "Agent" },
              { value: "person", label: "Person" },
            ]}
          />
          {owner === "person" && <input className="input input-sm" placeholder="Who" value={who} onChange={(e) => setWho(e.target.value)} />}
          <input
            autoFocus
            className="input input-sm"
            placeholder="The very next step"
            value={what}
            onChange={(e) => setWhat(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void submit(close)}
          />
          <div className="row gap-6">
            <Button size="sm" variant="primary" onClick={() => void submit(close)}>
              Save
            </Button>
            {na && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  void call("clearNextAction", task.id).catch(toastError);
                  close();
                }}
              >
                Clear
              </Button>
            )}
          </div>
        </div>
      )}
    </Dropdown>
  );
}
