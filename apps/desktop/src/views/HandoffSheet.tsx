// Hand-off sheet (Flow-11): agent, start-from subtask, prompt preview, repo path, Copy prompt / Open in {agent}.
import type { AgentName, HandoffResult } from "@mellow/core/types";
import { useQuery } from "@tanstack/react-query";
import { Copy, FolderGit2, SquareTerminal } from "lucide-react";
import { useEffect, useState } from "react";
import { Sparkle } from "../components/icons";
import { Modal } from "../components/Overlay";
import { Button, Segmented, Spinner } from "../components/ui";
import { call } from "../lib/engine";
import { APP_NAME } from "../lib/format";
import { agentLabel, MOD } from "../lib/format";
import { copyText } from "../lib/native";
import { qk, useProjects, useSettings, useTask } from "../lib/queries";
import { toast, toastError } from "../lib/toast";
import { setUi } from "../lib/ui-store";

export function HandoffSheet({ taskId, subtaskId: initialSub }: { taskId: string; subtaskId: number | null }) {
  const task = useTask(taskId).data;
  const settings = useSettings().data;
  const projects = useProjects().data ?? [];
  const [agent, setAgent] = useState<AgentName>(settings?.default_agent ?? "claude-code");
  const [subtaskId, setSubtaskId] = useState<number | null>(initialSub);
  const [launching, setLaunching] = useState(false);
  useEffect(() => {
    if (settings) setAgent(settings.default_agent);
  }, [settings?.default_agent]);

  const open = task?.subtasks.filter((s) => !s.done) ?? [];
  const prompt = useQuery({
    queryKey: qk.handoffPrompt(taskId, subtaskId),
    queryFn: () => call<string>("handoffPrompt", taskId, subtaskId),
    retry: false,
    meta: { static: true },
  });
  const text = prompt.data ?? "";
  const folder = useQuery({
    queryKey: qk.handoffFolder(taskId),
    queryFn: () => call<{ path: string; from: "project" | "home" }>("handoffFolder", taskId),
    retry: false,
  });
  const repo = folder.data?.path ?? null;
  const close = () => setUi({ handoff: null });
  const missingDoneWhen = task && !task.done_when;

  const launch = async () => {
    setLaunching(true);
    try {
      const r = await call<HandoffResult>("launchHandoff", taskId, agent, subtaskId);
      toast(
        r.in_app
          ? r.copied
            ? "Opened your last session in the Claude app. The hand-off prompt is copied: paste it (⌘V) and send."
            : "Opened in the Claude app. Confirm the folder, then press Send."
          : r.resumed
            ? `${agentLabel(agent)} is carrying on its last session`
            : `Opened ${agentLabel(agent)}`,
        "success",
        r.in_app ? { ms: 10000 } : undefined,
      );
      void r;
      close();
    } catch (e) {
      toastError(e);
    } finally {
      setLaunching(false);
    }
  };

  return (
    <Modal
      title={
        <span className="row gap-8">
          <Sparkle size={15} color="var(--agent-text)" /> Hand off to an agent
        </span>
      }
      onClose={close}
      width={600}
      footer={
        <>
          <span className="spacer" />
          <Button
            icon={<Copy size={14} />}
            disabled={!text}
            onClick={async () => {
              await copyText(text);
              toast("Prompt copied");
              close();
            }}
          >
            Copy prompt
          </Button>
          <Button variant="primary" icon={launching ? <Spinner size={12} /> : <SquareTerminal size={14} />} disabled={launching || !repo} onClick={() => void launch()} kbd={`${MOD}↵`}>
            Open in {agentLabel(agent)}
          </Button>
        </>
      }
    >
      <div
        className="sheet"
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && repo) void launch();
        }}
      >
        {task && <div className="sheet-task">{task.title}</div>}
        {missingDoneWhen && <div className="hint-warn">Add "Done when" so the agent knows when to stop.</div>}
        <div className="form-row">
          <label>Agent</label>
          <Segmented
            value={agent}
            onChange={setAgent}
            options={[
              { value: "claude-code", label: "Claude Code" },
              { value: "codex", label: "Codex" },
            ]}
          />
        </div>
        <div className="form-row">
          <label htmlFor="start-from">Start from</label>
          <select id="start-from" className="select" value={subtaskId ?? ""} onChange={(e) => setSubtaskId(e.target.value ? Number(e.target.value) : null)}>
            <option value="">First open subtask{open[0] ? ` (${open[0].title})` : ""}</option>
            {task?.subtasks.map((s) => (
              <option key={s.id} value={s.id}>
                {s.done ? "✓ " : ""}
                {s.title}
              </option>
            ))}
          </select>
        </div>
        <div className="form-row">
          <label>Folder</label>
          {repo ? (
            <span className="row gap-8">
              <span className="repo-path" title={repo}>
                <FolderGit2 size={13} /> {repo.replace(/\/+$/, "").split("/").pop()}
              </span>
              {folder.data?.from === "home" && <span className="muted small">{APP_NAME}'s workspace. Your agent can reach all your projects from here.</span>}
            </span>
          ) : (
            <Spinner size={12} />
          )}
        </div>
        <div className="form-row top">
          <label>Prompt</label>
          <div className="prompt-preview">
            {prompt.isLoading ? <Spinner /> : <pre>{text}</pre>}
            {prompt.isError && <div className="muted small">Couldn't load the prompt.</div>}
          </div>
        </div>
      </div>
    </Modal>
  );
}
