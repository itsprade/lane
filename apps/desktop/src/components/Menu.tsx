import { Check } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type MenuItem = {
  key: string;
  label: ReactNode;
  icon?: ReactNode;
  hint?: ReactNode;
  selected?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
};

type DropdownProps = {
  /** Render the trigger; call `toggle` on click. */
  trigger: (p: { toggle: () => void; open: boolean }) => ReactNode;
  /** Menu body. Receives close(). */
  children: (close: () => void) => ReactNode;
  open?: boolean;
  onOpenChange?: (o: boolean) => void;
  align?: "start" | "end";
  width?: number;
  block?: boolean;
};

/** Trigger + floating panel in a portal. Closes on outside click and Esc. */
export function Dropdown({ trigger, children, open: openProp, onOpenChange, align = "start", width = 220, block }: DropdownProps) {
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = useCallback(
    (o: boolean) => {
      setOpenState(o);
      onOpenChange?.(o);
    },
    [onOpenChange],
  );
  const anchor = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; maxH: number } | null>(null);

  useLayoutEffect(() => {
    if (!open || !anchor.current) return;
    const place = () => {
      const r = anchor.current!.getBoundingClientRect();
      const ph = panel.current?.offsetHeight ?? 240;
      const below = window.innerHeight - r.bottom - 8;
      const up = below < Math.min(ph, 260) && r.top > below;
      const left = Math.max(8, Math.min(window.innerWidth - width - 8, align === "end" ? r.right - width : r.left));
      const top = up ? Math.max(8, r.top - 4 - ph) : r.bottom + 4;
      setPos({ top, left, maxH: up ? r.top - 12 : below - 4 });
    };
    place();
    const raf = requestAnimationFrame(place);
    return () => cancelAnimationFrame(raf);
  }, [open, align, width]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (panel.current?.contains(t) || anchor.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open, setOpen]);

  const close = useCallback(() => setOpen(false), [setOpen]);
  return (
    <span ref={anchor} className={`dropdown-anchor ${block ? "block" : ""}`}>
      {trigger({ toggle: () => setOpen(!open), open })}
      {open &&
        createPortal(
          <div ref={panel} className="menu" style={{ position: "fixed", top: pos?.top ?? -9999, left: pos?.left ?? -9999, width, maxHeight: pos?.maxH }} role="menu">
            {children(close)}
          </div>,
          document.body,
        )}
    </span>
  );
}

/** Keyboard-navigable list of items (↑/↓, Enter). */
export function MenuList({ items, close, autoFocus = true }: { items: MenuItem[]; close: () => void; autoFocus?: boolean }) {
  // Only the list with keyboard focus starts with a highlighted row; leaving a list with the mouse clears it,
  // so a menu made of several lists never shows more than one highlight.
  const [active, setActive] = useState(() => (autoFocus ? Math.max(0, items.findIndex((i) => i.selected)) : -1));
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="menu-list"
      onMouseLeave={() => setActive(-1)}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown" || e.key === "j") {
          e.preventDefault();
          setActive((a) => Math.min(items.length - 1, a + 1));
        } else if (e.key === "ArrowUp" || e.key === "k") {
          e.preventDefault();
          setActive((a) => Math.max(0, a - 1));
        } else if (e.key === "Enter") {
          e.preventDefault();
          const it = items[active];
          if (it && !it.disabled) {
            it.onSelect();
            close();
          }
        }
      }}
    >
      {items.map((it, i) => (
        <button
          key={it.key}
          type="button"
          role="menuitem"
          disabled={it.disabled}
          className={`menu-item ${i === active ? "active" : ""} ${it.danger ? "danger" : ""}`}
          onMouseEnter={() => setActive(i)}
          onClick={() => {
            it.onSelect();
            close();
          }}
        >
          {it.icon && <span className="menu-icon">{it.icon}</span>}
          <span className="menu-label">{it.label}</span>
          {it.selected && <Check size={13} className="menu-check" />}
          {it.hint !== undefined && <span className="menu-hint">{it.hint}</span>}
        </button>
      ))}
    </div>
  );
}

export function MenuSection({ title }: { title: string }) {
  return <div className="menu-section">{title}</div>;
}
