// Projects work like tags: a task can be in several, and typing a new name creates one.
import type { Project } from "@mellow/core/types";
import { Check, Plus } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { useProjects } from "../lib/queries";
import { ProjectDot } from "./icons";
import { Dropdown } from "./Menu";

/** A ref is a project key, or a name that isn't a project yet (created on save/approve). */
export function findProject(projects: Project[], ref: string): Project | undefined {
  const r = ref.toLowerCase();
  return projects.find((p) => p.key.toLowerCase() === r || p.name.toLowerCase() === r);
}

/** Small inline list: dot + name for each project. */
export function ProjectTags({ refs, max = 2, className = "" }: { refs: { key: string; color?: string | null }[] | string[]; max?: number; className?: string }) {
  const projects = useProjects().data ?? [];
  const items = (refs as (string | { key: string; color?: string | null })[]).map((r) => {
    const key = typeof r === "string" ? r : r.key;
    const p = findProject(projects, key);
    return { key, name: p?.name ?? key, color: (typeof r === "string" ? null : r.color) ?? p?.color ?? null, isNew: !p };
  });
  if (items.length === 0) return null;
  const shown = items.slice(0, max);
  return (
    <span className={`project-tags ${className}`} title={items.map((i) => i.name).join(", ")}>
      {shown.map((i) => (
        <span key={i.key} className="project-tag">
          <ProjectDot color={i.color} size={7} />
          {i.name}
          {i.isNew && <span className="muted"> (new)</span>}
        </span>
      ))}
      {items.length > max && <span className="muted">+{items.length - max}</span>}
    </span>
  );
}

/**
 * Pick any number of projects, or type a name to add a new one.
 * `value` holds keys (or new names); onChange gets the whole new list.
 */
export function ProjectsPicker({ value, onChange, trigger, align = "start", testId }: { value: string[]; onChange: (next: string[]) => void; trigger: (p: { toggle: () => void }) => ReactNode; align?: "start" | "end"; testId?: string }) {
  const projects = useProjects().data ?? [];
  const [q, setQ] = useState("");
  const selected = useMemo(() => new Set(value.map((v) => (findProject(projects, v)?.key ?? v).toLowerCase())), [value, projects]);
  const isOn = (p: Project) => selected.has(p.key.toLowerCase());
  const pending = value.filter((v) => !findProject(projects, v)); // new names not created yet
  const query = q.trim();
  const matches = projects.filter((p) => !query || p.name.toLowerCase().includes(query.toLowerCase()) || p.key.toLowerCase().includes(query.toLowerCase()));
  const canCreate = !!query && !findProject(projects, query) && !pending.some((v) => v.toLowerCase() === query.toLowerCase());

  const toggle = (ref: string, on: boolean) => {
    const norm = (v: string) => (findProject(projects, v)?.key ?? v).toLowerCase();
    const without = value.filter((v) => norm(v) !== norm(ref));
    onChange(on ? [...without, ref] : without);
  };
  const create = () => {
    if (!canCreate) return;
    onChange([...value, query]);
    setQ("");
  };

  return (
    <Dropdown trigger={({ toggle: t }) => trigger({ toggle: t })} align={align} width={240} onOpenChange={(o) => !o && setQ("")}>
      {() => (
        <div className="projects-picker" data-testid={testId}>
          <input
            className="input input-sm projects-picker-input"
            placeholder="Find or add a project…"
            value={q}
            autoFocus
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (canCreate) create();
                else if (matches[0] && !isOn(matches[0])) toggle(matches[0].key, true);
                setQ("");
              }
            }}
            aria-label="Find or add a project"
          />
          <div className="projects-picker-list">
            {pending.map((name) => (
              <button key={name} type="button" className="menu-item" onClick={() => toggle(name, false)}>
                <span className="pp-check on">
                  <Check size={12} />
                </span>
                {name} <span className="muted small">new</span>
              </button>
            ))}
            {matches.map((p) => (
              <button key={p.key} type="button" className="menu-item" onClick={() => toggle(p.key, !isOn(p))}>
                <span className={`pp-check ${isOn(p) ? "on" : ""}`}>{isOn(p) && <Check size={12} />}</span>
                <ProjectDot color={p.color} />
                {p.name}
              </button>
            ))}
            {canCreate && (
              <button type="button" className="menu-item" onClick={create}>
                <span className="pp-check">
                  <Plus size={12} />
                </span>
                Add “{query}”
              </button>
            )}
            {!canCreate && matches.length === 0 && pending.length === 0 && <div className="muted small projects-picker-empty">Type a name to add a project</div>}
          </div>
        </div>
      )}
    </Dropdown>
  );
}
