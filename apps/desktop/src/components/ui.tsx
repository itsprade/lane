// Small reusable primitives: Button, IconButton, Chip, FromToChip, Checkbox, Segmented, Avatar, Kbd, ProgressBar, CodeBlock, Toggle.
import { ArrowBigUp, ArrowRightToLine, Check, Command, Copy, CornerDownLeft } from "lucide-react";
import { forwardRef, type ButtonHTMLAttributes, type CSSProperties, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { actorStyle, fieldLabel, fmtValue } from "../lib/format";
import { copyText } from "../lib/native";
import { toast } from "../lib/toast";
import { useUserName } from "../lib/profile";

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "agent" | "danger";
  size?: "sm" | "md";
  icon?: ReactNode;
  kbd?: string;
};

export const Button = forwardRef<HTMLButtonElement, BtnProps>(function Button({ variant = "secondary", size = "md", icon, kbd, className, children, ...rest }, ref) {
  return (
    <button ref={ref} type="button" className={`btn btn-${variant} btn-${size} ${className ?? ""}`} {...rest}>
      {icon}
      {children !== undefined && <span>{children}</span>}
      {kbd && <Keys combo={kbd} className="btn-kbd" />}
    </button>
  );
});

export const IconButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { label: string }>(function IconButton({ label, className, children, ...rest }, ref) {
  return (
    <button ref={ref} type="button" aria-label={label} title={label} className={`icon-btn ${className ?? ""}`} {...rest}>
      {children}
    </button>
  );
});

export function Chip({ children, tone, mono, style, onClick, title }: { children: ReactNode; tone?: "agent" | "progress" | "waiting" | "week" | "new" | "muted"; mono?: boolean; style?: CSSProperties; onClick?: () => void; title?: string }) {
  const cls = `chip ${tone ? `chip-${tone}` : ""} ${mono ? "mono" : ""}`;
  if (onClick)
    return (
      <button type="button" className={`${cls} chip-btn`} style={style} onClick={onClick} title={title}>
        {children}
      </button>
    );
  return (
    <span className={cls} style={style} title={title}>
      {children}
    </span>
  );
}

const TONE_FOR: Record<string, "progress" | "waiting" | "week" | "new" | "muted"> = {
  in_progress: "progress",
  waiting: "waiting",
  done_week: "week",
  done: "new",
  backlog: "muted",
};

/** "from → to" for a proposed change. */
export function FromToChip({ field, from, to, hideLabel }: { field: string; from: unknown; to: unknown; hideLabel?: boolean }) {
  // Status changes keep their lane colour; everything else is neutral.
  const toTone = field === "lane" && typeof to === "string" ? TONE_FOR[to] : undefined;
  return (
    <span className="fromto">
      {!hideLabel && <span className="fromto-field">{fieldLabel(field)}</span>}
      <Chip tone="muted">{fmtValue(from)}</Chip>
      <span className="fromto-arrow">→</span>
      <Chip tone={toTone}>{fmtValue(to)}</Chip>
    </span>
  );
}

export function Checkbox({ checked, onChange, label, indeterminate, disabled, size = 14 }: { checked: boolean; onChange: (v: boolean, e: React.MouseEvent | React.KeyboardEvent) => void; label?: string; indeterminate?: boolean; disabled?: boolean; size?: number }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={indeterminate ? "mixed" : checked}
      aria-label={label}
      disabled={disabled}
      className={`checkbox ${checked || indeterminate ? "on" : ""}`}
      style={{ width: size, height: size }}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!checked, e);
      }}
    >
      {checked && <Check size={size - 4} strokeWidth={2.4} />}
      {!checked && indeterminate && <span className="checkbox-dash" />}
    </button>
  );
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className={`toggle ${on ? "on" : ""}`} onClick={() => onChange(!on)}>
      <span className="toggle-knob" />
    </button>
  );
}

const LAST_PILL = new Map<string, { x: number; w: number }>();

export function Segmented<T extends string>({ value, options, onChange, size = "md" }: { value: T; options: { value: T; label: ReactNode; title?: string }[]; onChange: (v: T) => void; size?: "sm" | "md" }) {
  // A single pill slides under the active option (moves on screen: ease-in-out).
  // Views like Board/List/Week remount on switch, so start from where the pill last was and glide on the next frame.
  const memo = options.map((o) => o.value).join("|");
  const ref = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ x: number; w: number } | null>(() => LAST_PILL.get(memo) ?? null);
  useLayoutEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>("button.active");
    if (!el) return;
    const next = { x: el.offsetLeft, w: el.offsetWidth };
    LAST_PILL.set(memo, next);
    const id = requestAnimationFrame(() => setPill(next));
    return () => cancelAnimationFrame(id);
  }, [value, memo]);
  return (
    <div ref={ref} className={`segmented seg-${size} ${pill ? "has-pill" : ""}`} role="tablist">
      {pill && <span className="seg-pill" aria-hidden style={{ transform: `translateX(${pill.x}px)`, width: pill.w }} />}
      {options.map((o) => (
        <button key={o.value} type="button" role="tab" aria-selected={o.value === value} title={o.title} aria-label={o.title} className={o.value === value ? "active" : ""} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Avatar({ actor, size = 20, title }: { actor: string | null | undefined; size?: number; title?: string }) {
  const s = actorStyle(actor);
  const me = !actor || actor.toLowerCase() === "me";
  const { full } = useUserName();
  // You: your own initials. Small avatars get one letter so it never looks squeezed.
  const mine = me && full ? full.split(/\s+/).map((w) => w[0] ?? "").join("").slice(0, 2).toUpperCase() : null;
  const initials = (mine || s.initials).slice(0, size < 18 ? 1 : 2);
  return (
    <span
      className="avatar"
      title={title ?? (me && full ? full : s.label)}
      style={{ width: size, height: size, fontSize: Math.max(8, Math.round(size * (initials.length === 1 ? 0.58 : 0.42))), background: `color-mix(in srgb, ${s.color} 22%, transparent)`, color: s.color }}
    >
      {initials}
    </span>
  );
}

const KEY_ICON: Record<string, { icon: ReactNode; name: string }> = {
  "⌘": { icon: <Command size={9} strokeWidth={2.2} />, name: "Command" },
  "↵": { icon: <CornerDownLeft size={9} strokeWidth={2.2} />, name: "Return" },
  "⇥": { icon: <ArrowRightToLine size={9} strokeWidth={2.2} />, name: "Tab" },
  "⇧": { icon: <ArrowBigUp size={9} strokeWidth={2.2} />, name: "Shift" },
};

/** A shortcut as keycaps: "⌘↵" → [⌘][↵] drawn as icons; "Ctrl+N", "esc" and letters as text caps. */
export function Keys({ combo, className }: { combo: string; className?: string }) {
  const parts = combo.startsWith("Ctrl+") ? ["Ctrl", ...combo.slice(5)] : /^[a-z]{2,}$/i.test(combo) ? [combo] : [...combo];
  const label = parts.map((k) => KEY_ICON[k]?.name ?? k).join(" ");
  return (
    <span className={`keys ${className ?? ""}`} aria-label={label}>
      {parts.map((k, i) => (
        <kbd key={i} className="key" aria-hidden>
          {KEY_ICON[k]?.icon ?? k}
        </kbd>
      ))}
    </span>
  );
}

/** "[↵] save" — a keycap and what it does. */
export function KeyHint({ keys, children }: { keys: string; children: ReactNode }) {
  return (
    <span className="key-hint">
      <Keys combo={keys} />
      {children}
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return typeof children === "string" ? <Keys combo={children} /> : <kbd className="kbd">{children}</kbd>;
}

export function ProgressBar({ value, indeterminate }: { value: number; indeterminate?: boolean }) {
  return (
    <div className={`progress ${indeterminate ? "indeterminate" : ""}`} role="progressbar" aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100}>
      <div className="progress-fill" style={{ width: `${Math.max(2, Math.min(100, value * 100))}%` }} />
    </div>
  );
}

export function CodeBlock({ code, label }: { code: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="codeblock">
      {label && <div className="codeblock-label">{label}</div>}
      <pre className="mono">{code}</pre>
      <Button
        size="sm"
        variant="secondary"
        className="codeblock-copy"
        icon={copied ? <Check size={13} /> : <Copy size={13} />}
        onClick={async () => {
          await copyText(code);
          setCopied(true);
          toast("Copied");
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}

export function Spinner({ size = 14 }: { size?: number }) {
  return <span className="spinner" style={{ width: size, height: size }} aria-label="Loading" />;
}

/** `center`: the empty state is the whole screen's content, so it sits in the middle of the screen. */
export function Empty({ title, children, icon, center }: { title: string; children?: ReactNode; icon?: ReactNode; center?: boolean }) {
  return (
    <div className={`empty ${center ? "empty-screen" : ""}`}>
      {icon && <div className="empty-icon">{icon}</div>}
      <div className="empty-title">{title}</div>
      {children && <div className="empty-body">{children}</div>}
    </div>
  );
}
