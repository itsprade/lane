import { CalendarDays, Columns3, List, ListFilter, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { PriorityIcon, ProjectDot } from "../components/icons";
import { Dropdown, MenuList, MenuSection } from "../components/Menu";
import { Button, Segmented } from "../components/ui";
import { MOD, PRIORITIES, PRIORITY_LABELS } from "../lib/format";
import { useProjects } from "../lib/queries";
import { openNewTask, setUi, useUi } from "../lib/ui-store";

export type ViewKind = "board" | "list" | "week";

export function Header({ title, icon, view, onView, extra, showFilter = true, newTaskDefaults }: { title: ReactNode; icon?: ReactNode; view?: ViewKind; onView?: (v: ViewKind) => void; extra?: ReactNode; showFilter?: boolean; newTaskDefaults?: Parameters<typeof openNewTask>[0] }) {
  return (
    <header className="header" data-tauri-drag-region>
      <div className="header-title">
        {icon}
        <h1>{title}</h1>
      </div>
      {view && onView && (
        <Segmented
          size="sm"
          value={view}
          onChange={onView}
          options={[
            { value: "board", label: <><Columns3 size={13} strokeWidth={1.5} /> Board</> },
            { value: "list", label: <><List size={13} strokeWidth={1.5} /> List</> },
            { value: "week", label: <><CalendarDays size={13} strokeWidth={1.5} /> Week</> },
          ]}
        />
      )}
      <div className="spacer" data-tauri-drag-region />
      {extra}
      {showFilter && <FilterMenu />}
      <Button variant="primary" size="sm" icon={<Plus size={14} strokeWidth={2} />} kbd={`${MOD}N`} onClick={() => openNewTask(newTaskDefaults ?? {})} data-testid="new-task-btn">
        New task
      </Button>
    </header>
  );
}

function FilterMenu() {
  const filter = useUi((s) => s.filter);
  const projects = useProjects().data ?? [];
  const active = (filter.project ? 1 : 0) + (filter.priority ? 1 : 0);
  return (
    <Dropdown
      align="end"
      width={240}
      trigger={({ toggle }) => (
        <Button size="sm" variant="ghost" icon={<ListFilter size={14} strokeWidth={1.5} />} onClick={toggle} className={active ? "btn-active" : ""}>
          {active ? `Filter · ${active}` : "Filter"}
        </Button>
      )}
    >
      {(close) => (
        <>
          <MenuSection title="Priority" />
          <MenuList
            close={close}
            items={[
              ...PRIORITIES.map((p) => ({
                key: p,
                label: PRIORITY_LABELS[p],
                icon: <PriorityIcon priority={p} />,
                selected: filter.priority === p,
                onSelect: () => setUi((s) => ({ filter: { ...s.filter, priority: s.filter.priority === p ? null : p } })),
              })),
            ]}
          />
          {projects.length > 0 && <MenuSection title="Project" />}
          <MenuList
            autoFocus={false}
            close={close}
            items={[
              ...projects.map((p) => ({
                key: p.key,
                label: p.name,
                icon: <ProjectDot color={p.color} />,
                selected: filter.project === p.key,
                onSelect: () => setUi((s) => ({ filter: { ...s.filter, project: s.filter.project === p.key ? null : p.key } })),
              })),
              ...(active ? [{ key: "clear", label: "Clear filters", onSelect: () => setUi({ filter: { project: null, priority: null } }) }] : []),
            ]}
          />
        </>
      )}
    </Dropdown>
  );
}
