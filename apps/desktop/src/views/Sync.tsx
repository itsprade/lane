// Get updates running (Flow-02).
import type { SyncState } from "@mellow/core/types";
import { AlertTriangle, ArrowRight, Check, CircleDot, RefreshCw, X } from "lucide-react";
import { AgentConnect, agentStatus } from "../components/AgentConnect";
import { summarizeFound } from "@mellow/core/engine-api";
import { Fragment, useEffect, useMemo, useRef } from "react";
import { Avatar, Button, Chip, Empty, ProgressBar, Spinner } from "../components/ui";
import { startUpdates } from "../lib/actions";
import { call } from "../lib/engine";
import { agentLabel, BUCKET_LABELS, clock } from "../lib/format";
import { useEnv, useInbox, useSyncState } from "../lib/queries";
import { href, navigate } from "../lib/router";
import { toastError } from "../lib/toast";
import { useQueryClient } from "@tanstack/react-query";

type Source = SyncState["sources"][number];
const STATE_LABEL: Record<Source["state"], string> = { next: "Waiting", reading: "Checking…", done: "Done", skipped: "Skipped", error: "Didn't finish" };
const FROM: Record<Source["source"], SyncState["found"][number]["from"][]> = { github: ["github"], local_repos: ["git"], agent: ["claude-code", "codex"], slack: ["slack"], meetings: ["meeting"] };

/** Plain name for a source ("Local repos" from the engine → "Code on this Mac"). */
const sourceLabel = (src: Source) => (src.source === "local_repos" ? "Code on this Mac" : src.label);

export function SyncPage() {
  const s = useSyncState().data;
  const env = useEnv();
  const inbox = useInbox();
  const qc = useQueryClient();
  // When the run stopped for something only the user can do (sign in, connect), pick up by itself once it's done.
  const action = s && !s.running ? s.action : null;
  const ready = action ? agentStatus(env.data, action.agent).ready : false;
  const wasReady = useRef(ready);
  // The cached setup check may be old: look again as soon as the run asks for a step.
  const actionKey = action ? `${action.kind}:${action.agent}:${s?.finished_at}` : null;
  useEffect(() => {
    if (actionKey) void env.refetch();
  }, [actionKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (action && ready && !wasReady.current) void startUpdates();
    wasReady.current = ready;
  }, [action, ready]);
  // Suggestions from this run still waiting in the inbox, summed up in one line before you go there.
  const openIds = useMemo(
    () => new Set((inbox.data?.buckets ?? []).flatMap((b) => b.items.flatMap((i) => (i.type === "proposal" ? [i.proposal.id] : [])))),
    [inbox.data],
  );
  if (!s) return <div className="page loading" />;
  const started = !!s.started_at;
  const problems = !s.running && s.sources.some((x) => x.state === "error" || (x.state === "done" && hasErrors(x.detail)));
  const summary = !s.running && !action && !s.error && inbox.data ? summarizeFound(s.found, openIds) : null;
  const showSummary = !!summary?.total;

  return (
    <div className="page">
      <header className="header" data-tauri-drag-region>
        <div className="header-title">
          <RefreshCw size={16} strokeWidth={1.5} className={s.running ? "spin" : ""} />
          <h1>Get updates</h1>
        </div>
        <span className="spacer" data-tauri-drag-region />
        {s.running ? (
          <Button
            size="sm"
            icon={<X size={14} />}
            onClick={async () => {
              try {
                qc.setQueryData(["sync"], await call<SyncState>("cancelSync"));
              } catch (e) {
                toastError(e);
              }
            }}
          >
            Cancel
          </Button>
        ) : (
          <Button size="sm" icon={<RefreshCw size={14} />} onClick={() => void startUpdates()}>
            {started ? "Run again" : "Start"}
          </Button>
        )}
        {!showSummary && (
          <Button size="sm" variant="primary" icon={<ArrowRight size={14} />} onClick={() => navigate("/inbox")} data-testid="review-inbox">
            Review in inbox
          </Button>
        )}
      </header>
      <div className="page-body">
        <div className="sync">
          {!started ? (
            <Empty center title="No updates yet" icon={<RefreshCw size={22} />}>
              Mellow checks GitHub and the code on this Mac, then your agent reads Slack and meetings and turns what's new into tasks. Nothing changes until you approve it.
            </Empty>
          ) : (
            <>
              <div className="sync-hero">
                <div className="sync-title" data-testid="sync-title">
                  {s.running ? "Checking what changed…" : action ? "One more step" : s.error ? "Update stopped" : showSummary ? summary!.line : problems ? "Finished, with a few problems" : "Up to date"}
                </div>
                <div className="muted">
                  {s.running ? `Started ${clock(s.started_at)}` : s.finished_at ? `Finished ${clock(s.finished_at)}${showSummary && problems ? ", with a few problems" : ""}` : ""}
                </div>
                <ProgressBar value={s.running ? s.progress : 1} />
                {s.error && !action && <div className="hint-warn">{s.error}</div>}
                {showSummary && (
                  <div>
                    <Button variant="primary" icon={<ArrowRight size={14} />} onClick={() => navigate("/inbox")} data-testid="review-inbox">
                      Review in inbox
                    </Button>
                  </div>
                )}
              </div>

              {action && (
                <div className="sync-action card" data-testid="sync-action">
                  <div className="sync-action-title">
                    {action.kind === "sign_in" ? `Sign in to ${agentLabel(action.agent)}` : action.kind === "install" ? `Install ${agentLabel(action.agent)}` : `Connect ${agentLabel(action.agent)} to Mellow`}
                  </div>
                  <p className="muted small">
                    Mellow checked GitHub and the code on this Mac. {agentLabel(action.agent)} turns what's new into tasks, and it
                    {action.kind === "sign_in" ? " needs you to sign in first. It opens your browser." : action.kind === "install" ? " isn't on this Mac yet." : " needs to be connected to Mellow first."} Once it's ready,
                    Mellow carries on by itself.
                  </p>
                  <AgentConnect agent={action.agent} />
                </div>
              )}

              <div className="sync-sources card">
                {s.sources.map((src) => {
                  // A source can finish with partial errors ("… · 4 errors: …"): show that, not a plain green Done.
                  const warn = src.state === "done" && hasErrors(src.detail);
                  const needsYou = !!action && src.source === "agent";
                  const st = warn || needsYou ? "warn" : src.state;
                  // Engine detail strings only help when something went wrong; a clean finish gets a plain summary.
                  const detail = needsYou
                    ? "Waiting for you"
                    : warn || src.state === "error" || src.state === "skipped"
                      ? src.detail
                      : src.state === "done"
                        ? foundSummary(s.found.filter((f) => FROM[src.source]?.includes(f.from)).length, src.source === "agent" ? null : forAgent(src.detail))
                        : null;
                  const connect = !action && src.source === "agent" && src.state === "error" && /Connect .* in Settings/.test(src.detail ?? "");
                  return (
                    <Fragment key={src.source}>
                      <div className={`sync-source st-${st}`}>
                        <span className="sync-state-icon">
                          {warn || needsYou ? <AlertTriangle size={14} /> : src.state === "done" ? <Check size={14} /> : src.state === "reading" ? <Spinner size={12} /> : src.state === "error" ? <X size={14} /> : <CircleDot size={13} strokeWidth={1.5} />}
                        </span>
                        <span className="sync-source-label">
                          {sourceLabel(src)}
                        </span>
                        {detail && (
                          <span className="muted small ellipsis" title={detail}>
                            {detail}
                          </span>
                        )}
                        <span className="spacer" />
                        {connect && (
                          <Button size="sm" variant="ghost" onClick={() => navigate("#/settings/mcp")}>
                            Connect
                          </Button>
                        )}
                        <span className={`sync-state-label st-${st}`}>{needsYou ? "Needs you" : warn ? "Done, some problems" : STATE_LABEL[src.state]}</span>
                      </div>
                      {/* Which agent ran and what it skipped stay visible whatever the row's state. */}
                      {!!src.notes?.length && (
                        <div className="sync-source-notes" data-testid={`sync-notes-${src.source}`}>
                          {src.notes.map((n) => (
                            <div key={n} className="muted small">
                              {n}
                            </div>
                          ))}
                        </div>
                      )}
                    </Fragment>
                  );
                })}
              </div>

              {s.found.length > 0 && (
              <div className="sync-found">
                <div className="section-head">
                  <h2>{s.running ? "Found so far" : "Found"}</h2>
                </div>
                {s.found.map((f, i) => (
                  <div key={`${f.proposal_id ?? f.task_id}-${i}`} className="found-row">
                    <Avatar actor={f.from} size={20} />
                    {f.task_id ? (
                      <a className="mono task-id" href={href.task(f.task_id)}>
                        {f.task_id}
                      </a>
                    ) : (
                      <Chip tone="new">New</Chip>
                    )}
                    <span className="found-title">{f.title}</span>
                    <span className="spacer" />
                    <Chip tone={f.bucket === "approve" ? "week" : f.bucket === "needs_input" ? "progress" : "muted"}>{BUCKET_LABELS[f.bucket]}</Chip>
                  </div>
                ))}
              </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** Updates this source proposed itself, plus new items it handed to the agent. */
function foundSummary(n: number, handed: number | null): string {
  const parts: string[] = [];
  if (n) parts.push(n === 1 ? "1 update" : `${n} updates`);
  if (handed) parts.push(`${handed} new for your agent`);
  return parts.length ? parts.join(" · ") : "Nothing new";
}

/** "3 new items for your agent" / "2 new branches for your agent" in an engine detail string. */
function forAgent(detail: string | null): number | null {
  const m = detail ? /(\d+) new \w+ for your agent/.exec(detail) : null;
  return m ? Number(m[1]) : null;
}

function hasErrors(detail: string | null): boolean {
  return !!detail && /\b\d+ errors?:/.test(detail);
}
