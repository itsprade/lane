// Menu-bar popover (400×600): quick add, In progress, Waiting, Open Mellow ⌘O.
import type { Task, TaskSummary } from "@mellow/core/types";
import { GitPullRequest, Inbox, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { PrLine } from "../components/Cards";
import { MellowMark, PriorityIcon, Sparkle, StatusIcon } from "../components/icons";
import { Kbd } from "../components/ui";
import { call } from "../lib/engine";
import { APP_NAME, findPrUrls, LANE_LABELS, MOD, prTitleFromUrl } from "../lib/format";
import { showMainWindow } from "../lib/native";
import { useCounts, useTasks } from "../lib/queries";
import { href } from "../lib/router";
import { toast, toastError } from "../lib/toast";

export function TrayPage() {
  const tasks = useTasks({ lane: ["in_progress", "waiting"] }).data ?? [];
  const counts = useCounts().data;
  const [text, setText] = useState("");

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "o") {
        e.preventDefault();
        void showMainWindow();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const add = async () => {
    const raw = text.trim();
    if (!raw) return;
    const prs = findPrUrls(raw);
    const title = prs.reduce((s, u) => s.replace(u, ""), raw).trim() || (prs[0] ? `Review ${prTitleFromUrl(prs[0])}` : raw);
    try {
      const t = await call<Task>("createTask", { title, lane: "backlog", links: prs.map((u) => ({ kind: "pr", url: u, title: prTitleFromUrl(u) })) });
      setText("");
      toast(`Added ${t.id}`, "success");
    } catch (e) {
      toastError(e);
    }
  };

  const section = (lane: "in_progress" | "waiting", list: TaskSummary[]) => (
    <section className="tray-section">
      <div className="tray-head">
        <StatusIcon lane={lane} /> {LANE_LABELS[lane]} <span className="nav-count">{list.length}</span>
      </div>
      {list.length === 0 && <div className="muted small tray-empty">Nothing here.</div>}
      {list.map((t) => (
        <button key={t.id} type="button" className="tray-row" onClick={() => void showMainWindow(href.task(t.id))}>
          <PriorityIcon priority={t.priority} size={12} />
          <span className="mono task-id">{t.id}</span>
          <span className="tray-title">{t.title}</span>
          {t.agent && <Sparkle size={11} color="var(--agent-text)" />}
          {t.pr ? <PrLine pr={t.pr} compact /> : t.waiting_on ? <span className="muted small">{t.waiting_on}</span> : null}
        </button>
      ))}
    </section>
  );

  return (
    <div className="tray">
      <div className="tray-top">
        <MellowMark size={18} />
        <span className="sb-name">{APP_NAME}</span>
        <span className="spacer" />
        {!!counts?.inbox && (
          <button type="button" className="tray-inbox" onClick={() => void showMainWindow("#/inbox")}>
            <Inbox size={13} strokeWidth={1.5} /> <span className="badge-gradient">{counts.inbox}</span>
          </button>
        )}
      </div>
      <div className="tray-add">
        {findPrUrls(text).length ? <GitPullRequest size={14} className="muted" /> : <Plus size={14} className="muted" />}
        <input
          autoFocus
          placeholder="Add a task, or paste a PR link"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void add()}
          aria-label="Quick add"
        />
      </div>
      <div className="tray-body">
        {section("in_progress", tasks.filter((t) => t.lane === "in_progress"))}
        {section("waiting", tasks.filter((t) => t.lane === "waiting"))}
      </div>
      <button type="button" className="tray-open" onClick={() => void showMainWindow()}>
        Open {APP_NAME} <Kbd>{MOD}O</Kbd>
      </button>
    </div>
  );
}
