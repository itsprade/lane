import type { Priority, Project } from "@mellow/core/types";
import { Trash } from "lucide-react";
import { useState } from "react";
import { InlineEditable } from "../../components/InlineEditable";
import { Button, IconButton } from "../../components/ui";
import { call } from "../../lib/engine";
import { PRIORITIES, PRIORITY_LABELS } from "../../lib/format";
import { useProjects } from "../../lib/queries";
import { toast, toastError } from "../../lib/toast";
import { useQueryClient } from "@tanstack/react-query";

export function ProjectForm({ onDone }: { onDone?: () => void }) {
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [repo, setRepo] = useState("");
  const [github, setGithub] = useState("");
  const qc = useQueryClient();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const p = await call<Project>("createProject", { key: key.trim() || null, name: name.trim() || key, repo_path: repo.trim() || null, github: github.trim() || null });
      toast(`Added ${p.name}`, "success");
      setKey("");
      setName("");
      setRepo("");
      setGithub("");
      void qc.invalidateQueries();
      onDone?.();
    } catch (err) {
      toastError(err);
    }
  };
  return (
    <form className="project-form" onSubmit={submit}>
      <input className="input" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Name" />
      <input className="input mono" placeholder="Code folder (optional)" value={repo} onChange={(e) => setRepo(e.target.value)} aria-label="Code folder" />
      <input className="input mono" placeholder="GitHub owner/repo (optional)" value={github} onChange={(e) => setGithub(e.target.value)} aria-label="GitHub" />
      <Button variant="primary" size="sm" type="submit" disabled={!name.trim() && !key.trim()}>
        Add project
      </Button>
    </form>
  );
}

export function ProjectsSettings() {
  const projects = useProjects().data ?? [];
  const upd = (p: Project, patch: Partial<Pick<Project, "name" | "repo_path" | "github" | "color" | "default_priority">>) => void call("updateProject", p.key, patch).catch(toastError);
  return (
    <div className="settings-section">
      <h2>Projects</h2>
      <p className="muted small">Projects work like tags: a task can be in several, and you can add one just by typing its name on a task. A code folder and GitHub repo are optional; they tell agents where the code is.</p>
      <div className="table projects-table">
        <div className="tr th">
          <span />
          <span>Name</span>
          <span>Code folder</span>
          <span>GitHub</span>
          <span>Default priority</span>
          <span />
        </div>
        {projects.map((p) => (
          <div key={p.key} className="tr">
            <span className="row gap-6">
              <input type="color" className="color-input" value={p.color} onChange={(e) => upd(p, { color: e.target.value })} aria-label={`${p.name} colour`} />
            </span>
            <InlineEditable value={p.name} required onSave={(v) => upd(p, { name: v })} ariaLabel="name" />
            <InlineEditable className="mono small" value={p.repo_path} placeholder="Choose a folder" onSave={(v) => upd(p, { repo_path: v || null })} ariaLabel="repo path" />
            <InlineEditable className="mono small" value={p.github} placeholder="owner/repo" onSave={(v) => upd(p, { github: v || null })} ariaLabel="github" />
            <select className="select select-sm" value={p.default_priority} onChange={(e) => upd(p, { default_priority: e.target.value as Priority })} aria-label="Default priority">
              {PRIORITIES.map((x) => (
                <option key={x} value={x}>
                  {PRIORITY_LABELS[x]}
                </option>
              ))}
            </select>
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
        ))}
      </div>
      <h3>Add a project</h3>
      <ProjectForm />
    </div>
  );
}
