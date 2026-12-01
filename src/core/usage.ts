/**
 * Usage report ("which chat sessions and models cost how much"), pure logic.
 *
 * The quota API only tells how much was used in total. When a refresh sees the
 * allowance go up by Δ since the previous refresh (same cycle), Δ is split
 * across the Copilot chat requests made in between, in proportion to their
 * size (credits are token-based) or their premium multiplier (request-based
 * plans). Usage with no chat request in that window goes to "outside chat"
 * (completions, background agents, other machines…).
 *
 * Records keep no prompt text: session id, a short title, the model name, the
 * local date and the amount.
 */
import { localDate } from './activity';
import { cycleKey } from './thresholds';
import { QuotaSnapshot, QuotaUnit } from './types';

export interface UsageRecord {
  /** Local date (YYYY-MM-DD). */
  d: string;
  /** Chat session id; '' = outside chat (unattributed). */
  s: string;
  /** Session title (max 60 characters). */
  t?: string;
  /** Model display name. */
  m?: string;
  /** Amount used (requests or credits, see n). */
  u: number;
  /** Unit of u. */
  n: QuotaUnit;
  /** Last activity, epoch ms. */
  a: number;
}

/** A chat request seen in the session files. */
export interface WindowRequest {
  session: string;
  title?: string;
  model?: string;
  /** When it finished (or was sent), epoch ms. */
  time: number;
  /** Size in characters (prompt + response + tool output). */
  weight: number;
  /** Premium multiplier, if VS Code recorded it. */
  multiplier?: number;
}

export const MAX_TITLE = 60;
export const KEEP_DAYS = 90;
export const MAX_RECORDS = 5000;

/** Allowance used since the previous snapshot of the same cycle, else 0. */
export function usageDelta(prev: QuotaSnapshot | undefined, next: QuotaSnapshot): number {
  if (!prev || prev.unit !== next.unit || cycleKey(prev.resetDate) !== cycleKey(next.resetDate)) {
    return 0;
  }
  const d = next.used - prev.used;
  return d > 0 && Number.isFinite(d) ? d : 0;
}

/**
 * What a request costs relative to others: request-based plans bill one
 * premium request × multiplier per prompt; credits follow the tokens (size),
 * scaled by the model's multiplier when known (0x = free model).
 */
export function requestWeight(r: WindowRequest, unit: QuotaUnit): number {
  const mult = r.multiplier !== undefined && r.multiplier >= 0 ? r.multiplier : 1;
  return unit === 'requests' ? mult : Math.max(1, r.weight) * mult;
}

function shortTitle(t: string | undefined): string | undefined {
  const s = t?.replace(/\s+/g, ' ').trim();
  if (!s) {
    return undefined;
  }
  return s.length <= MAX_TITLE ? s : s.slice(0, MAX_TITLE - 1) + '…';
}

/**
 * Splits `delta` across the requests that finished in (from, to] in
 * proportion to their weight. Nothing found (or only free requests) → one
 * "outside chat" record dated `to`.
 */
export function attributeUsage(delta: number, requests: readonly WindowRequest[], from: number, to: number, unit: QuotaUnit): UsageRecord[] {
  if (!(delta > 0)) {
    return [];
  }
  const inWindow = requests.filter((r) => r.time > from && r.time <= to);
  const weights = inWindow.map((r) => requestWeight(r, unit));
  const sum = weights.reduce((a, w) => a + w, 0);
  if (!(sum > 0)) {
    return [{ d: localDate(to), s: '', u: delta, n: unit, a: to }];
  }
  return inWindow
    .map((r, i) => ({ d: localDate(r.time), s: r.session, t: shortTitle(r.title), m: r.model || undefined, u: (delta * weights[i]) / sum, n: unit, a: r.time }))
    .filter((r) => r.u > 0);
}

/** Local date `n` days before the local day of t. */
function daysBefore(t: number, n: number): string {
  const d = new Date(t);
  return localDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() - n, 12).getTime());
}

const key = (r: UsageRecord) => `${r.d}\u0000${r.s}\u0000${r.m ?? ''}\u0000${r.n}`;

/**
 * Adds records, merging those of the same day, session, model and unit.
 * Drops records older than 90 days and keeps at most 5000 (newest).
 */
export function addRecords(existing: readonly UsageRecord[], added: readonly UsageRecord[], now: number): UsageRecord[] {
  const byKey = new Map<string, UsageRecord>();
  for (const r of [...existing, ...added]) {
    if (!isRecord(r)) {
      continue;
    }
    const k = key(r);
    const prev = byKey.get(k);
    byKey.set(
      k,
      prev ? { ...prev, u: prev.u + r.u, a: Math.max(prev.a, r.a), t: r.a >= prev.a ? r.t ?? prev.t : prev.t ?? r.t } : { ...r },
    );
  }
  const oldest = daysBefore(now, KEEP_DAYS);
  return [...byKey.values()]
    .filter((r) => r.d >= oldest)
    .sort((a, b) => a.a - b.a)
    .slice(-MAX_RECORDS);
}

/** Validates a stored record (globalState content may be from an older version or damaged). */
export function isRecord(r: unknown): r is UsageRecord {
  const x = r as UsageRecord;
  return (
    !!x &&
    typeof x === 'object' &&
    typeof x.d === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(x.d) &&
    typeof x.s === 'string' &&
    typeof x.u === 'number' &&
    Number.isFinite(x.u) &&
    x.u > 0 &&
    (x.n === 'requests' || x.n === 'credits') &&
    typeof x.a === 'number'
  );
}

export interface UsageSession {
  id: string;
  title: string;
  /** Models used, most used first. */
  models: string[];
  used: number;
  /** 0..1 of the period total. */
  share: number;
  lastActive: number;
}

export interface UsagePeriod {
  /** Everything used in the period (sessions + outside chat). */
  total: number;
  /** Top sessions by usage (max 15). */
  sessions: UsageSession[];
  /** Number of sessions in the period (may exceed sessions.length). */
  sessionCount: number;
  /** Per model (chat only), most used first; '' = unknown model. */
  models: { model: string; used: number; share: number }[];
  /** Outside chat: completions, background agents, other machines… */
  unattributed: number;
}

export interface UsageReportData {
  today: UsagePeriod;
  week: UsagePeriod;
  month: UsagePeriod;
}

export const MAX_SESSIONS = 15;

function period(records: readonly UsageRecord[]): UsagePeriod {
  const total = records.reduce((a, r) => a + r.u, 0);
  const share = (u: number) => (total > 0 ? u / total : 0);
  const sessions = new Map<string, { title?: string; titleAt: number; used: number; lastActive: number; models: Map<string, number> }>();
  const models = new Map<string, number>();
  let unattributed = 0;
  for (const r of records) {
    if (!r.s) {
      unattributed += r.u;
      continue;
    }
    const s = sessions.get(r.s) ?? { titleAt: -1, used: 0, lastActive: 0, models: new Map<string, number>() };
    s.used += r.u;
    s.lastActive = Math.max(s.lastActive, r.a);
    if (r.t && r.a >= s.titleAt) {
      s.title = r.t;
      s.titleAt = r.a;
    }
    const m = r.m ?? '';
    s.models.set(m, (s.models.get(m) ?? 0) + r.u);
    sessions.set(r.s, s);
    models.set(m, (models.get(m) ?? 0) + r.u);
  }
  const list = [...sessions.entries()]
    .map(([id, s]) => ({
      id,
      title: s.title ?? '',
      models: [...s.models.entries()]
        .filter(([m]) => m)
        .sort((a, b) => b[1] - a[1])
        .map(([m]) => m),
      used: s.used,
      share: share(s.used),
      lastActive: s.lastActive,
    }))
    .sort((a, b) => b.used - a.used || b.lastActive - a.lastActive);
  return {
    total,
    sessions: list.slice(0, MAX_SESSIONS),
    sessionCount: list.length,
    models: [...models.entries()].map(([model, used]) => ({ model, used, share: share(used) })).sort((a, b) => b.used - a.used),
    unattributed,
  };
}

/** Today, the last 7 local days (incl. today) and the current calendar month, in the given unit. */
export function buildUsageReport(records: readonly UsageRecord[], now: number, unit: QuotaUnit): UsageReportData {
  const mine = records.filter((r) => isRecord(r) && r.n === unit);
  const today = localDate(now);
  const weekStart = daysBefore(now, 6);
  const month = today.slice(0, 7);
  return {
    today: period(mine.filter((r) => r.d === today)),
    week: period(mine.filter((r) => r.d >= weekStart && r.d <= today)),
    month: period(mine.filter((r) => r.d.startsWith(month) && r.d <= today)),
  };
}
