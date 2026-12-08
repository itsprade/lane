import type { PrSummary } from "./types.ts";
import type { LinkRow } from "./schema.ts";
import { UNPROJECTED_PREFIX } from "./name.ts";

const PR_RE = /^https?:\/\/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)/i;

export function parsePrUrl(url: string): { repo: string; number: number } | null {
  const m = PR_RE.exec(url.trim());
  return m ? { repo: m[1]!, number: Number(m[2]) } : null;
}

export function isPrUrl(url: string): boolean {
  return PR_RE.test(url.trim());
}

/** Finds the first GitHub PR URL in free text (used when the user pastes into New task). */
export function findPrUrl(text: string): string | null {
  const m = /https?:\/\/github\.com\/[^/\s]+\/[^/\s]+\/pull\/\d+/i.exec(text);
  return m ? m[0] : null;
}

export function prSummary(link: LinkRow): PrSummary {
  const p = parsePrUrl(link.url);
  return { url: link.url, title: link.title, state: link.state ?? null, number: p?.number ?? null, repo: p?.repo ?? null };
}

/** POSIX single-quote escaping for shell scripts. */
export function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

export function normalizeTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const out = new Set<string>();
  for (const t of tags) {
    if (typeof t !== "string") continue;
    const w = t.trim().toLowerCase().replace(/^#/, "").split(/\s+/)[0];
    if (w) out.add(w);
  }
  return [...out];
}

/** Monday 00:00 local time of the week containing `d`. */
export function startOfWeek(d: Date): Date {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const dow = (x.getDay() + 6) % 7; // Mon=0
  x.setDate(x.getDate() - dow);
  return x;
}

export function daysAgo(iso: string, now: Date): number {
  return (now.getTime() - new Date(iso).getTime()) / 86_400_000;
}

/** 2–6 upper-case letters from the repo name, unique against `taken`. */
export function suggestKey(name: string, taken: Set<string>): string {
  const words = name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z]+/)
    .filter(Boolean)
    .map((w) => w.toUpperCase());
  const letters = words.join("");
  const initials = words.map((w) => w[0]).join("");
  const cands = [letters.slice(0, 4), letters.slice(0, 3), initials, (words.at(-1) ?? "").slice(0, 4), letters.slice(0, 5), letters.slice(0, 6), letters.slice(0, 2)];
  const ok = (k: string) => /^[A-Z]{2,6}$/.test(k) && k !== UNPROJECTED_PREFIX && !taken.has(k);
  for (const c of cands) if (ok(c)) return c;
  const stem = (letters.length >= 2 ? letters : `${letters}RP`).slice(0, 3);
  for (const a of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") for (const b of ["", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"]) if (ok(stem + a + b)) return stem + a + b;
  return "REPO";
}

/** "https://github.com/Acme/" or "@acme" → "acme". */
export function cleanOwner(s: string): string {
  return s.trim().replace(/^https?:\/\/github\.com\//i, "").replace(/^@/, "").split("/")[0]!.toLowerCase();
}

/**
 * Whether Mellow may pull from a GitHub repo ("owner/repo"): your own account plus the owners you allowed.
 * Before the first sign-in (login unknown, nothing allowed) there's nothing to go on, so everything is allowed.
 */
export function githubOwnerAllowed(repo: string, s: { github_login: string | null; github_owners: string[] }): boolean {
  const allowed = new Set([...(s.github_owners ?? []), ...(s.github_login ? [s.github_login] : [])].map(cleanOwner));
  if (allowed.size === 0) return true;
  return allowed.has(cleanOwner(repo));
}
