import { undoLast } from "./lib/undo";
import { useEffect, useRef } from "react";
import { Toaster } from "./components/Overlay";
import { startUpdates } from "./lib/actions";
import { isTypingTarget } from "./lib/format";
import { onEngineExited, onMenuAction, onNavigateRequest, setTrayBadge } from "./lib/native";
import { useCounts, useProjects, useSettings } from "./lib/queries";
import { navigate, type Route, useRoute } from "./lib/router";
import { toast } from "./lib/toast";
import { openNewTask, setUi, useUi } from "./lib/ui-store";
import { Sidebar } from "./shell/Sidebar";
import { HandoffSheet } from "./views/HandoffSheet";
import { InboxPage } from "./views/Inbox";
import { NewTaskModal } from "./views/NewTaskModal";
import { OnboardingPage } from "./views/Onboarding";
import { SearchModal } from "./views/SearchModal";
import { SettingsPage } from "./views/settings/Settings";
import { SyncPage } from "./views/Sync";
import { SessionsPage } from "./views/Sessions";
import { ThisWeekPage } from "./views/ThisWeek";
import { TaskDetailPage } from "./views/task/TaskDetail";
import { TasksPage } from "./views/Tasks";
import { TrayPage } from "./views/Tray";

export function App() {
  const route = useRoute();
  if (route.name === "tray")
    return (
      <>
        <TrayPage />
        <Toaster />
      </>
    );
  return <MainApp route={route} />;
}

function MainApp({ route }: { route: Route }) {
  const newTask = useUi((s) => s.newTask);
  const handoff = useUi((s) => s.handoff);
  const search = useUi((s) => s.search);
  const settings = useSettings();
  const projects = useProjects();
  const counts = useCounts().data;
  const redirected = useRef(false);

  // First launch with nothing set up → onboarding.
  useEffect(() => {
    if (redirected.current || !settings.data || !projects.data) return;
    redirected.current = true;
    if (!settings.data.onboarded && projects.data.length === 0 && (route.name === "inbox" || !window.location.hash)) navigate("/onboarding");
  }, [settings.data, projects.data, route.name]);

  // Sheets belong to the page they were opened on.
  useEffect(() => {
    setUi({ handoff: null, newTask: null, search: false });
  }, [route.name, route.name === "task" ? route.id : ""]);

  // Tray badge: items that need me (Needs input / Review).
  useEffect(() => {
    if (counts) void setTrayBadge(counts.inbox_attention);
  }, [counts?.inbox_attention]);

  // Global shortcuts: ⌘N new task, ⌘R get updates, ⌘K search.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      // ⌘Z undoes the last Mellow action; inside a text field it stays the field's own undo.
      if (k === "z" && !e.shiftKey && !isTypingTarget(e.target) && !document.querySelector(".scrim")) {
        e.preventDefault();
        void undoLast();
        return;
      }
      if (k === "n") {
        e.preventDefault();
        openNewTask({});
      } else if (k === "r") {
        e.preventDefault();
        void startUpdates();
      } else if (k === "k") {
        e.preventDefault();
        setUi({ search: true });
      }
    };
    const slash = (e: KeyboardEvent) => {
      if (e.key === "/" && !isTypingTarget(e.target) && !document.querySelector(".scrim")) {
        e.preventDefault();
        setUi({ search: true });
      }
    };
    window.addEventListener("keydown", h);
    window.addEventListener("keydown", slash);
    return () => {
      window.removeEventListener("keydown", h);
      window.removeEventListener("keydown", slash);
    };
  }, []);

  // Native menu, tray → main navigation, engine restarts.
  useEffect(() => {
    const offs: Promise<() => void>[] = [
      onMenuAction((a) => {
        if (a === "new-task") openNewTask({});
        if (a === "get-updates") void startUpdates();
      }),
      onNavigateRequest((h) => navigate(h)),
      onEngineExited(() => toast("Mellow hit a snag. Restarting…", "error")),
    ];
    return () => offs.forEach((p) => void p.then((off) => off()));
  }, []);

  return (
    <div className="app">
      <Sidebar route={route} />
      <main className="main">
        <Page route={route} />
      </main>
      {newTask && <NewTaskModal defaults={newTask} />}
      {handoff && <HandoffSheet taskId={handoff.taskId} subtaskId={handoff.subtaskId} />}
      {search && <SearchModal />}
      <Toaster />
    </div>
  );
}

function Page({ route }: { route: Route }) {
  switch (route.name) {
    case "inbox":
      return <InboxPage />;
    case "all":
      return <TasksPage key="all" scope={{ kind: "all" }} view="list" />;
    case "board":
      return <TasksPage key="board" scope={{ kind: "all" }} view="board" />;
    case "lane":
      return <TasksPage key={`lane-${route.lane}`} scope={{ kind: "lane", lane: route.lane }} view="list" />;
    case "project":
      return <TasksPage key={`p-${route.key}-${route.view}`} scope={{ kind: "project", key: route.key }} view={route.view} />;
    case "task":
      return <TaskDetailPage key={route.id} id={route.id} subtask={route.subtask} />;
    case "settings":
      return <SettingsPage section={route.section} />;
    case "onboarding":
      return <OnboardingPage />;
    case "sync":
      return <SyncPage />;
    case "sessions":
      return <SessionsPage />;
    case "this_week":
      return <ThisWeekPage />;
    default:
      return null;
  }
}
