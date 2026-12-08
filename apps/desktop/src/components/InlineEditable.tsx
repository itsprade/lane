import { KeyHint } from "./ui";
import { type CSSProperties, useEffect, useLayoutEffect, useRef, useState } from "react";

type Props = {
  value: string | null | undefined;
  onSave: (v: string) => void;
  placeholder?: string;
  multiline?: boolean;
  className?: string;
  style?: CSSProperties;
  /** Show "↵ save · esc cancel" under the input. */
  hint?: boolean;
  /** Controlled editing (e.g. the E shortcut). */
  editing?: boolean;
  onEditingChange?: (e: boolean) => void;
  /** Empty values are rejected (e.g. titles). */
  required?: boolean;
  ariaLabel?: string;
  testId?: string;
};

/** Click text → input in place. Enter saves, Esc cancels, blur saves. */
export function InlineEditable({ value, onSave, placeholder, multiline, className, style, hint, editing: editingProp, onEditingChange, required, ariaLabel, testId }: Props) {
  const [editingState, setEditingState] = useState(false);
  const editing = editingProp ?? editingState;
  const setEditing = (e: boolean) => {
    setEditingState(e);
    onEditingChange?.(e);
  };
  const [draft, setDraft] = useState(value ?? "");
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const cancelled = useRef(false);

  useEffect(() => {
    if (!editing) setDraft(value ?? "");
  }, [value, editing]);

  useLayoutEffect(() => {
    if (editing && ref.current) {
      cancelled.current = false;
      ref.current.focus();
      const len = ref.current.value.length;
      ref.current.setSelectionRange(len, len);
      autosize(ref.current);
    }
  }, [editing]);

  const commit = () => {
    if (cancelled.current) return;
    const v = multiline ? draft.replace(/\s+$/, "") : draft.trim();
    setEditing(false);
    if (required && !v) return;
    if (v !== (value ?? "")) onSave(v);
  };

  if (!editing) {
    return (
      <div
        role="button"
        tabIndex={0}
        aria-label={ariaLabel ? `Edit ${ariaLabel}` : undefined}
        data-testid={testId}
        className={`inline-edit ${className ?? ""} ${value ? "" : "placeholder"}`}
        style={style}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("a")) return;
          setEditing(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            setEditing(true);
          }
        }}
      >
        {value || placeholder}
      </div>
    );
  }

  const common = {
    ref,
    value: draft,
    "aria-label": ariaLabel,
    "data-testid": testId ? `${testId}-input` : undefined,
    className: `inline-input ${className ?? ""}`,
    style,
    placeholder,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setDraft(e.target.value);
      if (multiline) autosize(e.target as HTMLTextAreaElement);
    },
    onBlur: commit,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        cancelled.current = true;
        setDraft(value ?? "");
        setEditing(false);
      } else if (e.key === "Enter" && (!multiline || !e.shiftKey)) {
        e.preventDefault();
        commit();
      }
    },
  };
  return (
    <div className="inline-wrap">
      {multiline ? <textarea rows={1} {...common} /> : <input {...common} />}
      {hint && (
        <div className="inline-hint key-hints">
          <KeyHint keys="↵">save</KeyHint>
          <KeyHint keys="esc">cancel</KeyHint>
        </div>
      )}
    </div>
  );
}

function autosize(el: HTMLTextAreaElement | HTMLInputElement) {
  if (el.tagName !== "TEXTAREA") return;
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
}
