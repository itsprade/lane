// Inbox (Flow-03): buckets, multi-select, bulk approve, 30 s undo.
import type { Bucket, InboxItem, Project, Proposal } from "@mellow/core/types";
import { Check, ChevronDown, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ProjectDot, Sparkle, StatusIcon, NavIcon } from "../components/icons";
import { Dropdown, MenuList } from "../components/Menu";
import { AnswerForm, ChangeList } from "../components/Suggestion";
import { Avatar, Button, Checkbox, Chip, IconButton } from "../components/ui";
import { approve, dismiss, undoApply } from "../lib/actions";
import { undoLast } from "../lib/undo";
import { call } from "../lib/engine";
import { actorStyle, BUCKET_LABELS, isTypingTarget, plural, timeAgo } from "../lib/format";
import { useInbox, useProjects } from "../lib/queries";
import { href, navigate } from "../lib/router";
import { toast, toastError } from "../lib/toast";
import { openHandoff, setUi } from "../lib/ui-store";
import { Header } from "../shell/Header";
import { Hello } from "../components/Hello";
import { SuggestionPanel } from "./SuggestionPanel";
import { useQueryClient } from "@tanstack/react-query";

const UNDO_MS = 30_000;

/** Anything but a question can be approved from the inbox. A project the agent named that doesn't exist yet is created on approve. */
function approvable(p: Proposal) {
  return p.kind !== "question";
}
/** The project a suggested task will land in: an existing one, or a new name (created on approve). */
function draftProject(p: Proposal, projects: Project[]): { label: string; isNew: boolean } | null {
  const ref = p.new_task?.project;
  if (!ref) return null;
  const known = projects.find((x) => x.key === ref || x.name.toLowerCase() === ref.toLowerCase());
  return known ? { label: known.name, isNew: false } : { label: ref, isNew: true };
}

/**
 * One card per task, showing only its current step: answer the question first,
 * then approve suggestions, then the task's own next step (hand off, review…).
 * Later steps appear once the earlier ones are done.
 */
type Group = { key: string; taskId: string | null; bucket: Bucket; items: InboxItem[] };
const URGENCY: Bucket[] = ["needs_input", "approve", "review", "blocked", "ready_to_hand_off", "drifting", "fyi"];
const STAGE = (i: InboxItem) => (i.type === "task" ? 2 : i.proposal.kind === "question" ? 0 : 1);

function groupItems(flat: InboxItem[]): Group[] {
  const groups = new Map<string, Group>();
  for (const it of flat) {
    const taskId = it.type === "task" ? it.task.id : it.proposal.task_id;
    const key = taskId ? `t:${taskId}` : it.key;
    const g = groups.get(key) ?? { key, taskId: taskId ?? null, bucket: it.bucket, items: [] };
    g.items.push(it);
    groups.set(key, g);
  }
  for (const g of groups.values()) {
    const stage = Math.min(...g.items.map(STAGE));
    g.items = g.items.filter((i) => STAGE(i) === stage);
    g.bucket = g.items.reduce<Bucket>((b, i) => (URGENCY.indexOf(i.bucket) < URGENCY.indexOf(b) ? i.bucket : b), g.items[0]!.bucket);
  }
  return [...groups.values()];
}

export function InboxPage() {
  const q = useInbox();
  const projects = useProjects().data ?? [];
  const qc = useQueryClient();
  const buckets = q.data?.buckets ?? [];
  const groups = useMemo(() => groupItems(buckets.flatMap((b) => b.items)), [buckets]);
  const sections = useMemo(
    // Sections in pipeline order: answer first, then approve, then the rest.
    () => URGENCY.map((bucket) => ({ bucket, groups: groups.filter((g) => g.bucket === bucket) })).filter((sec) => sec.groups.length > 0),
    [groups],
  );
  // Items in on-screen order (cards in section order), so shift-select and J/K follow what you see.
  const flat = useMemo(() => sections.flatMap((sec) => sec.groups.flatMap((g) => g.items)), [sections]);
  const cards = useMemo(() => sections.flatMap((sec) => sec.groups), [sections]);
  const byKey = useMemo(() => new Map(flat.map((i) => [i.key, i])), [flat]);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [applied, setApplied] = useState<{ count: number; undoIds: number[]; until: number } | null>(null);

  // Nothing starts selected: you pick what to approve. Drop keys for items that have left the inbox.
  useEffect(() => {
    if (!q.data) return;
    setSelected((s) => {
      const n = new Set([...s].filter((k) => byKey.has(k)));
      return n.size === s.size ? s : n;
    });
  }, [q.data, byKey]);

  // Undo bar countdown.
  const [, tick] = useState(0);
  useEffect(() => {
    if (!applied) return;
    const t = setInterval(() => {
      if (Date.now() > applied.until) setApplied(null);
      else tick((x) => x + 1);
    }, 1000);
    return () => clearInterval(t);
  }, [applied]);

  const selectable = useCallback((it: InboxItem) => it.type === "proposal", []);
  const toggle = useCallback(
    (key: string, on: boolean, shift: boolean) => {
      setSelected((s) => {
        const n = new Set(s);
        if (shift && anchor) {
          const keys = flat.filter(selectable).map((i) => i.key);
          const a = keys.indexOf(anchor);
          const b = keys.indexOf(key);
          if (a >= 0 && b >= 0) {
            for (const k of keys.slice(Math.min(a, b), Math.max(a, b) + 1)) on ? n.add(k) : n.delete(k);
            return n;
          }
        }
        on ? n.add(key) : n.delete(key);
        return n;
      });
      setAnchor(key);
      setFocus(key);
    },
    [anchor, flat, selectable],
  );

  const selectedProposals = useMemo(() => [...selected].map((k) => byKey.get(k)).filter((i): i is Extract<InboxItem, { type: "proposal" }> => i?.type === "proposal").map((i) => i.proposal), [selected, byKey]);
  const toApprove = selectedProposals.filter((p) => approvable(p));

  const doApprove = async (ids: number[]) => {
    if (!ids.length) return;
    const undoExit = await animateOut(ids);
    // Optimistic: hide approved rows right away.
    const prev = qc.getQueryData(["inbox"]);
    qc.setQueryData(["inbox"], (d: typeof q.data) =>
      d ? { ...d, buckets: d.buckets.map((b) => ({ ...b, items: b.items.filter((i) => !(i.type === "proposal" && ids.includes(i.proposal.id))) })).filter((b) => b.items.length) } : d,
    );
    const r = await approve(ids);
    if (!r) {
      undoExit();
      qc.setQueryData(["inbox"], prev);
      return;
    }
    setSelected((s) => new Set([...s].filter((k) => !r.applied.includes(Number(k.slice(1))))));
    if (r.applied.length) setApplied({ count: r.applied.length, undoIds: r.undo_ids, until: Date.now() + UNDO_MS });
  };

  const doSkip = async (ids: number[]) => {
    const undoExit = await animateOut(ids);
    if (!(await dismiss(ids))) undoExit();
    else {
      setSelected((s) => new Set([...s].filter((k) => !ids.includes(Number(k.slice(1))))));
      toast(`Dismissed ${plural(ids.length, "suggestion")}`, "info", { action: { label: "Undo", run: () => void undoLast() } });
    }
  };

  // Keyboard: ⌘A selects the current bucket, Esc clears, J/K focus, X toggles, Enter opens.
  const focusBucket: Bucket | undefined = (focus && cards.find((g) => g.key === focus)?.bucket) || sections[0]?.bucket;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target) || document.querySelector(".scrim")) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        const items = sections.find((sec) => sec.bucket === focusBucket)?.groups.flatMap((g) => g.items).filter(selectable) ?? [];
        setSelected((s) => new Set([...s, ...items.map((i) => i.key)]));
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") setSelected(new Set());
      if (e.key === "j" || e.key === "k") {
        e.preventDefault();
        const i = focus ? cards.findIndex((x) => x.key === focus) : -1;
        const n = cards[e.key === "j" ? Math.min(cards.length - 1, i + 1) : Math.max(0, i - 1)];
        if (n) {
          setFocus(n.key);
          document.querySelector(`[data-key="${n.key}"]`)?.scrollIntoView({ block: "nearest" });
        }
      }
      const card = focus ? cards.find((g) => g.key === focus) : undefined;
      if (e.key === "x" && card) {
        const keys = card.items.filter(selectable).map((i) => i.key);
        const on = !keys.every((k) => selected.has(k));
        setSelected((s) => {
          const n = new Set(s);
          for (const k of keys) on ? n.add(k) : n.delete(k);
          return n;
        });
      }
      if (e.key === "Enter" && card?.taskId) navigate(href.task(card.taskId));
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [sections, cards, focusBucket, focus, selected, selectable]);

  useEffect(() => {
    setUi({ lastList: cards.map((g) => g.taskId).filter((x): x is string => !!x) });
  }, [cards]);

  return (
    <div className="page">
      <Header title="Inbox" icon={<NavIcon kind="inbox" size={16} />} showFilter={false} />
      <div className="page-body">
        <div className={`inbox ${q.data && cards.length === 0 ? "inbox-empty" : ""}`}>
          {q.data && <Hello needs={sections.find((s) => s.bucket === "needs_input")?.groups.length ?? 0} total={cards.length} />}
          {sections.map((sec) => {
            const selItems = sec.groups.flatMap((g) => g.items).filter(selectable);
            const sel = selItems.filter((i) => selected.has(i.key)).length;
            return (
              <section key={sec.bucket} className="inbox-group" data-bucket={sec.bucket}>
                <div className="inbox-group-head" style={{ "--i": cards.indexOf(sec.groups[0]!) } as React.CSSProperties}>
                  {selItems.length > 0 && (
                  <Checkbox
                    size={17}
                    checked={selItems.length > 0 && sel === selItems.length}
                    indeterminate={sel > 0 && sel < selItems.length}
                    disabled={selItems.length === 0}
                    label={`Select all in ${BUCKET_LABELS[sec.bucket]}`}
                    onChange={(on) =>
                      setSelected((s) => {
                        const n = new Set(s);
                        for (const i of selItems) on ? n.add(i.key) : n.delete(i.key);
                        return n;
                      })
                    }
                  />
                  )}
                  <span className="inbox-group-title">{BUCKET_LABELS[sec.bucket]}</span>
                  <span className="nav-count" key={sec.groups.length}>{sec.groups.length}</span>
                </div>
                {sec.groups.map((g) => (
                  <InboxCard
                    key={g.key}
                    index={cards.indexOf(g)}
                    group={g}
                    projects={projects}
                    selected={selected}
                    focused={focus === g.key}
                    onToggle={(keys, on, shift) => {
                      if (keys.length === 1) return toggle(keys[0]!, on, shift);
                      setSelected((s) => {
                        const n = new Set(s);
                        for (const k of keys) on ? n.add(k) : n.delete(k);
                        return n;
                      });
                      setFocus(g.key);
                    }}
                    onApprove={(id) => void doApprove([id])}
                    onSkip={(id) => void doSkip([id])}
                  />
                ))}
              </section>
            );
          })}
        </div>
      </div>

      {applied ? (
        <div className="bulkbar bulkbar-success" role="status" data-testid="applied-bar">
          <Check size={14} />
          <span>{plural(applied.count, "change")} applied</span>
          <span className="muted small">{Math.max(0, Math.ceil((applied.until - Date.now()) / 1000))}s</span>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              const ids = applied.undoIds;
              setApplied(null);
              void undoApply(ids);
            }}
          >
            Undo
          </Button>
          <IconButton label="Dismiss" onClick={() => setApplied(null)}>
            <X size={14} />
          </IconButton>
        </div>
      ) : (
        selected.size > 0 && (
          <div className="bulkbar" role="toolbar" data-testid="bulk-bar">
            <span>{selected.size} selected</span>
            <span className="bulk-sep">·</span>
            <Button size="sm" variant="primary" disabled={!toApprove.length} onClick={() => void doApprove(toApprove.map((p) => p.id))}>
              Approve {toApprove.length}
            </Button>
            <Button size="sm" variant="ghost" disabled={!selectedProposals.length} onClick={() => void doSkip(selectedProposals.map((p) => p.id))}>
              Dismiss
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
              Clear
            </Button>
          </div>
        )
      )}
    </div>
  );
}

/**
 * Approve/dismiss exit: what's leaving slides right, fades, then its height folds away so the cards
 * below glide up. A whole group leaves as one block when nothing else is left in it. Plain WAAPI on
 * the DOM (no state), so the list update that follows is unchanged. Returns an undo for failures.
 */
async function animateOut(ids: number[]): Promise<() => void> {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  const set = new Set(ids.map(String));
  const allLeaving = (el: Element) => !el.querySelector(".ir-item-step") && [...el.querySelectorAll<HTMLElement>("[data-pid]")].every((x) => set.has(x.dataset.pid!));
  const units = new Set<HTMLElement>();
  for (const item of document.querySelectorAll<HTMLElement>(".inbox [data-pid]")) {
    if (!set.has(item.dataset.pid!)) continue;
    const card = item.closest<HTMLElement>(".inbox-row")!;
    const section = card.closest<HTMLElement>(".inbox-group")!;
    units.add(allLeaving(section) ? section : allLeaving(card) ? card : item);
  }
  const anims: Animation[] = [];
  for (const el of units) {
    const cs = getComputedStyle(el);
    const h = el.getBoundingClientRect().height;
    const from = { height: `${h}px`, marginTop: cs.marginTop, marginBottom: cs.marginBottom, paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom };
    const gone = { height: "0px", marginTop: "0px", marginBottom: "0px", paddingTop: "0px", paddingBottom: "0px" };
    el.style.overflow = "hidden";
    anims.push(
      el.animate(
        [
          { ...from, opacity: 1, transform: "none", offset: 0 },
          { ...from, opacity: 0, transform: "translateX(24px)", offset: 0.5 },
          { ...gone, opacity: 0, transform: "translateX(24px)", offset: 1 },
        ],
        { duration: 260, easing: "cubic-bezier(.23, 1, .32, 1)", fill: "forwards" },
      ),
    );
  }
  await Promise.all(anims.map((a) => a.finished.catch(() => {})));
  return () => {
    for (const a of anims) a.cancel();
    for (const el of units) el.style.overflow = "";
  };
}

function InboxCard({
  index,
  group,
  projects,
  selected,
  focused,
  onToggle,
  onApprove,
  onSkip,
}: {
  index: number;
  group: Group;
  projects: Project[];
  selected: Set<string>;
  focused: boolean;
  onToggle: (keys: string[], on: boolean, shift: boolean) => void;
  onApprove: (id: number) => void;
  onSkip: (id: number) => void;
}) {
  const first = group.items[0]!;
  const keys = group.items.filter((i) => i.type === "proposal").map((i) => i.key);
  const sel = keys.filter((k) => selected.has(k)).length;
  const hasQuestion = group.items.some((i) => i.type === "proposal" && i.proposal.kind === "question");
  const actor = first.type === "task" ? (first.task.next_action?.set_by ?? (first.bucket === "drifting" ? "mellow" : "me")) : (first.proposal.source?.kind ?? first.proposal.created_by);
  const task = first.type === "task" ? first.task : null;
  const p0 = first.type === "proposal" ? first.proposal : null;
  const proj = p0 ? draftProject(p0, projects) : null;
  const [preview, setPreview] = useState(false);
  return (
    <div
      className={`inbox-row ${keys.length === 0 ? "no-select" : ""} ${hasQuestion ? "is-question" : ""} ${sel > 0 ? "selected" : ""} ${focused ? "focused" : ""}`}
      data-key={group.key}
      data-testid="inbox-row"
      style={{ "--i": index } as React.CSSProperties}
    >
      <div className="ir-head">
        {keys.length > 0 ? (
          <Checkbox
            size={17}
            checked={sel === keys.length}
            indeterminate={sel > 0 && sel < keys.length}
            label="Select"
            onChange={(on, e) => onToggle(keys, on, (e as React.MouseEvent).shiftKey)}
          />
        ) : null}
        {task || p0?.kind === "new_task" ? <Avatar actor={actor} size={20} /> : null}
        <div className="ir-title">
          {p0?.kind === "new_task" ? (
            <>
              <Chip tone="new">New</Chip>
              <button type="button" className="ir-link ir-text ir-open" onClick={() => setPreview(true)} title="See the full suggestion" data-testid="suggestion-open">
                {p0.new_task?.title}
              </button>
              {proj && (
                <span className="muted small" title={proj.isNew ? "A new project, added when you approve" : undefined}>
                  {proj.label}
                  {proj.isNew && " (new)"}
                </span>
              )}
            </>
          ) : (
            <a href={href.task(group.taskId!)} className="ir-link">
              {task && <StatusIcon lane={task.lane} size={13} />}
              <span className="mono task-id">{group.taskId}</span>
              <span className="ir-text">{task?.title ?? p0?.task_title}</span>
            </a>
          )}
        </div>
      </div>
      <div className="ir-main">
        {group.items.map((it) =>
          it.type === "task" ? <TaskStep key={it.key} item={it} /> : <ProposalBody key={it.key} p={it.proposal} projects={projects} onApprove={onApprove} onSkip={onSkip} />,
        )}
      </div>
      {preview && p0?.new_task && <SuggestionPanel p={p0} projects={projects} onClose={() => setPreview(false)} onApprove={onApprove} onSkip={onSkip} />}
    </div>
  );
}

/** One suggestion inside a card, laid out like on the task page: who + when + actions, the change or question, then why. */
function ProposalBody({ p, projects, onApprove, onSkip }: { p: Proposal; projects: Project[]; onApprove: (id: number) => void; onSkip: (id: number) => void }) {
  const who = actorStyle(p.source?.kind === "github" ? "github" : p.created_by).label;
  const reason = p.kind !== "question" && p.reason && p.reason !== p.question ? p.reason : null;
  return (
    <div className={`ir-item ir-item-${p.kind}`} data-pid={p.id}>
      <div className="ir-item-main">
        <div className="suggestion-head">
          <span className="suggestion-who agent-gradient-text">{p.kind === "question" ? `${who} asks` : `${who} suggests`}</span>
          <span className="suggestion-time">{timeAgo(p.created_at)}</span>
          {p.confidence === "low" && <Chip tone="muted">Not sure</Chip>}
          <span className="spacer" />
          <Button size="sm" variant="ghost" onClick={() => onSkip(p.id)}>
            Dismiss
          </Button>
          {p.kind === "new_task" && <ProjectPicker p={p} projects={projects} />}
          {p.kind !== "question" && (
            <Button size="sm" variant="secondary" onClick={() => onApprove(p.id)}>
              Approve
            </Button>
          )}
        </div>
        {p.kind === "change" && p.changes && <ChangeList changes={p.changes} />}
        {p.kind === "question" && <AnswerForm p={p} />}
        {p.kind !== "question" && (reason || p.source?.title) && (
          <div className="change-field suggestion-why">
            <div className="change-label">Why</div>
            <div className="change-why">
              {reason}
              {p.source?.url ? (
                <a className="ir-source" href={p.source.url} target="_blank" rel="noreferrer">
                  {p.source.title ?? "Source"}
                </a>
              ) : (
                p.source?.title && <span className="ir-source">{p.source.title}</span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function ProjectPicker({ p, projects }: { p: Proposal; projects: Project[] }) {
  return (
    <Dropdown
      align="end"
      trigger={({ toggle }) => (
        <Button size="sm" variant="ghost" onClick={toggle} icon={<ChevronDown size={13} />}>
          Project
        </Button>
      )}
    >
      {(close) => (
        <MenuList
          close={close}
          items={[
            ...projects.map((x) => ({
              key: x.key,
              label: x.name,
              icon: <ProjectDot color={x.color} />,
              onSelect: async () => {
                try {
                  await call("editProposal", p.id, { new_task: { project: x.key } });
                } catch (e) {
                  toastError(e);
                }
              },
            })),
            {
              key: "__none",
              label: "No project",
              onSelect: async () => {
                try {
                  await call("editProposal", p.id, { new_task: { project: null } });
                } catch (e) {
                  toastError(e);
                }
              },
            },
          ]}
        />
      )}
    </Dropdown>
  );
}

/** The task's next step (hand off, review, nudge…) inside its card. */
function TaskStep({ item }: { item: Extract<InboxItem, { type: "task" }> }) {
  const t = item.task;
  const action = async () => {
    switch (item.bucket) {
      case "ready_to_hand_off":
        return openHandoff(t.id);
      case "fyi":
        try {
          await call("clearNextAction", t.id);
        } catch (e) {
          toastError(e);
        }
        return;
      default:
        return navigate(href.task(t.id));
    }
  };
  const label = { review: "Review", blocked: "Nudge", ready_to_hand_off: "Hand off", drifting: "Open", fyi: "Dismiss", needs_input: "Open", approve: "Open" }[item.bucket];
  return (
    <div className="ir-item ir-item-step">
      <div className="ir-item-main">
        <div className="ir-sub">
          <span className="ir-reason">{item.reason}</span>
          {t.next_action?.who && <span className="muted small">· {t.next_action.who}</span>}
          {t.pr && <span className="muted small mono">#{t.pr.number}</span>}
        </div>
      </div>
      <div className="ir-actions">
        <Button size="sm" variant={item.bucket === "ready_to_hand_off" ? "agent" : "secondary"} icon={item.bucket === "ready_to_hand_off" ? <Sparkle size={12} color="var(--agent-text)" /> : undefined} onClick={() => void action()}>
          {label}
        </Button>
      </div>
    </div>
  );
}
