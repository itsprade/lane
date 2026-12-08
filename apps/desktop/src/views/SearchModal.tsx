// Search (sidebar button / ⌘K): engine search over titles, links, context.
import type { SearchHit } from "@mellow/core/types";
import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { StatusIcon } from "../components/icons";
import { call } from "../lib/engine";
import { qk } from "../lib/queries";
import { href, navigate } from "../lib/router";
import { setUi } from "../lib/ui-store";

export function SearchModal() {
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [active, setActive] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 120);
    return () => clearTimeout(t);
  }, [q]);
  const res = useQuery({ queryKey: qk.search(debounced), queryFn: () => call<SearchHit[]>("search", debounced, true), enabled: debounced.length > 0 });
  const hits = res.data ?? [];
  const close = () => setUi({ search: false });
  const open = (id: string) => {
    close();
    navigate(href.task(id));
  };
  return createPortal(
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal search-modal" role="dialog" aria-label="Search">
        <div className="search-input">
          <Search size={16} className="muted" />
          <input
            autoFocus
            data-escape-closes="true"
            placeholder="Search tasks, PR URLs, context…"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") close();
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setActive((a) => Math.min(hits.length - 1, a + 1));
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setActive((a) => Math.max(0, a - 1));
              }
              if (e.key === "Enter" && hits[active]) open(hits[active]!.id);
            }}
          />
        </div>
        <div className="search-results">
          {hits.map((h, i) => (
            <button key={h.id} type="button" className={`search-hit ${i === active ? "active" : ""}`} onMouseEnter={() => setActive(i)} onClick={() => open(h.id)}>
              <StatusIcon lane={h.lane} />
              <span className="mono task-id">{h.id}</span>
              <span className="ellipsis">{h.title}</span>
              {h.matched !== "title" && h.snippet && <span className="muted small ellipsis search-snippet">{h.snippet}</span>}
            </button>
          ))}
          {debounced && res.isSuccess && hits.length === 0 && <div className="muted small search-empty">No matches</div>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
