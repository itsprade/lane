import { togglePlanned } from "./plan";
import { useEffect, useRef, useState } from "react";
import { isTypingTarget } from "./format";
import { navigate, href } from "./router";
import { setUi } from "./ui-store";

/** J/K move a focus highlight through `ids`; Enter opens. Also records the list for J/K on the detail page. */
export function useListNav(ids: string[], enabled = true) {
  const [focused, setFocused] = useState<string | null>(null);
  const idsRef = useRef(ids);
  idsRef.current = ids;
  const key = ids.join(",");
  useEffect(() => {
    setUi({ lastList: idsRef.current });
  }, [key]);
  useEffect(() => {
    if (!enabled) return;
    const h = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target) || document.querySelector(".scrim")) return;
      const list = idsRef.current;
      if (!list.length) return;
      if (e.key === "j" || e.key === "k") {
        e.preventDefault();
        setFocused((cur) => {
          const i = cur ? list.indexOf(cur) : -1;
          const next = e.key === "j" ? Math.min(list.length - 1, i + 1) : Math.max(0, i === -1 ? 0 : i - 1);
          const id = list[next]!;
          requestAnimationFrame(() => document.querySelector(`[data-task-id="${id}"]`)?.scrollIntoView({ block: "nearest" }));
          return id;
        });
      } else if (e.key === "w" || e.key === "W") {
        setFocused((cur) => {
          if (cur) void togglePlanned(cur);
          return cur;
        });
      } else if (e.key === "Enter") {
        setFocused((cur) => {
          if (cur) navigate(href.task(cur));
          return cur;
        });
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [enabled]);
  return focused;
}

/** Re-render every `ms` (for "20s ago" labels). */
export function useNow(ms = 15_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}
