// Prompt library: single source for MCP prompts, the UI library and hand-off.
// Text imports are embedded by `bun build --compile`.
import shared from "../prompts/_shared.md" with { type: "text" };
import bootstrap from "../prompts/bootstrap.md" with { type: "text" };
import enrich_task from "../prompts/enrich_task.md" with { type: "text" };
import git_sweep from "../prompts/git_sweep.md" with { type: "text" };
import meeting_digest from "../prompts/meeting_digest.md" with { type: "text" };
import morning_sync from "../prompts/morning_sync.md" with { type: "text" };
import slack_sweep from "../prompts/slack_sweep.md" with { type: "text" };
import work_on_task from "../prompts/work_on_task.md" with { type: "text" };
import wrap_up from "../prompts/wrap_up.md" with { type: "text" };

export type PromptArg = { name: string; required: boolean; default?: string };
export type PromptDef = { name: string; title: string; description: string; args: PromptArg[]; shared: boolean; body: string };

const RAW: Record<string, string> = { bootstrap, morning_sync, slack_sweep, meeting_digest, git_sweep, enrich_task, work_on_task, wrap_up };

/** What an empty optional arg turns into in the prompt text. */
const FALLBACKS: Record<string, string> = {
  projects: "every project in list_projects",
  channels: "the channels I'm active in",
  repos: "every project in list_projects",
  subtask: "the first open subtask",
  id: "every task in in_progress",
  days: "14",
  // Optional paragraphs on their own line: left out (with their blank line) when not given.
  about: "",
  feedback: "",
  // Used when a prompt runs without Mellow's fast pass (Prompt library, other agents).
  leads:
    "None given: find them yourself with gh and git. My open PRs (gh search prs --author=@me --state open), reviews asked of me by name (gh search prs user-review-requested:@me --state open), issues assigned to me (gh search issues --assignee=@me --state open), and branches in each project's repo_path with my recent commits and no PR. Ignore review requests sent only to a team.",
};

function parse(name: string, raw: string): PromptDef {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(raw);
  if (!m) throw new Error(`prompt ${name} is missing front matter`);
  const meta: Record<string, string> = {};
  for (const line of m[1]!.split("\n")) {
    const i = line.indexOf(":");
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  const args: PromptArg[] = (meta.args ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [n, def] = s.split("=");
      const optional = n!.endsWith("?") || def !== undefined;
      return { name: n!.replace(/\?$/, ""), required: !optional, ...(def !== undefined ? { default: def } : {}) };
    });
  return { name, title: meta.title ?? name, description: meta.description ?? "", args, shared: meta.shared !== "false", body: m[2]!.trim() };
}

export const PROMPTS: PromptDef[] = Object.entries(RAW).map(([n, r]) => parse(n, r));
export const SHARED_RULES = shared.trim();

export function getPrompt(name: string): PromptDef {
  const p = PROMPTS.find((x) => x.name === name);
  if (!p) throw new Error(`Unknown prompt "${name}". Known: ${PROMPTS.map((x) => x.name).join(", ")}`);
  return p;
}

const oneLine = (s: string, n = 140) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** {about} for bootstrap / morning_sync: the user's own words from Settings, or "" when unset. */
export function aboutArg(about: string | null | undefined): string {
  const t = about?.trim();
  return t ? `About me, in my words (use it to judge what matters and how to word tasks):\n${t.slice(0, 2000)}` : "";
}

export type Feedback = { dismissed: { title: string; reason: string }[]; renamed: { from: string; to: string }[] };

/** {feedback} for bootstrap / morning_sync: recent dismissals and renames, or "" when there's nothing to learn from. */
export function feedbackArg(fb: Feedback): string {
  const out: string[] = [];
  if (fb.dismissed.length) {
    out.push("Suggestions I dismissed recently. Don't suggest work like this:");
    for (const d of fb.dismissed) out.push(`- ${oneLine(d.title, 100)}${d.reason ? ` (suggested because: ${oneLine(d.reason)})` : ""}`);
  }
  if (fb.renamed.length) {
    out.push("Suggested tasks I renamed after approving them. Title new tasks the way I did:");
    for (const r of fb.renamed) out.push(`- "${oneLine(r.from, 100)}" -> "${oneLine(r.to, 100)}"`);
  }
  return out.join("\n");
}

/** Fills {placeholders}; shared rules are prepended unless the prompt opts out. */
export function renderPrompt(name: string, values: Record<string, string | number | undefined | null> = {}): string {
  const p = getPrompt(name);
  for (const a of p.args) {
    if (a.required && (values[a.name] === undefined || values[a.name] === null || values[a.name] === "")) {
      throw new Error(`Prompt ${name} needs "${a.name}"`);
    }
  }
  const body = p.body.replace(/\{(\w+)\}/g, (_, k: string) => {
    const v = values[k];
    if (v !== undefined && v !== null && String(v) !== "") return String(v);
    const def = p.args.find((a) => a.name === k)?.default;
    return def ?? FALLBACKS[k] ?? `{${k}}`;
  }).replace(/\n{3,}/g, "\n\n");
  return p.shared ? `${SHARED_RULES}\n\n${body}` : body;
}
