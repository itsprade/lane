// Modal, SidePanel, Toaster, Banner.
import { X } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { dismissToast, useToasts } from "../lib/toast";
import { IconButton } from "./ui";

function useEscape(onClose: () => void) {
  const ref = useRef(onClose);
  ref.current = onClose;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        // Inputs handle their own Esc (cancel edit) first.
        const t = e.target as HTMLElement;
        if ((t.tagName === "INPUT" || t.tagName === "TEXTAREA") && t.dataset.escapeCloses !== "true") {
          (t as HTMLInputElement).blur();
          return;
        }
        e.preventDefault();
        ref.current();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);
}

export function Modal({ title, onClose, children, footer, width = 560, labelledBy }: { title?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: number; labelledBy?: string }) {
  useEscape(onClose);
  return createPortal(
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby={labelledBy} style={{ width }}>
        {title !== undefined && (
          <div className="modal-head">
            <div className="modal-title" id={labelledBy}>
              {title}
            </div>
            <IconButton label="Close" onClick={onClose}>
              <X size={16} />
            </IconButton>
          </div>
        )}
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function SidePanel({ onClose, children, width = 460, title, actions }: { onClose: () => void; children: ReactNode; width?: number; title?: ReactNode; actions?: ReactNode }) {
  useEscape(onClose);
  return createPortal(
    <div className="scrim scrim-light" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="sidepanel" style={{ width }} role="dialog" aria-modal="true">
        <div className="sidepanel-head">
          <div className="sidepanel-title">{title}</div>
          {actions}
          <IconButton label="Close" onClick={onClose}>
            <X size={16} />
          </IconButton>
        </div>
        <div className="sidepanel-body">{children}</div>
      </aside>
    </div>,
    document.body,
  );
}

export function Banner({ tone, icon, children, actions }: { tone: "working" | "success" | "agent" | "error"; icon?: ReactNode; children: ReactNode; actions?: ReactNode }) {
  return (
    <div className={`banner banner-${tone}`} role="status">
      {icon}
      <div className="banner-text">{children}</div>
      {actions && <div className="banner-actions">{actions}</div>}
    </div>
  );
}

export function Toaster() {
  const toasts = useToasts();
  return createPortal(
    <div className="toaster" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>
          <span>{t.text}</span>
          {t.action && (
            <button
              type="button"
              className="toast-action"
              onClick={() => {
                t.action!.run();
                dismissToast(t.id);
              }}
            >
              {t.action.label}
            </button>
          )}
          <button type="button" className="toast-x" aria-label="Dismiss" onClick={() => dismissToast(t.id)}>
            <X size={12} />
          </button>
        </div>
      ))}
    </div>,
    document.body,
  );
}
