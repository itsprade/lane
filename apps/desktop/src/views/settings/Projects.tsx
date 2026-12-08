import type { Project } from "@mellow/core/types";
import { ChevronRight, Trash } from "lucide-react";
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

type Patch = Partial<Pick<Project, "name" | "repo_path" | "github" | "color">>;

function ProjectRow({ p }: { p: Project }) {
  const [open, setOpen] = useState(false);
  const upd = (patch: Patch) => void call("updateProject", p.key, patch).catch(toastError);
  const hasCode = !!(p.repo_path || p.github);
  return (
    <div className="proj-item">
      <div className="proj-line">
        <input type="color" className="color-input" value={p.color} onChange={(e) => upd({ color: e.target.value })} aria-label={`${p.name} colour`} />
        <InlineEditable className="proj-name" value={p.name} required onSave={(v) => upd({ name: v })} ariaLabel="name" />
        <span className="muted small">{p.open_count} open</span>
        <button type="button" className={`proj-code-toggle ${open ? "open" : ""}`} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          <ChevronRight size={12} />
          {hasCode ? "Code linked" : "Link code"}
        </button>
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
      {open && (
        <div className="proj-code">
          <p className="muted small">Optional. Lets an agent find the code when you hand it a task in this project.</p>
          <label className="proj-field">
            <span>Folder</span>
            <InlineEditable className="mono small" value={p.repo_path} placeholder="/path/to/folder" onSave={(v) => upd({ repo_path: v || null })} ariaLabel="code folder" />
          </label>
          <label className="proj-field">
            <span>GitHub</span>
            <InlineEditable className="mono small" value={p.github} placeholder="owner/repo" onSave={(v) => upd({ github: v || null })} ariaLabel="github" />
          </label>
        </div>
      )}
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
