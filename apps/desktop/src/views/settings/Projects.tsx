import type { Project } from "@mellow/core/types";
import { Info, Trash } from "lucide-react";
import { useState } from "react";
import { InlineEditable } from "../../components/InlineEditable";
import { Button, IconButton } from "../../components/ui";
import { call } from "../../lib/engine";
import { useProjects } from "../../lib/queries";
import { toast, toastError } from "../../lib/toast";
import { useQueryClient } from "@tanstack/react-query";

/** Adding a project needs only a name. */
export function ProjectForm({ onDone }: { onDone?: () => void }) {
  const [name, setName] = useState("");
  const qc = useQueryClient();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      const p = await call<Project>("createProject", { key: null, name: name.trim(), repo_path: null, github: null });
      toast(`Added ${p.name}`, "success");
      setName("");
      void qc.invalidateQueries();
      onDone?.();
    } catch (err) {
      toastError(err);
    }
  };
  return (
    <form className="project-form" onSubmit={submit}>
      <input className="input" placeholder="New project name" value={name} onChange={(e) => setName(e.target.value)} aria-label="New project name" autoFocus />
      <Button variant="primary" size="sm" type="submit" disabled={!name.trim()}>
        Add
      </Button>
    </form>
  );
}

type Patch = Partial<Pick<Project, "name" | "color">>;

function ProjectRow({ p }: { p: Project }) {
  const upd = (patch: Patch) => void call("updateProject", p.key, patch).catch(toastError);
  const code = [p.repo_path, p.github].filter(Boolean).join("\n");
  return (
    <div className="proj-item">
      <div className="proj-line">
        <input type="color" className="color-input" value={p.color} onChange={(e) => upd({ color: e.target.value })} aria-label={`${p.name} colour`} />
        <InlineEditable className="proj-name" value={p.name} required onSave={(v) => upd({ name: v })} ariaLabel="name" />
        {code && (
          <span className="proj-info" data-tip={code} aria-label={`Code: ${code}`} tabIndex={0}>
            <Info size={13} />
          </span>
        )}
        <span className="muted small">{p.open_count} open</span>
        <IconButton
          label={`Delete ${p.name}`}
          onClick={async () => {
            if (!window.confirm(`Delete the project “${p.name}”? Its ${p.open_count} open tasks stay; they just lose this project.`)) return;
            try {
              await call("deleteProject", p.key);
            } catch (e) {
              toastError(e);
            }
          }}
        >
          <Trash size={14} />
        </IconButton>
      </div>
    </div>
  );
}

export function ProjectsSettings() {
  const projects = useProjects().data ?? [];
  return (
    <div className="settings-section">
      <h2>Projects</h2>
      <p className="muted small">Projects are labels for your tasks. A task can have several, and typing a new name on a task creates one.</p>
      <ProjectForm />
      <div className="proj-list">
        {projects.map((p) => (
          <ProjectRow key={p.key} p={p} />
        ))}
        {projects.length === 0 && <p className="muted small">No projects yet.</p>}
      </div>
    </div>
  );
}
