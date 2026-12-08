# Mellow — build brief for Claude Code

> A local-first Mac app for tracking tasks and the PRs attached to them, driven mainly by AI agents (Claude Code, Codex) through MCP. Open source, no login, no cloud.
>
> **Owner:** Pradeep · **Date:** 8 Dec 2026 · **Status:** design done, ready to build
> **"Mellow" is a working name.** Keep it in one constant so it is easy to rename.

---

## 0. How to use this brief

You (Claude Code) are building this app from scratch. This file is self-contained: every screen, token, data shape and MCP tool is described here. The design links in §4 point to the clickable prototype; they open only for the owner, so treat the written specs here as the source of truth and ask the owner for screenshots if something is unclear.

Build in the order in §9. After each milestone, run the app and check it against the screen specs in §4 and the acceptance checks in §10. Ask before changing anything in §2 (principles) or §6 (MCP contract).

---

## 1. Product

### The problem
Most of the owner's work is a task with a PR attached. Tracking both is scattered across GitHub, Slack, meetings and agent sessions. He wants one place that:

- holds a **backlog**, what's **in progress**, what's **waiting** on review or people, what's **done this week**, and what's **done**;
- gives each task a title, description, PR link, project tag, priority, subtasks and comments;
- is **operated mainly by agents over MCP**, so he can say "move MCP-12 to review and ping Maya" in Claude Code or Codex;
- **updates itself every morning** from GitHub, git, agent sessions, Slack and meeting notes, and asks him only for decisions;
- **hands a task back to an agent** with one click: copy a short prompt, or open a Claude Code / Codex session in the right repo.

### The daily loop
1. **Open Mellow → Get updates.** Mellow reads GitHub and local git right away, then runs the user's agent headless with the `morning_sync` prompt. The agent writes **proposals**, never direct changes to lanes or priorities.
2. **Clear the inbox.** Proposals are grouped by what they need: Approve, Needs input, Review, Blocked, Ready for an agent (plus Drifting and FYI). Multi-select and approve in bulk.
3. **Work.** Pick up to 3 tasks in progress. Hand clear ones to an agent.
4. **Agents report back** through MCP (`add_context`, `set_subtasks`, `end_session`). The task shows live "agent working" state.
5. **Wrap up** saves where each task left off. Friday: a "done this week" standup.

### Who it's for
Developers and design engineers who already use Claude Code or Codex daily and live in GitHub. Single user, one Mac. No teams or sync in v1.

### Out of scope for v1
Accounts, cloud sync, team sharing, mobile, Windows/Linux builds (Tauri allows them later), Mellow talking to Slack or meeting tools directly, Mellow running its own AI model.

---

## 2. Product principles (do not change without asking)

1. **Local-first, no login.** One SQLite file on the Mac. GitHub through the user's own `gh` CLI. No tokens stored by Mellow.
2. **Agents propose, the human approves.** Lane, priority, project and title changes from agents become proposals. Context, links and subtasks may be written directly (see trust levels, §6.6).
3. **The task ID is the pointer.** Prompts carry only `MCP-12`; agents fetch the rest with `get_task`.
4. **Every write has a source and a reason.** No source, no write. Never invent URLs or PR numbers.
5. **Search before create.** One piece of work = one task, however many places mention it.
6. **The MCP server documents itself.** `get_guide` returns the conventions so any agent learns the rules at session start.
7. **No AI keys in Mellow.** "Get updates" runs the user's own installed agent CLI on their own plan.

---

## 3. Tech stack and architecture

### Stack
| Layer | Choice | Why |
|---|---|---|
| App shell | **Tauri 2** (Rust) | ~10–15 MB app, menu bar, global hotkeys, updater, sidecar binaries |
| UI | **React + TypeScript + Vite** | The prototype is HTML/CSS; agents write TS well |
| Styling | CSS variables + CSS modules (or Tailwind with the tokens in §5) | Tokens map 1:1 to the design |
| State/data in UI | TanStack Query over a small data layer | Cache + refetch on DB change |
| Database | **SQLite**, WAL mode | Shared by app and MCP server |
| Schema / queries | **Drizzle ORM** in a shared package | One schema for app and server |
| UI → DB | `tauri-plugin-sql` + Drizzle `sqlite-proxy` driver | Keeps SQL in TS |
| MCP server | **Official MCP TypeScript SDK** (`@modelcontextprotocol/sdk`), stdio transport | Most complete SDK |
| Server packaging | `bun build --compile` → single `mellow-mcp` binary, shipped as a Tauri **sidecar** (`externalBin`) | Agents can launch it even when the app is closed |
| GitHub | `gh` CLI (`gh pr view --json …`, `gh search prs`, `gh api`) | No token handling |
| Git | `git` CLI in each project's `repo_path` | |
| Tests | Vitest (core + MCP), Playwright for a few UI flows, MCP Inspector for manual checks | |
| Release | GitHub Actions → signed + notarised DMG, Tauri updater, Homebrew cask | |

> Check current flags with `--help` before relying on them: `claude -p`, `--allowedTools`, `codex exec`, `bun build --compile --target`.

### Architecture
```
┌──────────────────────────── Mellow.app (Tauri) ────────────────────────────┐
│  React UI ──(tauri-plugin-sql + Drizzle proxy)──┐                         │
│  Rust shell: tray, hotkeys, notifications,      │                         │
│  spawn gh/git/claude/codex, open terminal,      ▼                         │
│  poll PRAGMA data_version → emit "db-changed"   mellow.db (SQLite, WAL)     │
└─────────────────────────────────────────────────▲─────────────────────────┘
                                                  │  same file
Claude Code / Codex ──stdio──> mellow-mcp (TS binary, sidecar) ─┘
```

- **DB location:** `~/Library/Application Support/Mellow/mellow.db`. Override with env `MELLOW_DB`.
- **Migrations:** drizzle-kit migrations, bundled. Both the app and `mellow-mcp` run pending migrations on start, inside a transaction with a `schema_version` check.
- **Live refresh:** the Rust side polls `PRAGMA data_version` every 500 ms on its own connection; when it changes, emit a `db-changed` event; the UI invalidates queries. This is how "agent working" updates in real time.
- **Installing the MCP server:** Settings → MCP shows the absolute path to the bundled `mellow-mcp` and one-click / copyable commands:
  - Claude Code: `claude mcp add mellow --scope user -- "/Applications/Mellow.app/Contents/MacOS/mellow-mcp"`
  - Codex: add `[mcp_servers.mellow] command = "/Applications/Mellow.app/Contents/MacOS/mellow-mcp"` to `~/.codex/config.toml`
  - Also offer a symlink to `/usr/local/bin/mellow-mcp` (with permission prompt).

### Repo layout
```
lane/
  apps/
    desktop/            # Tauri 2 app
      src/              # React UI
      src-tauri/        # Rust shell, tray, commands, sidecar config
  packages/
    core/               # Drizzle schema, migrations, domain logic (proposals, buckets, ids)
    mcp/                # MCP server: tools, prompts, resources, get_guide text
    prompts/            # Prompt library as .md files (single source; used by mcp + UI)
    sync/               # gh/git readers that produce proposals (shared by app + headless runs)
  docs/
    BRIEF.md            # this file
    MCP.md              # tool reference generated from packages/mcp
  .github/workflows/
```
Package manager: bun workspaces (or pnpm). Strict TypeScript everywhere.

---

## 4. Design

### Links
- **Design canvas (clickable prototype + 15 screens):** https://claude.ai/code/artifact/b3d264c7-8ff2-4076-ad20-5c7250fbec32 → page **"Combined flow"**
  - Frame 1 is the interactive prototype; press Play to click through everything.
  - Direct frame links use `#artboard-<name>`, e.g. `…b3d264c7-8ff2-4076-ad20-5c7250fbec32#artboard-Flow-07-Detail`.
- **MCP spec doc:** https://claude.ai/artifact/NgiqiV3q263cCA53abbM1E (§6 here is the same content, condensed).
- Earlier explorations (A–L) are on the canvas page "Explorations" for reference only. Build the **Combined flow**.

### Screen list (build all of these)
| # | Frame | What it shows |
|---|---|---|
| 1 | `Flow-App` | Empty state: connect agent (command + Copy, "Claude Code connected"), choose sources (Local repos, GitHub, Slack, Meeting notes), **Run first sync** |
| 2 | `Flow-02-Sync` | Get updates running: progress bar, per-source rows (Done / Reading / Next), "Found so far" list with source avatars and target bucket, **Review in inbox** |
| 3 | `Flow-03-Inbox` | Inbox grouped by bucket with checkboxes; nothing preselected; bulk bar "N selected · Approve N · Clear"; after approving, green bar "N changes applied · Undo" |
| 4 | `Flow-04-Lanes` | List view of one lane (In progress): large cards with id, project, priority, subtask count, PR line, and one inline agent suggestion with a single action button |
| 5 | `Flow-05-Board` | Board view: 5 columns (Backlog, In progress, Waiting, Done this week, Done), compact cards with id, title, project dot, PR/state line |
| 6 | `Flow-06-Week` | Week view: rows = tasks, 7 day columns, coloured segments for In progress / Waiting / Agent / Merged; today highlighted |
| 7 | `Flow-07-Detail` | Task detail (see below) |
| 8 | `Flow-08-Comment` | Comment composer expanded with "Ask the agent to act on this" checkbox and **Comment ⌘↵** |
| 9 | `Flow-09-Status` | Status dropdown from the header: 5 lanes with number shortcuts 1–5, "Waiting on" text field |
| 10 | `Flow-10-Edit` | Inline editing: title becomes an input in place (focus ring, "↵ save · esc cancel · changes save as you go"); Priority dropdown open in the right panel |
| 11 | `Flow-11-Handoff` | Hand-off sheet: choose agent (Claude Code / Codex), start-from subtask, prompt preview, repo path, **Copy prompt** / **Open in Claude Code** |
| 12 | `Flow-12-Working` | Detail with amber banner "Claude Code is working on this · subtask · last call 20s ago · Open terminal" |
| 13 | `Flow-13-Subtasks` | Subtask inline edit; row hover actions (open, hand off subtask, delete); new-subtask row with Me / Agent toggle, "↵ add · ⇥ indent" |
| 14 | `Flow-14-SubtaskDetail` | Subtask side panel (460 px) over the task: title, Status, Owner, Commit, Blocks, Notes, Context; Hand off this subtask / Make it a task / Delete |
| 15 | `Flow-15-NewTask` | New task modal (⌘N): title, goal, done-when, pasted PR auto-detected, subtasks, chips (lane, priority, project, tags, owner), "Ask Claude Code to fill in links and context next sync", Create more / **Create task ⌘↵** |

### App shell (all screens)
- **Window:** standard macOS window with traffic lights inside the sidebar (use Tauri `titleBarStyle: "Overlay"` + `hiddenTitle`), min size 1100×700.
- **Sidebar (228 px, `--bg-sidebar`):** Mellow mark (gradient square) + name + search button → **Get updates** button (tinted, shows "Synced 09:04" / "Running…" / "Never synced", ⌘R) → **Inbox** with gradient count badge → All tasks + 5 lanes with status icons and counts → **Projects** (colour squares + counts) → MCP status card at the bottom ("MCP server running · stdio · localhost:7411 · Claude Code, Codex connected").
- **Header (52 px)** on list/board/week: title, **Board / List / Week** segmented switch right after it, spacer, Filter, **New task ⌘N** (gradient).

### Task detail layout
- Header: breadcrumb (lane › ID), **Status** button (opens menu), **Hand off to agent** (gradient, sparkle icon). No separate Edit button: everything edits inline.
- Main column (max 760 px): title (24/32, 600; click to edit) → Goal / Done when (label column 96 px; click to edit) → Subtasks (checkbox, title, owner avatar; "Add subtask") → Links (chips: PR with state dot, Slack thread, meeting) → Context and comments (avatar, author, kind chip: created / comment / decision / left off / finding, timestamp, body) → composer.
- Right panel (280 px): rows Status, Priority, Project, Next action, Waiting on, Tags, Created. Every row is a button that opens an inline dropdown. Below: Agent sessions list.

### Interaction rules
- Inline edit everywhere: click text → input in place → Enter saves, Esc cancels, blur saves.
- Keyboard: ⌘N new task, ⌘R get updates, ⌘K command palette (later), 1–5 move lane when the status menu is open, J/K move between tasks, E edit title, C comment, H hand off.
- Multi-select in the inbox: click checkbox, shift-click range, ⌘A selects the current bucket.
- Approve is undoable for 30 s (keep an undo log per applied proposal).
- Optimistic UI for user edits; agent writes appear via `db-changed`.

---

## 5. Design tokens

### Colour (dark theme, default)
```css
:root {
  /* surfaces */
  --bg-app: #111214;      --bg-sidebar: #0B0C0E;
  --surface-1: #15161A;   --surface-2: #17181B;   --surface-menu: #1A1B1F;
  --hover: #1C1D21;       --selected: #232428;    --menu-selected: #26272C;
  /* borders */
  --border-1: #1E1F23;    --border-2: #232428;    --border-3: #2A2B30;  --border-menu: #2C2D33;
  /* text */
  --text-1: #EDEEF0;  --text-2: #C9CCD1;  --text-body: #D5D7DB;  --text-3: #9A9FA8;  --text-4: #8A8F98;
  /* brand */
  --brand-gradient: linear-gradient(100deg, #7FD8F5 0%, #9FA8FF 36%, #E7A6E0 70%, #FFC59E 100%);
  --brand-solid: #9FA8FF;           /* checkboxes, focus borders, selected outlines */
  --on-brand: #0B0C0E;              /* text/icons on the gradient — never white */
  --focus-ring: 0 0 0 3px #22264A;
  /* agent tint (suggestions, agent UI) */
  --agent-bg: #17192A;  --agent-border: #2B2F57;  --agent-text: #C7CBFA;
  /* lanes */
  --lane-backlog: #9A9FA8;  /* dashed ring */
  --lane-progress: #E8A23A; /* half-filled ring */
  --lane-waiting: #4EA7FC;  /* ring */
  --lane-week: #7C86E8;     /* filled */
  --lane-done: #4CB782;     /* filled */
  /* PR state dots */
  --pr-open: #4CB782; --pr-draft: #8A8F98; --pr-review: #4EA7FC; --pr-changes: #F2994A; --pr-merged: #9F8CF5;
  /* priority */
  --prio-urgent: #F2994A; --prio-high: #E8A23A; --prio-medium: #9A9FA8; --prio-low: #62666D;
  /* projects (defaults; user can change) */
  --proj-1: #B48CF2; --proj-2: #4EA7FC; --proj-3: #4CB782; --proj-4: #E8A23A;
  /* actors */
  --av-claude: #D9A27A; --av-codex: #8FD1B5; --av-me: #AAB2F5; --av-github: #C9CCD1; --av-slack: #E0A6D8; --av-meeting: #9CCBFD;
  /* chips "from → to" */
  --chip-progress-bg: #33260F; --chip-progress-fg: #F0C27A;
  --chip-waiting-bg: #15273A;  --chip-waiting-fg: #9CCBFD;
  --chip-week-bg: #22243F;     --chip-week-fg: #BDC2F8;
  --chip-new-bg: #15301F;      --chip-new-fg: #7FD3A4;
  /* status banners */
  --working-bg: #1B1A16; --working-border: #3A2F1A; --working-text: #F0C27A;
  --success-bg: #15301F; --success-border: #1F4A2F; --success-text: #7FD3A4;
}
```
A light theme exists in the exploration screens (G2). Ship dark first and keep all colours behind variables.

### Type
- **Inter** 400/500/600 for UI; **JetBrains Mono** 400/500 for IDs, commands, branches, file paths. Bundle both fonts (no network fonts).
- Sizes: 11 (meta, badges), 12 (secondary, buttons), 13 (body, default), 14 (section titles, nav header), 17 (list-card titles), 19 (modal titles), 24 (detail title, line-height 32), 26 (page heroes).
- Weights: 400 body, 500 labels/buttons, 600 titles. Letter-spacing −0.01em on 17+.

### Shape and spacing
- Radius: 5 (small buttons, chips), 6 (buttons, inputs), 8 (cards, rows), 10 (large cards), 12 (modals).
- Spacing scale: 4, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 40, 48.
- Rows: nav 30 px, list row 34–40 px, inbox row ~58 px, board card padding 10×12.
- Shadows only on overlays: menus `0 16px 40px rgba(0,0,0,.5)`, modals `0 24px 64px rgba(0,0,0,.5)`.
- Icons: 1.5 px stroke line icons (Lucide is a good match). The sparkle (4-point star) marks anything agent-related.

### Components to build
Button (primary = gradient + dark text, secondary = border, ghost), Segmented control, StatusIcon (5 lane variants), PriorityIcon/Dot, ProjectDot, Avatar (rounded square, 2-letter), Chip, FromToChip, Checkbox, Menu/Dropdown, Modal, SidePanel, InlineEditable (text + textarea), Card (board, list), InboxRow, BulkBar, Toast/Banner, ActivityItem, Composer, CodeBlock (copy), ProgressBar (gradient).

---

## 6. MCP server contract

### 6.1 Data model
**Task**
| Field | Type | Who writes | Notes |
|---|---|---|---|
| `id` | string | Mellow | One running number, e.g. `M-22` (older tasks keep IDs like `APP-12` / `TASK-3`) |
| `title` | string | You (agents propose) | Verb first, < 70 chars |
| `goal` | text | You | 1–3 sentences |
| `done_when` | text | You | Required before agent hand-off |
| `description` | markdown | You or agent | |
| `lane` | enum | proposal | `backlog` `in_progress` `waiting` `done_week` `done` |
| `priority` | enum | proposal | `urgent` `high` `medium` `low` `none` |
| `projects` | string[] | proposal | projects work like tags: one or more keys or names; new names are created on approve. `project` (one) is still accepted and mirrors the first |
| `tags` | string[] | agent | lowercase single words |
| `subtasks` | Subtask[] | agent | |
| `links` | Link[] | agent | |
| `context` | ContextEntry[] | agent | |
| `next_action` | `{owner: me|agent|person, who?, what}` | agent | drives inbox buckets |
| `waiting_on` | string | proposal | |
| `blocked_by` | string[] | agent | task ids, a person, or `ci` |
| `sessions` | Session[] | Mellow | |
| `created_at`, `updated_at`, `lane_changed_at` | timestamps | Mellow | `done_week` → `done` archive uses these |

**Supporting records**
- **Project:** `key`, `name`, `repo_path`, `github` (`owner/repo`), `color`, `default_priority`, `next_number`
- **Subtask:** `id`, `task_id`, `title`, `done`, `owner` (`me`|`agent`), `notes`, `order`, `blocks?`
- **Link:** `kind` (`pr` `branch` `slack` `meeting` `doc` `issue` `other`), `url` (unique per task), `title`, `state?` (PR: `draft` `open` `changes` `approved` `merged` `closed`)
- **ContextEntry / comment:** `kind` (`comment` `decision` `finding` `left_off` `question` `note` `created`), `body`, `source` (Link), `author` (`me` `claude-code` `codex` `lane` …), `ask_agent` (bool, for comments), `at`
- **Proposal:** `id`, `task_id` or `new_task` (JSON), `changes` (field → {from, to}), `reason`, `source`, `confidence` (`high` `medium` `low`), `bucket`, `status` (`open` `applied` `skipped`), `created_by`, `applied_at`
- **Session:** `task_id`, `agent`, `session_ref`, `branch`, `subtask_id?`, `started_at`, `ended_at?`, `summary?`, `last_call_at`
- **Week plan ("This week"):** `task_id`, `week` (local date of that week's Monday), `added_at`. Only the user plans (in the app); agents read it with `get_week_plan`. Unfinished tasks from earlier weeks show as carried over.
- **Settings:** trust levels, terminal app, default agent, sources on/off, last sync time
- **Undo log:** applied proposal id → inverse patch

**Inbox buckets:** `approve`, `needs_input`, `review`, `blocked`, `ready_to_hand_off`, `drifting`, `fyi`. Every open proposal and every task with an actionable `next_action` lands in exactly one.

### 6.2 Tools (16)
Every write takes `source` and `reason`. Return the updated object.

**Read**
| Tool | Args | Returns |
|---|---|---|
| `get_guide` | — | Conventions, enums, priority rules, trust levels (markdown) |
| `list_projects` | — | Projects |
| `list_tasks` | `lane?`, `project?`, `priority?`, `has_pr?`, `updated_since?` | Task summaries |
| `get_task` | `id` | Full task |
| `search` | `query`, `include_done?` | Matches on title, link URLs, context |
| `get_inbox` | `bucket?` | Open proposals + actionable tasks by bucket |
| `get_week_plan` | — | This week's plan: `week`, tasks (with `carried` for unfinished ones from earlier weeks), done ones included |

**Write directly**
| Tool | Args | Effect |
|---|---|---|
| `add_context` | `id`, `kind`, `body`, `source` | append entry |
| `add_link` | `id`, `kind`, `url`, `title`, `state?` | attach; duplicate URL = update state |
| `set_subtasks` | `id`, `subtasks[]` | add/tick/rename (never delete user-created ones) |
| `set_next_action` | `id`, `owner`, `who?`, `what` | sets bucket |

**Propose**
| Tool | Args | Effect |
|---|---|---|
| `propose_task` | `title`, `projects[]` (or `project`), `priority`, `goal?`, `done_when?`, `links[]`, `subtasks[]`, `lane?`, `reason`, `source`, `confidence` | new-task proposal |
| `propose_change` | `id`, `changes` (lane, priority, project, title, waiting_on, goal, done_when), `reason`, `source`, `confidence` | change proposal |
| `ask_question` | `id`, `question`, `options?` | task → Needs input |

**Sessions**
| Tool | Args | Effect |
|---|---|---|
| `start_session` | `id`, `agent`, `branch?`, `subtask_id?` | link session, show "agent working" |
| `end_session` | `id`, `summary`, `left_off`, `next_action` | write `left_off`, set next action |

When trust settings allow it, also expose `create_task`, `update_task`, `move_task` (hidden by default). Return clear errors for unknown fields and invalid enums (e.g. `Unknown field "owner". Allowed: …`).

### 6.3 MCP prompts (shipped as MCP prompts; Claude Code shows them as slash commands, e.g. `/mcp__mellow__morning_sync`)
`bootstrap(projects?, days=45, channels?, leads?, about?, feedback?)`, `morning_sync(since, leads?, about?, feedback?)`, `slack_sweep(channels?, since)`, `meeting_digest(meeting)`, `git_sweep(repos?)`, `enrich_task(id)`, `work_on_task(id, subtask?)`, `wrap_up(id?)`. The UI also has a Prompt library with Copy for agents that don't list MCP prompts.

### 6.4 Prompt texts (store in `packages/prompts/*.md`)

**Shared rules (prepended to every prompt)**
```text
You are updating Mellow, my local task tracker, through the mellow MCP server.
1. Call get_guide once at the start and follow its conventions.
2. Get context from my connected tools. First check which MCP
   connectors you have, then use every one that fits, searching by
   date and by my name:
   - Slack: DMs, mentions of me, threads I'm in, my own promises.
   - Email: threads where someone asks me for something or waits on me.
   - Calendar: meetings in the window, who was there, what's coming up.
   - Meeting notes (Granola, Fireflies, Docs or Drive notes): action
     items assigned to me or that I took on.
   - Issue trackers (Linear, Jira, GitHub): issues assigned to me.
   Use the source's permalink as the source of every write. If a
   connector is missing or signed out, skip it and say so in your
   final summary. Never guess what a source would have said.
3. Before proposing a task, call search with the PR URL, Slack permalink
   or key phrase. If a task exists, add_link / add_context to it instead.
4. Every write needs a source link and a one-line reason.
   Never invent URLs, PR numbers, people or dates.
5. Status, priority, project and title changes go through propose_change.
   Context, links and subtasks can be written directly.
6. Only work I own or was asked to do becomes a task. Everything else
   is context on an existing task, or nothing.
7. Finish with a summary: counts by bucket, sources you skipped, and
   anything you were unsure about.
```

**bootstrap**
```text
Build my task list from scratch for the last {days} days.
Projects: {projects}

{about}

{feedback}

Leads: new work on GitHub and in my repos that isn't in Mellow yet.
{leads}

Read these next to the leads, through my connectors:
- Slack: DMs, messages that mention me, and messages I wrote with a
  commitment ("I'll", "will do", "on it"), plus threads in {channels}.
- Email: threads where someone asked me for something or is waiting
  on my reply.
- Calendar: meetings in the window and the next week, to see what
  I'm working toward and who with.
- Meetings: notes or transcripts from my meeting tool. Only action
  items assigned to me or that I took on.

Aim for the 5-12 most important units of work, not everything you
found. A short list I trust beats a long one I have to clean up.

Steps:
1. Read all leads, Slack and meetings before writing anything.
2. Group into units of work: one outcome = one task. A Slack ask, the
   meeting action item and the PR that answers it are one task. A PR
   and its follow-ups are one task. Never one task per PR. Not every
   lead is a task.
3. Skip anything that isn't mine to act on: bot and dependency PRs,
   abandoned work, FYIs, other people's action items, reviews sent
   only to a team. Work I finished in the window can be a task too:
   done_week if it finished this week (since Monday), else done.
4. Rank what's left and keep the top: someone waiting on me first (a
   review or answer asked of me, something I promised), then
   deadlines, then what I touched most recently. Use what I said
   about myself to judge what matters right now.
5. For each task, propose_task with:
   - title: the outcome in plain words ("Ship billing export"), not
     a PR title, branch name or ticket ID
   - reason: one plain sentence on why it's mine and why now ("Maya
     asked for it in #billing on Tuesday"), with the link as source
   - projects, priority, goal (one line: why it matters), done_when
     when it's stated or clear
   - links: every lead it covers, plus the Slack or meeting link
   - 2-6 subtasks only when the work clearly has steps
   Then add_context with what Slack or the meeting said.
6. Status: my PR waiting on review -> waiting (waiting_on = reviewer),
   work I'm coding now -> in_progress, a review asked of me ->
   backlog with tag review, everything else -> backlog.
7. projects: one or more short names that group the work
   ("Billing", "Hiring"), like tags. Reuse existing names from
   list_projects when they fit; a new name is created when I approve.
   Leave it empty if nothing fits. Call add_project with
   github/repo_path only for a repo where I write code, never just
   because someone asked me for a review.
```

**morning_sync (what "Get updates" runs)**
```text
Sync Mellow with everything that happened since {since}.

{about}

{feedback}

Leads: new work on GitHub and in my repos that isn't in Mellow yet.
{leads}

Keep the bar high: suggest a new task only when it's clearly mine to
act on and matters now. Adding to a task I already have beats a new
one.

1. list_tasks for lanes in_progress and waiting, plus done_week.
   Mellow already proposes lane moves for linked PRs (merged, review
   requested, changes requested); only open a PR with gh for detail.
2. My connectors since {since}: Slack, email, calendar and meeting
   notes. Run the slack_sweep and meeting_digest rules, but only for
   existing tasks and new asks to me.
3. Turn leads into tasks the bootstrap way: group each lead with the
   Slack or meeting context and tasks it belongs to. add_link when it
   belongs to an existing task. For new work, propose_task with a
   plain-words outcome title, a one-sentence reason saying why it's
   mine with the link as source, goal, links and projects (reuse
   existing names). Never one task per PR. Skip noise and anything
   that isn't mine to act on. Put first what someone is waiting on
   me for, then deadlines, then recent work, and use what I said
   about myself to judge what matters.
4. Read my agent sessions since {since} that mention a task ID or ran
   on a task's branch. add_context with what was done and where it
   stopped; tick finished subtasks.
5. Find finished work: for each task in backlog, in_progress or
   waiting, look for proof it's done since {since}: its PRs merged,
   its issue closed, a Slack or meeting note saying it shipped or was
   handled, or all subtasks ticked. propose_change the lane by when it
   finished: this week (since Monday) -> done_week, earlier -> done.
   Use that proof as the source, with the date in the reason. If it's
   only partly done, add_context instead.
6. For each task still open, set_next_action so it lands in one bucket:
   approve, needs_input (use ask_question), review, blocked,
   ready_to_hand_off, drifting (no activity in 3 days), fyi.
```

**slack_sweep**
```text
Read Slack since {since} in {channels} and in DMs or threads that mention me.
- Asks to me -> new task or a subtask on an existing one. Link the permalink.
- My commitments ("I'll", "will do") -> same as above.
- Decisions about a task's scope -> add_context kind=decision.
- Someone blocked on me -> propose priority up, set_next_action owner=me.
- Someone promising me something -> waiting_on that person.
Ignore chatter, reactions and anything already linked to a task.
```

**meeting_digest**
```text
Digest the meeting {meeting} from my meeting notes or recording tool.
1. Find the transcript or notes. Link the meeting on every write.
2. Action items owned by me -> propose_task, or set_subtasks on the
   matching task. Quote the line from the transcript in the reason.
3. Action items owned by others that unblock my tasks -> waiting_on.
4. Decisions that change scope or date -> add_context kind=decision.
5. Open questions for me -> ask_question on the related task.
Do not create tasks for other people's action items.
```

**git_sweep**
```text
Compare git and GitHub with Mellow for {repos}.
- Branch with commits, no task -> propose_task (lane in_progress).
- Open PR, no task -> propose_task, or add_link to the matching task.
- In progress with no commits in 3 days -> set_next_action bucket drifting.
- Merged PR not in done_week -> propose_change.
- PRs where my review is requested -> propose_task "Review: <PR title>",
  priority high if > 1 day old.
```

**enrich_task**
```text
Make task {id} ready to hand off.
1. get_task {id}. Search Slack, meetings, GitHub and the repo for its
   title, PR and branch.
2. If goal or done_when is missing, propose them and ask_question if
   sources disagree.
3. set_subtasks with 3-7 concrete steps, each finishable in one session.
4. add_link for every PR, thread, doc and meeting you used.
5. add_context kind=finding for what a cold-start agent needs:
   files involved, constraints, people to ask.
```

**work_on_task (the hand-off message Mellow copies / launches)**
```text
Work on {id} from Mellow. Call start_session, then get_task {id} for the
goal, done_when, subtasks and links. Start with {subtask or the first
open subtask}. Tick subtasks as you finish them. If you need a decision
from me, use ask_question and stop. When done, or when you stop, call
end_session with what changed, where you left off and the next action.
```

**wrap_up**
```text
Wrap up {id, or every task in in_progress}.
For each: end_session if one is open, add_context kind=left_off with
the last commit, what is half done and the very next step, then
set_next_action. Keep each left_off under 60 words.
```

### 6.5 Conventions returned by `get_guide`
**Priority:** `urgent` = someone blocked today / prod broken / due < 24 h · `high` = committed this week, or a review requested of me > 1 day ago · `medium` = planned, no date · `low` = nice to have · `none` = untriaged.
**Projects:** projects work like tags: a task can be in several, and typing a new name on a task creates one. They don't change task IDs. A project is just a name that groups tasks; a folder and GitHub repo are optional. A task's project is the repo it changes; otherwise the project named by the source; otherwise a short new name, or empty. A name that doesn't exist yet never blocks: it becomes a project when the suggestion is approved. Users are never asked to create projects first.
**Links:** PRs always as links; Slack = message permalink; meetings = recording/notes link with date in title.
**Context entries:** one fact, < 60 words; `left_off` names last commit, what's half done, next step.

### 6.6 Trust levels (defaults, editable in Settings)
| Change | Default |
|---|---|
| Context, links, subtasks | Auto |
| Next action / bucket | Auto |
| Lane change that follows a PR event | Propose (safe group, bulk-approvable) |
| New task | Propose |
| Priority, project, waiting on | Propose |
| Goal, done when, title | Propose, never auto |
| Delete / archive | Not available to agents |

### 6.7 Resources
`mellow://guide`, `mellow://task/{id}` (markdown), `mellow://inbox`.

---

## 7. Feature specs

### Get updates
1. **Fast pass (no AI, < 5 s):** only things I'm directly involved in, active in the last 45 days: my PRs, reviews asked of me by name (team requests only if Settings → "Include team review requests" is on), issues assigned to me (`gh search … --updated >=<date>`), and recent branches (`git for-each-ref`). It never creates tasks. It proposes lane moves for tasks that already link a PR (merged → done_week, or done if merged before this week; review requested → waiting; changes requested → in_progress), and lists everything new as **leads**. Repos with my PRs or recent commits become projects; a review request never adds one.
2. **Deep pass (agent):** the agent turns leads into tasks, reading Slack and meetings next to them, grouping what belongs together, and proposing done_week / done for finished work. First run: `bootstrap` over 45 days; later runs: `morning_sync` since `last_sync_at`. Leads are passed in the prompt. With no agent installed or connected, the run says so with a Connect button and creates nothing new. Spawn the default agent headless, e.g. `claude -p "<prompt>" --allowedTools "mcp__mellow__*,Bash(gh:*),Bash(git:*)"` or `codex exec "<prompt>"`, cwd = home. Stream stdout to the sync screen; parse nothing — proposals arrive through MCP.
   - If the default agent isn't installed, connected or signed in but the other one is ready, use the other one and say so on the agent row ("Using Codex: Claude Code isn't signed in"). Only when neither is ready does the run stop for the default agent's step.
   - Slack and meeting notes are read through the agent's own MCP connectors (`claude mcp list`, `[mcp_servers.*]` in `~/.codex/config.toml`). When one is on in Mellow but the agent has no connector for it, the prompt tells the agent to skip it and the agent row says so ("Slack isn't connected in Claude Code, so it was skipped"). Settings → Get updates shows what the agent can see, with how to add a connector.
   - The prompt also carries Settings → "About you" (`about`) and the suggested tasks the user recently dismissed or renamed (`feedback`), so suggestions get better over time.
3. Show per-source progress (screen 2). Cancel kills the child process.
4. On finish: update `last_sync_at` (not when the agent couldn't run), notify if the inbox has items, and sum up what's waiting in one line ("7 suggestions: 3 waiting on you, 2 finished, 2 new") above a Review in inbox button.
5. Optional schedule: run on wake / at a set time (Settings).

### Inbox
Group by bucket in the order Approve → Needs input → Review → Blocked → Ready for an agent → Drifting → FYI. Each row: checkbox, source avatar, ID + title (opens task), from→to chips or reason, one action button per bucket (Approve, Answer, Review / Open diff, Nudge, Hand off). Approve applies the proposal in a transaction and writes the undo log.

### Hand off
- Prompt = `work_on_task` filled with task id and chosen subtask.
- **Copy prompt** → clipboard + toast.
- **Open in {agent}** → resolve `repo_path` from the project, then run the user's terminal template. Default (Terminal.app):
  `osascript -e 'tell application "Terminal" to do script "cd <repo_path> && claude <quoted prompt>"'`.
  Provide templates for iTerm2 and Ghostty; make it editable in Settings. Escape the prompt safely.
- Create a Session row immediately (`agent`, `started_at`); `start_session` from the agent confirms it.

### Agent working state
A task shows the banner while it has a session with `ended_at` null and `last_call_at` within 10 minutes. Any MCP call with a task id updates `last_call_at`.

### Menu bar
Tray icon with a badge when the inbox has Needs input / Review items. Popover (400×600, see exploration F3): quick-add field (pasting a PR URL attaches it), In progress list, Waiting list, "Open Mellow ⌘O".

### Onboarding
Screen 1. Detect `claude`, `codex`, `gh` on PATH (`which`) and `gh auth status`. Show install hints when missing. Offer to scan `~/code`, `~/Developer`, `~/Projects` for git repos and propose projects.

Connecting an agent is three checks with one button for whatever is next: **installed** (a How to install link) → **signed in** (`claude auth status` / `codex login status`; Sign in opens `claude auth login` / `codex login` in Terminal and Mellow watches until it's done) → **connected to Mellow** (Connect registers the MCP server). The same block is in Settings → Connect an agent. GitHub has the same Sign in button (`gh auth login --web`). Get updates checks sign-in before it runs the agent. If the agent isn't installed, connected or signed in, the run doesn't fail: it shows "One more step" with the same three checks, the agent row says "Needs you", and once the step is done Get updates runs again by itself. Copy-paste setup stays under "Set it up by hand".

### Suggested tasks
A suggested new task isn't a task until it's approved, so it has no task page. Clicking its title in the Inbox opens a preview panel with everything the agent drafted (project, status, priority, goal, done when, subtasks, links, why and source). Fields can be edited there before Approve and create task, or Dismiss.

---

## 8. Non-functional
- Cold start < 1 s to first paint; board with 500 tasks renders < 100 ms.
- All writes in transactions; WAL; `busy_timeout = 5000`.
- No network calls from Mellow except `gh` and the updater.
- Accessible: real buttons/inputs, visible focus ring, 4.5:1 text contrast (tokens above pass), full keyboard use.
- Logs in `~/Library/Logs/Mellow/`. MCP calls logged (tool, client, task id, result) for the "Recent calls" view.

---

## 9. Build order
1. **Scaffold** the monorepo, Tauri 2 app with the overlay title bar, fonts, tokens, base components.
2. **Core:** Drizzle schema + migrations for §6.1, id generation per project, bucket logic, proposal apply/undo. Unit tests.
3. **MCP server:** all 15 tools, `get_guide`, resources, prompts. Compile with Bun, wire as Tauri sidecar. Test with MCP Inspector and a real `claude mcp add`.
4. **App views:** sidebar, Board / List / Week with the header switch, task detail with inline edit, subtasks (inline + side panel), comments, status menu, new task modal. Live refresh via `data_version`.
5. **Inbox** with buckets, multi-select, bulk approve, undo.
6. **Get updates:** fast pass + headless agent pass + sync screen.
7. **Hand off:** sheet, copy, open terminal, sessions, working banner.
8. **Onboarding / empty state**, Settings (MCP install, trust levels, terminal template, sources).
9. **Menu bar** popover, global hotkey, notifications.
10. **Release:** signing, notarisation, updater, Homebrew cask, README with GIFs.

## 10. Acceptance checks
- From Claude Code: "add a task for PR <url> in mac-app, high" → appears in the inbox as a proposal with the PR link; approving puts it in the right lane.
- "Move APP-22 to waiting on Arjun" → proposal; approve → card moves on the board live.
- Merging a linked PR then pressing Get updates → "Done this week" proposal in the Approve group.
- Hand off → Terminal opens in the repo running `claude` with the prompt; the task shows the working banner; `end_session` writes a left-off entry.
- Inline edits save on Enter/blur and survive restart.
- App closed: agents can still read/write through `mellow-mcp`; changes show when the app opens.

## 11. Open questions (ask the owner)
1. ~~Task IDs per project or one global sequence?~~ Decided: one sequence (`M-42`); projects are tags.
2. Should Get updates run the deep agent pass every time, or only the fast pass with a separate "Deep update"?
3. Which Slack and meeting connectors does the owner use (to name them in prompts)?
4. Read agent transcripts from disk (`~/.claude/projects`, `~/.codex/sessions`) or rely only on `start_session` / `end_session`?
5. Final product name.
