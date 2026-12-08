// Status dropdown (Flow-09): 5 lanes with number shortcuts 1–5, "Waiting on" field.
import type { Lane, Task } from "@mellow/core/types";
import { ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import { StatusIcon } from "../../components/icons";
import { Dropdown, MenuList } from "../../components/Menu";
import { Kbd, KeyHint } from "../../components/ui";
import { LANE_LABELS, LANES } from "../../lib/format";
import { useMoveTask } from "../../lib/queries";

export function StatusMenu({ task, open, onOpenChange, variant = "button" }: { task: Task; open?: boolean; onOpenChange?: (o: boolean) => void; variant?: "button" | "row" }) {
  const move = useMoveTask();
  const [waiting, setWaiting] = useState(task.waiting_on ?? "");
  const [isOpen, setIsOpen] = useState(false);
  const shown = open ?? isOpen;
  const setShown = (o: boolean) => {
    setIsOpen(o);
    onOpenChange?.(o);
  };
  useEffect(() => setWaiting(task.waiting_on ?? ""), [task.waiting_on]);

  const pick = (l: Lane) => {
    const w = l === "waiting" ? waiting.trim() || null : undefined;
    move.mutate({ id: task.id, lane: l, ...(w !== undefined ? { waiting_on: w } : {}) });
  };

  // 1–5 while the menu is open.
  useEffect(() => {
    if (!shown) return;
    const h = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === "INPUT") return;
      const n = Number(e.key);
      if (n >= 1 && n <= 5) {
        e.preventDefault();
        pick(LANES[n - 1]!);
        setShown(false);
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });

  return (
    <Dropdown
      open={shown}
      onOpenChange={setShown}
      width={250}
      align={variant === "row" ? "end" : "start"}
      block={variant === "row"}
      trigger={({ toggle }) =>
        variant === "row" ? (
          <button type="button" className="prop-value" onClick={toggle} data-testid="status-row">
            <StatusIcon lane={task.lane} /> {LANE_LABELS[task.lane]}
          </button>
        ) : (
          <button type="button" className="btn btn-secondary btn-sm" onClick={toggle} data-testid="status-btn">
            <StatusIcon lane={task.lane} />
            <span>{LANE_LABELS[task.lane]}</span>
            <ChevronDown size={13} />
          </button>
        )
      }
    >
      {(close) => (
        <>
          <MenuList
            close={close}
            items={LANES.map((l, i) => ({
              key: l,
              label: LANE_LABELS[l],
              icon: <StatusIcon lane={l} />,
              selected: task.lane === l,
              hint: <Kbd>{i + 1}</Kbd>,
              onSelect: () => pick(l),
            }))}
          />
          <div className="menu-field">
            <label htmlFor="waiting-on">Waiting on</label>
            <input
              id="waiting-on"
              className="input input-sm"
              placeholder="Who or what?"
              value={waiting}
              onChange={(e) => setWaiting(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  move.mutate({ id: task.id, lane: "waiting", waiting_on: waiting.trim() || null });
                  close();
                }
              }}
            />
            <div className="menu-field-hint key-hints">
              <KeyHint keys="↵">moves to Waiting</KeyHint>
            </div>
          </div>
        </>
      )}
    </Dropdown>
  );
}
