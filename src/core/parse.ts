import { QuotaSnapshot, QuotaUnit } from './types';

/* eslint-disable @typescript-eslint/no-explicit-any */

const IGNORED = new Set(['chat', 'completions']);
const REQUEST_KEYS = ['premium_interactions', 'premium_requests'];

/** Which quota to show when the API reports several. */
export type UnitPreference = 'auto' | 'credits' | 'requests';

function isCreditKey(k: string): boolean {
  return /credit/i.test(k);
}

/** A quota object that says it is measured in credits (key, unit field or credit-named fields). */
function isCreditQuota(k: string, q: any): boolean {
  if (isCreditKey(k)) {
    return true;
  }
  const unit = String(q?.unit ?? q?.quota_unit ?? q?.unit_type ?? q?.type ?? '');
  return /credit/i.test(unit) || Object.keys(q ?? {}).some((f) => /credit/i.test(f) && num(q[f]) !== undefined);
}

/**
 * Some responses carry credit numbers as extra fields on a quota object
 * (e.g. `credits_entitlement`, `remaining_credits`); prefer those when present.
 */
function creditFields(q: any): { entitlement?: number; remaining?: number; used?: number } {
  const pick = (re: RegExp) => {
    const f = Object.keys(q ?? {}).find((x) => /credit/i.test(x) && re.test(x) && num(q[x]) !== undefined);
    return f ? num(q[f]) : undefined;
  };
  return { entitlement: pick(/entitle|limit|total|included|allowance/i), remaining: pick(/remain|left|available/i), used: pick(/used|consumed|spent/i) };
}

function num(v: unknown): number | undefined {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
}

/** First day of next month, 00:00 UTC — GitHub's documented reset time. */
export function defaultResetDate(now: number): string {
  const d = new Date(now);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString();
}

function normaliseReset(raw: unknown, now: number): string {
  if (typeof raw === 'string' && raw.length > 0) {
    // "YYYY-MM-DD" is treated as 00:00 UTC.
    const iso = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00Z` : raw;
    const t = Date.parse(iso);
    if (!Number.isNaN(t)) {
      return new Date(t).toISOString();
    }
  }
  return defaultResetDate(now);
}

/**
 * Parses the (undocumented) `copilot_internal/user` response defensively.
 * Every field is optional; returns undefined if no metered quota is found.
 */
export function parseCopilotUser(body: any, now: number = Date.now(), prefer: UnitPreference = 'auto'): QuotaSnapshot | undefined {
  if (!body || typeof body !== 'object') {
    return undefined;
  }
  // Credits may also come as a top-level object next to quota_snapshots.
  const snapshots: Record<string, any> = { ...(body.quota_snapshots ?? {}) };
  for (const top of ['ai_credits', 'credits', 'credit_quota']) {
    if (body[top] && typeof body[top] === 'object' && !snapshots[top]) {
      snapshots[top] = body[top];
    }
  }
  const keys = Object.keys(snapshots);
  const metered = keys.filter((k) => !IGNORED.has(k) && snapshots[k] && typeof snapshots[k] === 'object');
  const credit =
    metered.find((k) => isCreditQuota(k, snapshots[k]) && !snapshots[k].unlimited) ?? metered.find((k) => isCreditQuota(k, snapshots[k]));
  const request = REQUEST_KEYS.find((k) => snapshots[k]);
  // Credits (usage-based billing) are what costs money, so they win in "auto".
  const key =
    (prefer === 'requests' ? (request ?? credit) : (credit ?? request)) ??
    metered.find((k) => !snapshots[k].unlimited) ??
    metered[0];
  if (!key) {
    return undefined;
  }
  const q = snapshots[key] ?? {};

  const unlimited = q.unlimited === true;
  // Usage-based billing: GitHub flags it with token_based_billing (per quota or
  // top-level); then entitlement/remaining are AI credits and credits_used is exact.
  const tokenBased = q.token_based_billing === true || body.token_based_billing === true;
  const isCredit = tokenBased || isCreditQuota(key, q);
  const cf = isCredit ? creditFields(q) : {};
  const entitlement = cf.entitlement ?? num(q.entitlement) ?? 0;
  let remaining = cf.remaining ?? num(q.remaining) ?? num(q.quota_remaining);
  if (remaining === undefined && cf.used !== undefined) {
    remaining = entitlement - cf.used;
  }
  const pct = num(q.percent_remaining);
  if (remaining === undefined && pct !== undefined) {
    remaining = (entitlement * pct) / 100;
  }
  remaining = Math.max(0, remaining ?? entitlement);
  const creditsUsed = isCredit ? num(q.credits_used) : undefined;
  const used = Math.max(0, creditsUsed ?? entitlement - remaining);
  if (creditsUsed !== undefined && num(q.remaining) === undefined && num(q.quota_remaining) === undefined) {
    remaining = Math.max(0, entitlement - creditsUsed);
  }

  const unit: QuotaUnit = isCredit ? 'credits' : 'requests';

  return {
    entitlement,
    used,
    remaining,
    unlimited,
    overagePermitted: q.overage_permitted === true,
    overageCount: num(q.overage_count) ?? 0,
    resetDate: normaliseReset(body.quota_reset_date_utc ?? body.quota_reset_date ?? q.quota_reset_at, now),
    unit,
    quotaId: key,
    plan: typeof body.copilot_plan === 'string' ? body.copilot_plan : undefined,
    fetchedAt: now,
  };
}
