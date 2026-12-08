import { Plus, RefreshCw, Search, Settings } from "lucide-react";
import { MellowMark, NavIcon, StatusIcon } from "../components/icons";
import { APP_NAME, LANE_LABELS, LANES, MOD, relativeTime } from "../lib/format";
import { useNow } from "../lib/hooks";
import { useHealth } from "../lib/health";
import { useCounts, useProjects, useSettings, useSyncState } from "../lib/queries";
import { href, type Route } from "../lib/router";
import { setUi } from "../lib/ui-store";
import { startUpdates } from "../lib/actions";
import { useSetupProgress } from "../lib/setup";

function NavItem({ to, active, icon, label, count, badge, testId }: { to: string; active: boolean; icon: React.ReactNode; label: string; count?: number | undefined; badge?: boolean; testId?: string }) {
  return (
    <a href={to} className={`nav-item ${active ? "active" : ""}`} data-testid={testId} aria-current={active ? "page" : undefined}>
      <span className="nav-icon">{icon}</span>
      <span className="nav-label">{label}</span>
      {count !== undefined && count > 0 && (badge ? <span key={count} className="badge-gradient">{count}</span> : <span className="nav-count">{count}</span>)}
    </a>
  );
}

export function Sidebar({ route }: { route: Route }) {
  const counts = useCounts().data;
  const projects = useProjects().data ?? [];
  const settings = useSettings().data;
  const sync = useSyncState().data;
  const setup = useSetupProgress();
  const health = useHealth();

  const now = useNow(30_000);
  const syncLabel = sync?.running ? "Updating…" : relativeTime(settings?.last_sync_at, now);
  const syncedAt = settings?.last_sync_at ? ` · last updated ${new Date(settings.last_sync_at).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })}` : "";

  return (
    <nav className="sidebar" aria-label="Main">
      <div className="titlebar" data-tauri-drag-region />
      <div className="sb-brand">
        <MellowMark />
        <span className="sb-name">{APP_NAME}</span>
        <button type="button" className="icon-btn sb-search" aria-label="Search" title={`Search (${MOD}K)`} onClick={() => setUi({ search: true })}>
          <Search size={15} strokeWidth={1.5} />
        </button>
      </div>

      <button type="button" className={`sb-sync ${sync?.running ? "running" : ""}`} onClick={() => startUpdates()} data-testid="get-updates" title={`Get updates (${MOD}R)${syncedAt}`}>
        <RefreshCw size={14} strokeWidth={1.5} className={sync?.running ? "spin" : ""} />
        <span className="sb-sync-label">Get updates</span>
        <span className="sb-sync-meta">{syncLabel}</span>
      </button>

      <div className="sb-group">
        <NavItem to="#/inbox" testId="nav-inbox" active={route.name === "inbox"} icon={<NavIcon kind="inbox" />} label="Inbox" count={counts?.inbox} badge />
        <NavItem to={href.all()} active={route.name === "all" || route.name === "board"} icon={<NavIcon kind="all" />} label="All tasks" count={counts?.all} />
        {LANES.map((l) => [
          l === "in_progress" && (
            <NavItem key="this-week" to="#/this-week" testId="nav-this-week" active={route.name === "this_week"} icon={<NavIcon kind="this_week" />} label="This week" count={counts?.this_week} />
          ),
          <NavItem key={l} to={href.lane(l)} testId={`nav-${l}`} active={route.name === "lane" && route.lane === l} icon={<StatusIcon lane={l} />} label={LANE_LABELS[l]} count={counts?.lanes[l]} />,
        ])}
        <NavItem to="#/sessions" active={route.name === "sessions"} icon={<NavIcon kind="sessions" />} label="Agent sessions" />
      </div>

      <div className="sb-section">
        <span>Projects</span>
        <a className="icon-btn sb-add" href="#/settings/projects" aria-label="Add project" title="Add project">
          <Plus size={13} strokeWidth={1.5} />
        </a>
      </div>
      <div className="sb-group sb-projects">
        {projects.map((p) => (
          <NavItem key={p.key} to={href.project(p.key)} active={route.name === "project" && route.key === p.key} icon={<span className="proj-square" style={{ background: p.color }} />} label={p.name} count={p.open_count} />
        ))}
        {projects.length === 0 && (
          <a href="#/onboarding" className="nav-item muted">
            <span className="nav-icon">
              <Plus size={14} strokeWidth={1.5} />
            </span>
            <span className="nav-label">Add a project</span>
          </a>
        )}
      </div>

      <div className="sb-spacer" />
      {!setup.loading && !setup.complete && (
        <a href="#/onboarding" className={`sb-setup ${route.name === "onboarding" ? "active" : ""}`} data-testid="setup-card">
          <span className="sb-setup-title">Finish setup</span>
          <span className="sb-setup-bar">
            <span style={{ width: `${(setup.done / setup.total) * 100}%` }} />
          </span>
          <span className="muted small">{setup.steps.find((s) => !s.done)?.label}</span>
        </a>
      )}
      <div className="sb-foot">
        <NavItem to="#/settings" active={route.name === "settings"} icon={<Settings size={15} strokeWidth={1.5} />} label="Settings" />
        <a href="#/settings/mcp" className={`sb-status tone-${health.tone}`} data-testid="mcp-card" aria-label={health.message}>
          <span className="status-dot" />
          <span className="sb-status-tip" role="tooltip">
            {health.message}
          </span>
        </a>
      </div>
    </nav>
  );
}
