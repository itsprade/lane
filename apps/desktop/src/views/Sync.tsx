// Get updates running (Flow-02).
import type { SyncState } from "@mellow/core/types";
import { AlertTriangle, ArrowRight, Check, CircleDot, RefreshCw, X } from "lucide-react";
import { useSignIn } from "../components/AgentConnect";
import { Avatar, Button, Chip, Empty, ProgressBar, Spinner } from "../components/ui";
import { startUpdates } from "../lib/actions";
import { call } from "../lib/engine";
import { BUCKET_LABELS, clock } from "../lib/format";
import { useSyncState } from "../lib/queries";
import { href, navigate } from "../lib/router";
import { toastError } from "../lib/toast";
import { useQueryClient } from "@tanstack/react-query";

type Source = SyncState["sources"][number];
const STATE_LABEL: Record<Source["state"], string> = { next: "Waiting", reading: "Checking…", done: "Done", skipped: "Skipped", error: "Didn't finish" };
const FROM: Record<Source["source"], SyncState["found"][number]["from"][]> = { github: ["github"], local_repos: ["git"], agent: ["claude-code", "codex"], slack: ["slack"], meetings: ["meeting"] };

/** Plain name for a source ("Local repos" from the engine → "Code on this Mac"). */
const sourceLabel = (src: Source) => (src.source === "local_repos" ? "Code on this Mac" : src.label);

export function SyncPage() {
  const signIn = useSignIn((e) => e?.signed_in?.["claude-code"] !== false && e?.signed_in?.codex !== false);
  const s = useSyncState().data;
  const qc = useQueryClient();
  if (!s) return <div className="page loading" />;
  const started = !!s.started_at;
  const problems = !s.running && s.sources.some((x) => x.state === "error" || (x.state === "done" && hasErrors(x.detail)));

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
        <Button size="sm" variant="primary" icon={<ArrowRight size={14} />} onClick={() => navigate("/inbox")} data-testid="review-inbox">
          Review in inbox
        </Button>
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
                <div className="sync-title">{s.running ? "Checking what changed…" : s.error ? "Update stopped" : problems ? "Finished, with a few problems" : "Up to date"}</div>
                <div className="muted">{s.running ? `Started ${clock(s.started_at)}` : s.finished_at ? `Finished ${clock(s.finished_at)}` : ""}</div>
                <ProgressBar value={s.running ? s.progress : 1} />
                {s.error && <div className="hint-warn">{s.error}</div>}
              </div>

              <div className="sync-sources card">
                {s.sources.map((src) => {
                  // A source can finish with partial errors ("… · 4 errors: …"): show that, not a plain green Done.
                  const warn = src.state === "done" && hasErrors(src.detail);
                  const st = warn ? "warn" : src.state;
                  // Engine detail strings only help when something went wrong; a clean finish gets a plain summary.
                  const detail =
                    warn || src.state === "error" || src.state === "skipped"
                      ? src.detail
                      : src.state === "done"
                        ? foundSummary(s.found.filter((f) => FROM[src.source]?.includes(f.from)).length, src.source === "agent" ? null : forAgent(src.detail))
                        : null;
                  const connect = src.source === "agent" && src.state === "error" && /Connect .* in Settings/.test(src.detail ?? "");
                  const signInTo = src.source === "agent" && /isn't signed in/.test(src.detail ?? "") ? (/^Codex/.test(src.detail ?? "") ? "codex" : "claude-code") : null;
                  return (
                    <div key={src.source} className={`sync-source st-${st}`}>
                      <span className="sync-state-icon">
                        {warn ? <AlertTriangle size={14} /> : src.state === "done" ? <Check size={14} /> : src.state === "reading" ? <Spinner size={12} /> : src.state === "error" ? <X size={14} /> : <CircleDot size={13} strokeWidth={1.5} />}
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
                      {signInTo && (
                        <Button size="sm" variant="ghost" disabled={signIn.waiting} onClick={() => void signIn.start(signInTo)}>
                          {signIn.waiting ? "Waiting for sign-in…" : "Sign in"}
                        </Button>
                      )}
                      {connect && (
                        <Button size="sm" variant="ghost" onClick={() => navigate("#/settings/mcp")}>
                          Connect
                        </Button>
                      )}
                      <span className={`sync-state-label st-${st}`}>{warn ? "Done, some problems" : STATE_LABEL[src.state]}</span>
                    </div>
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
