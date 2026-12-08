// Board view (All tasks). Pointer drag and drop within and between lanes:
// the card lifts into a ghost that follows the pointer, a slot opens where it will land,
// neighbours slide out of the way (FLIP), and on release the ghost flies into the slot.
// "This week" is a column for planned tasks that are still in the backlog: dropping a card there
// plans it, dragging it back to Backlog unplans it, and moving it on keeps it planned.
import type { Lane, TaskSummary } from "@mellow/core/types";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BoardCard } from "../components/Cards";
import { NavIcon, StatusIcon } from "../components/icons";
import { call } from "../lib/engine";
import { LANE_LABELS } from "../lib/format";
import { useListNav } from "../lib/hooks";
import { setPlanned } from "../lib/plan";
import { useMoveTask } from "../lib/queries";
import { openNewTask } from "../lib/ui-store";

const DONE_PREVIEW = 30;
const START_DISTANCE = 5;
const EASE = "cubic-bezier(.2, .8, .2, 1)";

type Col = Lane | "this_week";
const COLS: Col[] = ["backlog", "this_week", "in_progress", "waiting", "done_week", "done"];
const COL_LABEL = (c: Col) => (c === "this_week" ? "This week" : LANE_LABELS[c]);
const laneOf = (c: Col): Lane => (c === "this_week" ? "backlog" : c);

type Drag = { task: TaskSummary; from: Col; lane: Col; index: number; w: number; h: number; ox: number; oy: number };

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function Board({ tasks, loading, project }: { tasks: TaskSummary[]; loading: boolean; project?: string }) {
  const qc = useQueryClient();
  const move = useMoveTask();
  const boardRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const [showAllDone, setShowAllDone] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const pointer = useRef({ x: 0, y: 0 });
  // Order we just dropped into, shown until the engine's own list comes back.
  const [order, setOrder] = useState<Partial<Record<Col, string[]>>>({});
  // Plan changes we just made, shown until the engine's list comes back.
  // Where we just dropped each card. Pinned until the engine's list agrees, so the card
  // never flashes back to its old column while the save is in flight.
  const [placed, setPlaced] = useState<Map<string, Col>>(new Map());
  const plannedQ = useQuery({ queryKey: ["plannedIds"], queryFn: () => call<string[]>("plannedIds") });
  const planned = useMemo(() => {
    const s = new Set(plannedQ.data ?? []);
    return s;
  }, [plannedQ.data]);
  const colOf = useCallback((t: TaskSummary): Col => placed.get(t.id) ?? (t.lane === "backlog" && planned.has(t.id) ? "this_week" : t.lane), [planned, placed]);
  const colOfRef = useRef(colOf);
  colOfRef.current = colOf;
  const pending = useRef(0);

  const cols = useMemo(() => {
    const m = new Map<Col, TaskSummary[]>(COLS.map((l) => [l, []]));
    for (const t of tasks) m.get(colOf(t))?.push(t);
    for (const [l, ids] of Object.entries(order) as [Col, string[]][]) {
      const rank = new Map(ids.map((id, i) => [id, i]));
      m.get(l)?.sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9));
    }
    return m;
  }, [tasks, order, colOf]);
  const shownIn = useCallback((l: Col) => {
    const items = cols.get(l)!;
    return l === "done" && !showAllDone ? items.slice(0, DONE_PREVIEW) : items;
  }, [cols, showAllDone]);
  const colsRef = useRef(cols);
  colsRef.current = cols;
  const shownRef = useRef(shownIn);
  shownRef.current = shownIn;

  const navIds = useMemo(() => COLS.flatMap((l) => shownIn(l).map((t) => t.id)), [shownIn]);
  const focused = useListNav(navIds);

  // ── FLIP: cards that change place slide there instead of jumping. Positions are kept
  // relative to the board and column scroll, so scrolling never counts as movement.
  const places = useRef(new Map<string, { x: number; y: number }>());
  useLayoutEffect(() => {
    const root = boardRef.current;
    if (!root) return;
    const reduce = reducedMotion();
    const rootBox = root.getBoundingClientRect();
    const next = new Map<string, { x: number; y: number }>();
    root.querySelectorAll<HTMLElement>(".board-card[data-task-id]").forEach((el) => {
      const body = el.closest<HTMLElement>(".board-col-body");
      if (!body) return;
      for (const a of el.getAnimations()) if (a.id === "flip") a.cancel();
      const r = el.getBoundingClientRect();
      const bodyTop = body.getBoundingClientRect().top;
      const p = { x: r.left - rootBox.left + root.scrollLeft, y: r.top - bodyTop + body.scrollTop };
      const id = el.dataset.taskId!;
      next.set(id, p);
      const prev = places.current.get(id);
      if (reduce || !prev) return;
      const dx = prev.x - p.x;
      const dy = prev.y - p.y;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      const anim = el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: dx ? 170 : 130, easing: EASE });
      anim.id = "flip";
    });
    places.current = next;
  });

  // Where would a card land for this pointer position?
  const locate = useCallback((x: number, y: number): { lane: Col; index: number } | null => {
    const root = boardRef.current;
    if (!root) return null;
    for (const col of root.querySelectorAll<HTMLElement>(".board-col")) {
      const r = col.getBoundingClientRect();
      if (x < r.left - 6 || x > r.right + 6) continue;
      const body = col.querySelector<HTMLElement>(".board-col-body")!;
      const yIn = y - body.getBoundingClientRect().top + body.scrollTop;
      const cards = [...body.querySelectorAll<HTMLElement>(".board-card[data-task-id]")];
      let index = cards.length;
      const at = cards.findIndex((c) => yIn < c.offsetTop + c.offsetHeight / 2);
      if (at !== -1) index = at;
      return { lane: col.dataset.lane as Col, index };
    }
    return null;
  }, []);

  // While dragging: follow the pointer, scroll near edges, move the slot.
  useEffect(() => {
    if (!drag) return;
    let raf = 0;
    const tick = () => {
      const d = dragRef.current;
      const root = boardRef.current;
      if (!d || !root) return;
      const { x, y } = pointer.current;
      const edge = 48;
      const rb = root.getBoundingClientRect();
      if (x < rb.left + edge) root.scrollLeft -= Math.ceil((rb.left + edge - x) / 4);
      else if (x > rb.right - edge) root.scrollLeft += Math.ceil((x - rb.right + edge) / 4);
      const loc = locate(x, y);
      if (loc) {
        const body = root.querySelector<HTMLElement>(`.board-col[data-lane="${loc.lane}"] .board-col-body`);
        if (body) {
          const b = body.getBoundingClientRect();
          if (y < b.top + edge) body.scrollTop -= Math.ceil((b.top + edge - y) / 4);
          else if (y > b.bottom - edge) body.scrollTop += Math.ceil((y - b.bottom + edge) / 4);
        }
        if (loc.lane !== d.lane || loc.index !== d.index) {
          const nd = { ...d, ...loc };
          dragRef.current = nd;
          setDrag(nd);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [drag !== null, locate]); // eslint-disable-line react-hooks/exhaustive-deps

  const commit = useCallback(
    async (d: Drag) => {
      const ids = colsRef.current.get(d.lane)!.map((t) => t.id).filter((id) => id !== d.task.id);
      ids.splice(d.index, 0, d.task.id);
      const before = colsRef.current.get(d.from)!.map((t) => t.id);
      const unchanged = d.lane === d.from && before.join() === ids.join();
      dragRef.current = null;
      setDrag(null);
      if (unchanged) return;
      setOrder((o) => ({ ...o, [d.lane]: ids }));
      const id = d.task.id;
      const plan = d.lane === "this_week" && d.from !== "this_week" ? true : d.from === "this_week" && d.lane === "backlog" ? false : null;
      setPlaced((m) => new Map(m).set(id, d.lane));
      const lane = laneOf(d.lane);
      pending.current++;
      try {
        if (lane !== d.task.lane) await move.mutateAsync({ id, lane });
        if (plan !== null) await setPlanned([id], plan, { quiet: true });
        if (lane === "backlog") {
          // Backlog and This week share one lane order: planned first.
          const rest = (c: Col) => colsRef.current.get(c)!.map((t) => t.id).filter((x) => x !== id);
          await call("reorder", "backlog", [...(d.lane === "this_week" ? ids : rest("this_week")), ...(d.lane === "backlog" ? ids : rest("backlog"))]);
        } else await call("reorder", lane, ids);
        await Promise.all([qc.invalidateQueries({ queryKey: ["tasks"] }), qc.invalidateQueries({ queryKey: ["plannedIds"] })]);
      } catch {
        // useMoveTask already rolled back and said why.
      } finally {
        if (--pending.current === 0) {
          setOrder({});
          setPlaced(new Map());
        }
      }
    },
    [move, qc],
  );

  // Fly the ghost to a target box, then run `done`.
  const land = useCallback((to: DOMRect | null, done: () => void) => {
    const g = ghostRef.current;
    if (!g || !to || reducedMotion()) return done();
    const from = g.getBoundingClientRect();
    const lift = g.firstElementChild as HTMLElement;
    lift.style.animation = "none";
    lift.animate([{ transform: "rotate(2deg) scale(1.03)" }, { transform: "none" }], { duration: 110, easing: EASE, fill: "forwards" });
    g.animate([{ transform: `translate3d(${from.left}px, ${from.top}px, 0)` }, { transform: `translate3d(${to.left}px, ${to.top}px, 0)` }], { duration: 110, easing: "cubic-bezier(.3, .9, .3, 1)", fill: "forwards" }).onfinish = done;
  }, []);

  const onCardPointerDown = useCallback(
    (e: React.PointerEvent, t: TaskSummary) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || dragRef.current) return;
      const el = e.currentTarget as HTMLElement;
      const sx = e.clientX;
      const sy = e.clientY;
      let started = false;
      let origin: DOMRect | null = null;

      const position = () => {
        const d = dragRef.current;
        if (d && ghostRef.current) ghostRef.current.style.transform = `translate3d(${pointer.current.x - d.ox}px, ${pointer.current.y - d.oy}px, 0)`;
      };
      const onMove = (ev: PointerEvent) => {
        pointer.current = { x: ev.clientX, y: ev.clientY };
        if (!started) {
          if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < START_DISTANCE) return;
          started = true;
          origin = el.getBoundingClientRect();
          const col = colOfRef.current(t);
          const index = shownRef.current(col).findIndex((x) => x.id === t.id);
          const d: Drag = { task: t, from: col, lane: col, index: Math.max(0, index), w: origin.width, h: origin.height, ox: sx - origin.left, oy: sy - origin.top };
          dragRef.current = d;
          setDrag(d);
          document.body.classList.add("board-dragging");
          window.getSelection()?.removeAllRanges();
        }
        position();
      };
      const cleanup = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        window.removeEventListener("keydown", onKey, true);
        document.body.classList.remove("board-dragging");
      };
      const swallowClick = () => {
        const stop = (ev: MouseEvent) => {
          ev.preventDefault();
          ev.stopPropagation();
        };
        window.addEventListener("click", stop, { capture: true, once: true });
        setTimeout(() => window.removeEventListener("click", stop, { capture: true }), 0);
      };
      const onUp = () => {
        cleanup();
        if (!started) return;
        swallowClick();
        const d = dragRef.current;
        if (!d) return;
        const slot = boardRef.current?.querySelector(".board-slot")?.getBoundingClientRect() ?? null;
        land(slot, () => void commit(d));
      };
      const onCancel = () => {
        cleanup();
        if (!started) return;
        const d = dragRef.current;
        if (!d) return;
        land(origin, () => {
          dragRef.current = null;
          setDrag(null);
        });
      };
      const onKey = (ev: KeyboardEvent) => {
        if (ev.key !== "Escape" || !started) return;
        ev.preventDefault();
        ev.stopPropagation();
        onCancel();
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      window.addEventListener("keydown", onKey, true);
    },
    [commit, land],
  );

  if (loading) return <div className="page-body loading" />;
  return (
    <div className={`board ${drag ? "is-dragging" : ""}`} data-testid="board" ref={boardRef}>
      {COLS.map((l) => {
        const items = cols.get(l)!;
        let shown = shownIn(l);
        if (drag) shown = shown.filter((t) => t.id !== drag.task.id);
        const target = drag?.lane === l;
        const count = items.length - (drag && drag.from === l ? 1 : 0) + (target ? 1 : 0);
        const cards = shown.map((t) => <BoardCard key={t.id} t={t} focused={!drag && focused === t.id} onPointerDown={onCardPointerDown} />);
        if (target) cards.splice(Math.min(drag.index, cards.length), 0, <div key="__slot" className="board-slot" style={{ height: drag.h }} />);
        return (
          <section key={l} className={`board-col ${target && drag.from !== l ? "drop-target" : ""}`} aria-label={COL_LABEL(l)} data-lane={l}>
            <div className="board-col-head">
              {l === "this_week" ? <NavIcon kind="this_week" size={14} /> : <StatusIcon lane={l} />}
              <span>{COL_LABEL(l)}</span>
              <span className="nav-count" key={count}>{count}</span>
              <span className="spacer" />
              {l !== "done" && l !== "this_week" && (
                <button type="button" className="icon-btn" aria-label={`New task in ${LANE_LABELS[l]}`} onClick={() => openNewTask({ lane: l, ...(project ? { project } : {}) })}>
                  +
                </button>
              )}
            </div>
            <div className="board-col-body">
              {cards}
              {l === "done" && items.length > DONE_PREVIEW && !showAllDone && (
                <button type="button" className="board-more" onClick={() => setShowAllDone(true)}>
                  Show all {items.length}
                </button>
              )}
            </div>
          </section>
        );
      })}
      {drag &&
        createPortal(
          <div className="drag-ghost" ref={ghostRef} style={{ width: drag.w, transform: `translate3d(${pointer.current.x - drag.ox}px, ${pointer.current.y - drag.oy}px, 0)` }}>
            <div className="drag-ghost-lift">
              <BoardCard t={drag.task} />
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
