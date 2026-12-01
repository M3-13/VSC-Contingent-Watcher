/**
 * Pure bookkeeping for "what did I work on and how long did it take",
 * WakaTime-style: simple buckets per (repo, branch, local day) with active
 * editor time and allowance used, plus the latest commit subjects per
 * branch. No tickets, no manual tasks, no work units.
 */

export interface ActivityKey {
  /** Repository folder name (or workspace name without git). */
  repo: string;
  /** Branch name, undefined without git. */
  branch?: string;
}

/** Time and usage on one repo + branch on one local day. */
export interface Bucket {
  repo: string;
  branch?: string;
  /** Local date YYYY-MM-DD. */
  day: string;
  activeMs: number;
  used: number;
  /** Epoch ms of the last activity. */
  lastActive: number;
}

export interface CommitNote {
  hash: string;
  subject: string;
  /** Epoch ms (commit date if known, else when it was seen). */
  t: number;
}

/** Latest commit subjects of a branch (newest first, max MAX_COMMITS). */
export interface BranchCommits {
  repo: string;
  branch?: string;
  commits: CommitNote[];
}

export interface ActivityState {
  version: 3;
  buckets: Bucket[];
  commits: BranchCommits[];
  /** Last seen HEAD commit per repository root, to detect new commits across restarts. */
  heads: Record<string, string>;
}

export interface CommitInfo {
  hash: string;
  message: string;
  parents?: string[];
  authorEmail?: string;
  /** Epoch ms (commit date, else author date). */
  time?: number;
}

/** Stored history is limited to this many days. */
export const KEEP_DAYS = 120;
export const MAX_BUCKETS = 3000;
export const MAX_BRANCHES = 200;
/** Commit subjects kept per branch. */
export const MAX_COMMITS = 3;
/** No editor activity for this long counts as a pause. */
export const IDLE_MS = 5 * 60 * 1000;
/** Usage is only attributed if there was activity this recently. */
export const USAGE_WINDOW_MS = 20 * 60 * 1000;
/** A HEAD commit older than this when we first see it was not just made here (e.g. a checkout). */
export const RECENT_COMMIT_MS = 60 * 60 * 1000;
/** Default branches: grouped per day instead of per week. */
export const DEFAULT_BRANCHES: readonly string[] = ['main', 'master', 'develop', 'trunk', 'HEAD'];

const DAY = 24 * 60 * 60 * 1000;

export function emptyState(): ActivityState {
  return { version: 3, buckets: [], commits: [], heads: {} };
}

export function localDate(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Local date `n` days before the local day of t. */
function daysBefore(t: number, n: number): string {
  const d = new Date(t);
  return localDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() - n, 12).getTime());
}

export function subject(message: string | undefined): string {
  return (message ?? '').split('\n')[0].trim().slice(0, 120);
}

export function isDefaultBranch(branch: string | undefined): boolean {
  return branch === undefined || DEFAULT_BRANCHES.includes(branch);
}

// ------------------------------------------------------------------ heartbeat rules

/** A tick counts as active time: window focused and editor activity within IDLE_MS. */
export function countsAsActive(now: number, lastSignal: number, focused: boolean): boolean {
  return focused && now - lastSignal <= IDLE_MS;
}

/** Newly used allowance is attributed only if the user was working recently. */
export function attributesUsage(now: number, lastSignal: number): boolean {
  return now - lastSignal <= USAGE_WINDOW_MS;
}

// ------------------------------------------------------------------ recording

const sameKey = (a: { repo: string; branch?: string }, b: ActivityKey) => a.repo === b.repo && (a.branch ?? '') === (b.branch ?? '');

/** Drops data older than KEEP_DAYS and caps the number of buckets and branches (keeps the order). */
export function prune(s: ActivityState, now: number): ActivityState {
  const oldest = daysBefore(now, KEEP_DAYS - 1);
  const minT = now - KEEP_DAYS * DAY;
  let buckets = s.buckets.filter((b) => b.day >= oldest);
  if (buckets.length > MAX_BUCKETS) {
    const keep = new Set([...buckets].sort((a, b) => b.lastActive - a.lastActive).slice(0, MAX_BUCKETS));
    buckets = buckets.filter((b) => keep.has(b));
  }
  let commits = s.commits.filter((c) => c.commits.some((x) => x.t >= minT));
  if (commits.length > MAX_BRANCHES) {
    commits = commits.slice(0, MAX_BRANCHES);
  }
  if (buckets.length === s.buckets.length && commits.length === s.commits.length) {
    return s;
  }
  return { ...s, buckets, commits };
}

/** Adds to the bucket of key on the local day of now (created if missing). */
function addTo(state: ActivityState, key: ActivityKey, now: number, activeMs: number, used: number): ActivityState {
  const day = localDate(now);
  let found = false;
  const buckets = state.buckets.map((b) => {
    if (b.day !== day || !sameKey(b, key)) {
      return b;
    }
    found = true;
    // Only activity moves lastActive: usage alone must not keep a bucket "recent".
    return { ...b, activeMs: b.activeMs + activeMs, used: b.used + used, lastActive: activeMs > 0 ? Math.max(b.lastActive, now) : b.lastActive };
  });
  if (!found) {
    buckets.push({ repo: key.repo, branch: key.branch, day, activeMs, used, lastActive: now });
  }
  const next = { ...state, buckets };
  return found ? next : prune(next, now);
}

/** Adds active time to the bucket of key (today). */
export function addActiveTime(state: ActivityState, key: ActivityKey | undefined, now: number, deltaMs: number): ActivityState {
  if (!key || !(deltaMs > 0)) {
    return state;
  }
  return addTo(state, key, now, deltaMs, 0);
}

/** The repo/branch with editor activity within USAGE_WINDOW_MS before now (the most recent one). */
export function recentKey(state: ActivityState, now: number): ActivityKey | undefined {
  let best: Bucket | undefined;
  for (const b of state.buckets) {
    // Only buckets with editor time count as "active" (not ones that only received usage).
    if (b.activeMs > 0 && b.lastActive <= now && now - b.lastActive <= USAGE_WINDOW_MS && (!best || b.lastActive > best.lastActive)) {
      best = b;
    }
  }
  return best && { repo: best.repo, branch: best.branch };
}

/**
 * Attributes allowance usage (only if positive) to the bucket that was
 * active within the last USAGE_WINDOW_MS, else to `fallback` (the current
 * repo/branch, passed only if there was editor activity recently).
 */
export function addUsage(state: ActivityState, now: number, used: number, fallback?: ActivityKey): ActivityState {
  if (!(used > 0)) {
    return state;
  }
  const key = recentKey(state, now) ?? fallback;
  return key ? addTo(state, key, now, 0, used) : state;
}

/** Remembers a commit subject for the branch (newest first, max MAX_COMMITS, no duplicates). */
export function noteCommit(state: ActivityState, key: ActivityKey, commit: CommitInfo, now: number): ActivityState {
  const s = subject(commit.message);
  if (!s) {
    return state;
  }
  const entry = state.commits.find((c) => sameKey(c, key));
  if (entry?.commits.some((c) => c.hash === commit.hash)) {
    return state;
  }
  const note: CommitNote = { hash: commit.hash, subject: s, t: commit.time ?? now };
  const updated: BranchCommits = { repo: key.repo, branch: key.branch, commits: [note, ...(entry?.commits ?? [])].slice(0, MAX_COMMITS) };
  return prune({ ...state, commits: [updated, ...state.commits.filter((c) => c !== entry)] }, now);
}

/** Remembers the HEAD commit of a repository root. */
export function setHead(state: ActivityState, root: string, hash: string): ActivityState {
  return state.heads[root] === hash ? state : { ...state, heads: { ...state.heads, [root]: hash } };
}

const sameEmail = (a: string | undefined, b: string | undefined) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * True if a new HEAD commit is worth noting as "latest commit" of the branch:
 * recent (not an old commit reached by a checkout) and, if the user's email
 * is known, authored by the user (not a colleague's pulled commit).
 */
export function isNoteworthyCommit(c: CommitInfo, userEmail: string | undefined, now: number): boolean {
  if (c.time !== undefined && now - c.time > RECENT_COMMIT_MS) {
    return false;
  }
  return !userEmail || !c.authorEmail || sameEmail(c.authorEmail, userEmail);
}

// ------------------------------------------------------------------ migration

const num = (v: unknown) => Math.max(0, Number(v) || 0);
const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

/**
 * Reads stored data: the current format, the v2 work units (finished, open,
 * manual task) or the v1 per-branch/per-day items. Older data is turned into
 * buckets by the day it ended (best effort). Never throws.
 */
export function migrate(raw: unknown, now: number = Date.now()): ActivityState {
  try {
    return prune(migrateUnsafe(raw), now);
  } catch {
    return emptyState();
  }
}

function migrateUnsafe(raw: unknown): ActivityState {
  let s = emptyState();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const add = (i: any, day?: string) => {
    if (!i || typeof i !== 'object') {
      return;
    }
    const end = Number(i.end ?? i.lastActive);
    if (!Number.isFinite(end)) {
      return;
    }
    const d = typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : localDate(end);
    const repo = str(i.repo) ?? '';
    const branch = str(i.branch);
    const activeMs = num(i.activeMs);
    const used = num(i.used);
    const existing = s.buckets.find((b) => b.day === d && sameKey(b, { repo, branch }));
    if (existing) {
      existing.activeMs += activeMs;
      existing.used += used;
      existing.lastActive = Math.max(existing.lastActive, end);
    } else if (activeMs > 0 || used > 0) {
      s.buckets.push({ repo, branch, day: d, activeMs, used, lastActive: end });
    }
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const note = (i: any, hash: string | undefined, message: string | undefined) => {
    const end = Number(i?.end);
    if (message && Number.isFinite(end)) {
      s = noteCommitUnpruned(s, { repo: str(i.repo) ?? '', branch: str(i.branch) }, { hash: hash ?? `legacy:${end}`, message, time: end });
    }
  };
  if (Array.isArray(raw)) {
    // v1: per-branch (and per-day for main) items with the last commit as detail.
    for (const i of [...raw].sort((a, b) => Number(a?.end) - Number(b?.end))) {
      add(i, str(i?.day));
      note(i, undefined, str(i?.detail));
    }
    return s;
  }
  if (!raw || typeof raw !== 'object') {
    return s;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r = raw as any;
  if (r.version === 3) {
    const buckets: Bucket[] = (Array.isArray(r.buckets) ? r.buckets : [])
      .filter((b: Bucket) => b && typeof b.day === 'string' && Number.isFinite(b.lastActive))
      .map((b: Bucket) => ({ repo: str(b.repo) ?? '', branch: str(b.branch), day: b.day, activeMs: num(b.activeMs), used: num(b.used), lastActive: b.lastActive }));
    const commits: BranchCommits[] = (Array.isArray(r.commits) ? r.commits : [])
      .filter((c: BranchCommits) => c && Array.isArray(c.commits))
      .map((c: BranchCommits) => ({
        repo: str(c.repo) ?? '',
        branch: str(c.branch),
        commits: c.commits
          .filter((x) => x && typeof x.subject === 'string' && Number.isFinite(x.t))
          .map((x) => ({ hash: String(x.hash ?? ''), subject: x.subject, t: x.t }))
          .slice(0, MAX_COMMITS),
      }))
      .filter((c: BranchCommits) => c.commits.length > 0);
    return { version: 3, buckets, commits, heads: heads(r.heads) };
  }
  if (r.version === 2) {
    const units = Array.isArray(r.units) ? [...r.units].sort((a, b) => Number(a?.end) - Number(b?.end)) : [];
    for (const u of units) {
      add(u, str(u?.day));
      if (u?.kind === 'commit' || (u?.kind === 'legacy' && u?.message)) {
        note(u, str(u.hash), str(u.message));
      }
    }
    for (const o of Array.isArray(r.open) ? r.open : []) {
      add(o);
    }
    if (r.manual) {
      add(r.manual);
    }
    s.heads = heads(r.heads);
  }
  return s;
}

function heads(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (v && typeof v === 'object') {
    for (const [k, h] of Object.entries(v)) {
      if (typeof h === 'string') {
        out[k] = h;
      }
    }
  }
  return out;
}

/** noteCommit without pruning (for migration of old data; pruned at the end). */
function noteCommitUnpruned(state: ActivityState, key: ActivityKey, commit: CommitInfo): ActivityState {
  const s = subject(commit.message);
  const entry = state.commits.find((c) => sameKey(c, key));
  if (!s || entry?.commits.some((c) => c.hash === commit.hash || c.subject === s)) {
    return state;
  }
  const note: CommitNote = { hash: commit.hash, subject: s, t: commit.time ?? 0 };
  const updated: BranchCommits = { repo: key.repo, branch: key.branch, commits: [note, ...(entry?.commits ?? [])].slice(0, MAX_COMMITS) };
  return { ...state, commits: [updated, ...state.commits.filter((c) => c !== entry)] };
}

// ------------------------------------------------------------------ display

export interface DayTotals {
  date: string;
  activeMinutes: number;
  used: number;
}

export interface WeekItem {
  id: string;
  repo: string;
  /** Branch, or "main · Mon" style label for default branches (grouped per day). */
  label: string;
  branch?: string;
  activeMinutes: number;
  used: number;
  /** 0..1 of the week's total active time. */
  share: number;
  /** Only days with activity, oldest first. */
  days: DayTotals[];
  /** Latest commit subjects (max 3), newest first. */
  lastCommits: string[];
  lastActive: number;
}

export interface ActivityView {
  today: { activeMinutes: number; used: number };
  /** Last 7 local days, oldest first, incl. today. */
  days: DayTotals[];
  /** Last 7 days by repo/branch, sorted by active time. */
  week: WeekItem[];
}

const minutes = (ms: number) => Math.round(ms / 60_000);
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Short weekday of a local date (default: English). */
function defaultWeekday(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d, 12).toLocaleDateString('en', { weekday: 'short' });
}

/**
 * The activity view for the dashboard: today, the last 7 local days and the
 * week's work by repo → branch. Feature branches are summed over the week;
 * default branches (main, master, develop, trunk, detached HEAD, no git) are
 * listed per day with a "main · Mon" label.
 */
export function buildActivity(state: ActivityState, now: number, weekday: (date: string) => string = defaultWeekday): ActivityView {
  const dates = Array.from({ length: 7 }, (_, i) => daysBefore(now, 6 - i));
  const inWeek = new Set(dates);
  const week = state.buckets.filter((b) => inWeek.has(b.day) && (b.activeMs > 0 || b.used > 0));
  const days = dates.map((date) => {
    const bs = week.filter((b) => b.day === date);
    return { date, activeMinutes: minutes(bs.reduce((a, b) => a + b.activeMs, 0)), used: round1(bs.reduce((a, b) => a + b.used, 0)) };
  });
  const totalMs = week.reduce((a, b) => a + b.activeMs, 0);

  const groups = new Map<string, Bucket[]>();
  for (const b of week) {
    const perDay = isDefaultBranch(b.branch);
    const id = perDay ? `${b.repo}\u0000${b.branch ?? ''}\u0000${b.day}` : `${b.repo}\u0000${b.branch ?? ''}`;
    groups.set(id, [...(groups.get(id) ?? []), b]);
  }
  const items = [...groups.entries()].map(([id, bs]) => {
    const first = bs[0];
    const perDay = isDefaultBranch(first.branch);
    const activeMs = bs.reduce((a, b) => a + b.activeMs, 0);
    const commits = state.commits.find((c) => sameKey(c, first))?.commits ?? [];
    const byDay = [...new Set(bs.map((b) => b.day))].sort().map((date) => {
      const ds = bs.filter((b) => b.day === date);
      return { date, activeMinutes: minutes(ds.reduce((a, b) => a + b.activeMs, 0)), used: round1(ds.reduce((a, b) => a + b.used, 0)) };
    });
    const item: WeekItem = {
      id: id.split('\u0000').filter((x) => x !== '').join('/'),
      repo: first.repo,
      label: perDay ? `${first.branch ?? first.repo} · ${weekday(first.day)}` : (first.branch ?? first.repo),
      branch: first.branch,
      activeMinutes: minutes(activeMs),
      used: round1(bs.reduce((a, b) => a + b.used, 0)),
      share: totalMs > 0 ? activeMs / totalMs : 0,
      days: byDay,
      lastCommits: commits
        .filter((c) => !perDay || localDate(c.t) === first.day)
        .map((c) => c.subject)
        .slice(0, MAX_COMMITS),
      lastActive: Math.max(...bs.map((b) => b.lastActive)),
    };
    return { item, ms: activeMs };
  });
  items.sort((a, b) => b.ms - a.ms || b.item.used - a.item.used || b.item.lastActive - a.item.lastActive);
  const todayBs = week.filter((b) => b.day === dates[6]);
  return {
    today: { activeMinutes: minutes(todayBs.reduce((a, b) => a + b.activeMs, 0)), used: round1(todayBs.reduce((a, b) => a + b.used, 0)) },
    days,
    week: items.map((x) => x.item),
  };
}
