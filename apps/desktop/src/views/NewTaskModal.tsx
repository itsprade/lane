// New task modal (Flow-15, ⌘N).
import type { Lane, Priority, SubtaskOwner, Task } from "@mellow/core/types";
import { ChevronDown, GitPullRequest, Plus, Tag, X } from "lucide-react";
import { useRef, useState } from "react";
import { PriorityIcon, ProjectDot, StatusIcon } from "../components/icons";
import { Dropdown, MenuList } from "../components/Menu";
import { Modal } from "../components/Overlay";
import { Avatar, Button, Checkbox, KeyHint, Spinner } from "../components/ui";
import { call } from "../lib/engine";
import { findPrUrls, LANE_LABELS, LANES, MOD, PRIORITIES, PRIORITY_LABELS, prTitleFromUrl } from "../lib/format";
import { useProjects, useSettings } from "../lib/queries";
import { href, navigate } from "../lib/router";
import { toast, toastError } from "../lib/toast";
import { setUi } from "../lib/ui-store";
import { useQueryClient } from "@tanstack/react-query";

export function NewTaskModal({ defaults }: { defaults: { lane?: Lane; project?: string | null } }) {
  const projects = useProjects().data ?? [];
  const settings = useSettings().data;
  const qc = useQueryClient();
  const [title, setTitle] = useState("");
  const [goal, setGoal] = useState("");
  const [doneWhen, setDoneWhen] = useState("");
  const [prs, setPrs] = useState<string[]>([]);
  const [subtasks, setSubtasks] = useState<{ title: string; owner: SubtaskOwner }[]>([]);
  const [subDraft, setSubDraft] = useState("");
  const [lane, setLane] = useState<Lane>(defaults.lane && defaults.lane !== "done" ? defaults.lane : "backlog");
  const [priority, setPriority] = useState<Priority | null>(null);
  const [project, setProject] = useState<string | null>(defaults.project ?? null);
  const [tags, setTags] = useState("");
  const [owner, setOwner] = useState<"me" | "agent">("me");
  const [askAgent, setAskAgent] = useState(false);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const agentName = settings?.default_agent === "codex" ? "Codex" : "Claude Code";
  const close = () => setUi({ newTask: null });

  /** Pasted text: PR URLs become PR links; a pasted bare URL never becomes the title. */
  const onPaste = (e: React.ClipboardEvent, setter: (fn: (v: string) => string) => void) => {
    const text = e.clipboardData.getData("text");
    const urls = findPrUrls(text);
    if (!urls.length) return;
    setPrs((p) => [...new Set([...p, ...urls])]);
    const rest = urls.reduce((s, u) => s.replace(u, ""), text).trim();
    e.preventDefault();
    if (rest) setter((v) => (v ? `${v} ${rest}` : rest));
    toast(`Attached ${urls.length === 1 ? prTitleFromUrl(urls[0]!) : `${urls.length} PRs`}`);
  };

  const submit = async () => {
    const t = title.trim();
    if (!t) {
      titleRef.current?.focus();
      return;
    }
    setBusy(true);
    const next_action = askAgent
      ? { owner: "agent" as const, what: "Fill in links and context next sync", bucket: "fyi" as const }
      : owner === "agent"
        ? { owner: "agent" as const, what: "Ready for an agent" }
        : undefined;
    try {
      const task = await call<Task>("createTask", {
        title: t,
        project,
        lane,
        ...(priority ? { priority } : {}),
        goal: goal.trim() || null,
        done_when: doneWhen.trim() || null,
        tags: tags.split(/[,\s]+/).filter(Boolean),
        links: prs.map((u) => ({ kind: "pr", url: u, title: prTitleFromUrl(u) })),
        subtasks,
        ...(next_action ? { next_action } : {}),
      });
      void qc.invalidateQueries({ predicate: (q) => !q.meta?.static });
      toast(`Created ${task.id}`, "success", { action: { label: "Open", run: () => navigate(href.task(task.id)) } });
      if (more) {
        setTitle("");
        setGoal("");
        setDoneWhen("");
        setPrs([]);
        setSubtasks([]);
        titleRef.current?.focus();
      } else {
        close();
        navigate(href.task(task.id));
      }
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };

  const proj = projects.find((p) => p.key === project);
  const effPriority: Priority = priority ?? proj?.default_priority ?? "none";

  return (
    <Modal
      width={640}
      onClose={close}
      title={<span>New task</span>}
      labelledBy="new-task-title"
      footer={
        <>
          <label className="check-label">
            <Checkbox checked={more} onChange={setMore} label="Create more" />
            Create more
          </label>
          <span className="spacer" />
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" kbd={`${MOD}↵`} disabled={busy || !title.trim()} icon={busy ? <Spinner size={12} /> : undefined} onClick={() => void submit()} data-testid="create-task">
            Create task
          </Button>
        </>
      }
    >
      <div
        className="newtask"
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void submit();
          }
        }}
      >
        {/* What: title, goal, done when */}
        <div className="nt-text">
          <input
            ref={titleRef}
            autoFocus
            className="newtask-title"
            placeholder="Task title — start with a verb"
            value={title}
            aria-label="Title"
            data-testid="new-task-title"
            onChange={(e) => setTitle(e.target.value)}
            onPaste={(e) => onPaste(e, setTitle)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
                e.preventDefault();
                void submit();
              }
            }}
          />
          <textarea className="newtask-field" rows={2} placeholder="Goal: what should be true when this is done, and why" value={goal} onChange={(e) => setGoal(e.target.value)} onPaste={(e) => onPaste(e, setGoal)} aria-label="Goal" />
          <textarea className="newtask-field" rows={1} placeholder="Done when…" value={doneWhen} onChange={(e) => setDoneWhen(e.target.value)} onPaste={(e) => onPaste(e, setDoneWhen)} aria-label="Done when" />
          {prs.length > 0 && (
            <div className="links">
              {prs.map((u) => (
                <span key={u} className="link-chip detected" title={u}>
                  <span className="link-chip-main">
                    <GitPullRequest size={13} strokeWidth={1.5} />
                    <span className="link-chip-title">{prTitleFromUrl(u)}</span>
                  </span>
                  <button type="button" className="link-chip-x" aria-label="Remove PR" onClick={() => setPrs((p) => p.filter((x) => x !== u))}>
                    <X size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Steps */}
        <div className="nt-subtasks">
          {subtasks.map((s, i) => (
            <div key={i} className="subtask">
              <span className="checkbox ghost" />
              <span className="subtask-title">{s.title}</span>
              <button type="button" className="owner-btn" title={s.owner === "agent" ? "Agent" : "Me"} onClick={() => setSubtasks((l) => l.map((x, j) => (j === i ? { ...x, owner: x.owner === "me" ? "agent" : "me" } : x)))}>
                {s.owner === "agent" ? <span className="agent-gradient-text small">Agent</span> : <Avatar actor="me" size={18} />}
              </button>
              <button type="button" className="icon-btn" aria-label="Remove subtask" onClick={() => setSubtasks((l) => l.filter((_, j) => j !== i))}>
                <X size={12} />
              </button>
            </div>
          ))}
          <div className="nt-add-subtask">
            <Plus size={14} />
            <input
              className="plain-input subtask-input"
              placeholder="Add subtask"
              value={subDraft}
              aria-label="Add subtask"
              onChange={(e) => setSubDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && subDraft.trim()) {
                  e.preventDefault();
                  setSubtasks((l) => [...l, { title: subDraft.trim(), owner: "me" }]);
                  setSubDraft("");
                }
              }}
            />
            {subDraft.trim() && (
              <span className="key-hints nowrap">
                <KeyHint keys="↵">add</KeyHint>
              </span>
            )}
          </div>
        </div>

        {/* Properties */}
        <div className="nt-props">
          <Dropdown trigger={({ toggle }) => <button type="button" className="chip-select" onClick={toggle}><StatusIcon lane={lane} /> {LANE_LABELS[lane]} <ChevronDown size={12} className="chip-caret" /></button>}>
            {(c) => <MenuList close={c} items={LANES.filter((l) => l !== "done").map((l) => ({ key: l, label: LANE_LABELS[l], icon: <StatusIcon lane={l} />, selected: l === lane, onSelect: () => setLane(l) }))} />}
          </Dropdown>
          <Dropdown trigger={({ toggle }) => <button type="button" className="chip-select" onClick={toggle}><PriorityIcon priority={effPriority} /> {PRIORITY_LABELS[effPriority]} <ChevronDown size={12} className="chip-caret" /></button>}>
            {(c) => <MenuList close={c} items={PRIORITIES.map((p) => ({ key: p, label: PRIORITY_LABELS[p], icon: <PriorityIcon priority={p} />, selected: p === effPriority, onSelect: () => setPriority(p) }))} />}
          </Dropdown>
          <Dropdown trigger={({ toggle }) => <button type="button" className="chip-select" onClick={toggle} data-testid="project-chip">{proj ? <><ProjectDot color={proj.color} /> {proj.name}</> : <span className="muted">No project</span>} <ChevronDown size={12} className="chip-caret" /></button>}>
            {(c) => <MenuList close={c} items={[...projects.map((p) => ({ key: p.key, label: p.name, icon: <ProjectDot color={p.color} />, selected: p.key === project, onSelect: () => setProject(p.key) })), { key: "none", label: "No project", selected: !project, onSelect: () => setProject(null) }]} />}
          </Dropdown>
          <Dropdown trigger={({ toggle }) => <button type="button" className="chip-select" onClick={toggle}>{owner === "agent" ? <span className="agent-gradient-text">Agent</span> : <><Avatar actor="me" size={16} /> Me</>} <ChevronDown size={12} className="chip-caret" /></button>}>
            {(c) => <MenuList close={c} items={[{ key: "me", label: "Me", icon: <Avatar actor="me" size={16} />, selected: owner === "me", onSelect: () => setOwner("me") }, { key: "agent", label: "Agent", selected: owner === "agent", onSelect: () => setOwner("agent") }]} />}
          </Dropdown>
          <label className="chip-select chip-input">
            <Tag size={12} />
            <input placeholder="Tags" value={tags} onChange={(e) => setTags(e.target.value)} aria-label="Tags" />
          </label>
        </div>

        <label className="check-label nt-agent">
          <Checkbox checked={askAgent} onChange={setAskAgent} label={`Ask ${agentName} to add links and details`} />
          <span className="agent-gradient-text">Ask {agentName} to add links and details</span>
        </label>
      </div>
    </Modal>
  );
}
