import { budgetDays, calendar, cycleStart, isWorkDay, localDayStart, nextLocalDay, paceDays } from './forecast';
import { holidayAt, HolidayId } from './holidays';
import { carriedStreak, StreakHistory, streakTier } from './streak';
import { ForecastOptions, HistoryPoint, QuotaSnapshot } from './types';

const DAY = 24 * 60 * 60 * 1000;

export interface UsageMetrics {
  today: number;
  last7Days: number;
  cycleAverage: number;
  buffer: number;
  bufferDays: number;
  /** Streak incl. the streak carried over from previous cycles. */
  streakDays: number;
  /** max(streakDays, best stored streak). */
  streakBest: number;
  streakTier: number;
  /** holiday = id of the public holiday on that day (translated by the caller). */
  daily: { date: string; used: number; offDay: boolean; estimated: boolean; exhausted: boolean; holiday?: HolidayId }[];
  planPerDay: number;
  demand?: Demand;
}

/** Estimated monthly need at the observed pace (independent of the allowance cap). */
export interface Demand {
  /** What the whole cycle would need at the pace observed so far. */
  estimate: number;
  /** estimate minus allowance (positive = allowance too small). */
  overBy: number;
  /** When the allowance ran out (ISO), if it did. */
  exhaustedOn?: string;
}

/** First time the usage curve reaches `level` (binary search; curve is monotonic). */
function timeReaching(at: (t: number) => number, from: number, to: number, level: number): number | undefined {
  if (at(to) < level) {
    return undefined;
  }
  let lo = from;
  let hi = to;
  for (let i = 0; i < 40 && hi - lo > 60_000; i++) {
    const mid = (lo + hi) / 2;
    if (at(mid) >= level) {
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return hi;
}

function localIsoDate(t: number): string {
  const d = new Date(t);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

/**
 * Builds a usage curve from history: starts at 0 at cycle start, ends at the
 * current value, linearly interpolated in between. The stretch before the
 * first real data point is an estimate (extension not yet installed/running).
 */
export function usageCurve(snap: QuotaSnapshot, history: HistoryPoint[], now: number) {
  const start = cycleStart(new Date(snap.resetDate)).getTime();
  const real = history.filter((p) => p.t > start && p.t <= now).sort((a, b) => a.t - b.t);
  const firstReal = real.length > 0 ? real[0].t : now;
  const pts: HistoryPoint[] = [{ t: start, used: 0 }, ...real, { t: now, used: snap.used }];
  // Usage never decreases within a cycle; guard against noisy data.
  for (let i = 1; i < pts.length; i++) {
    pts[i] = { t: pts[i].t, used: Math.max(pts[i].used, pts[i - 1].used) };
  }
  const at = (t: number): number => {
    if (t <= pts[0].t) {
      return 0;
    }
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      if (t <= b.t) {
        return b.t === a.t ? b.used : a.used + ((b.used - a.used) * (t - a.t)) / (b.t - a.t);
      }
    }
    return pts[pts.length - 1].used;
  };
  return { start, firstReal, at };
}

export function computeMetrics(
  snap: QuotaSnapshot,
  history: HistoryPoint[],
  opts: ForecastOptions,
  now: number = Date.now(),
  streak?: StreakHistory,
): UsageMetrics {
  const { start, firstReal, at } = usageCurve(snap, history, now);
  const resetMs = new Date(snap.resetDate).getTime();

  const totalDays = Math.max(budgetDays(start, resetMs, opts), 1e-6);
  const elapsedDays = budgetDays(start, Math.min(now, resetMs), opts);
  const planPerDay = snap.entitlement / totalDays;
  // Averages are day-granular like the pace: today counts as a full budget day.
  const paceElapsed = paceDays(start, resetMs, now, opts);

  const today = Math.max(0, snap.used - at(Math.max(start, localDayStart(now))));
  const last7Days = Math.max(0, snap.used - at(Math.max(start, now - 7 * DAY)));
  const cycleAverage = snap.used / Math.max(1, paceElapsed);

  const expected = snap.entitlement * Math.min(1, elapsedDays / totalDays);
  const buffer = expected - snap.used;
  const bufferDays = planPerDay > 0 ? buffer / planPerDay : 0;

  const daily: UsageMetrics['daily'] = [];
  for (let d = localDayStart(start); d <= now; d = nextLocalDay(d)) {
    const from = Math.max(d, start);
    const to = Math.min(nextLocalDay(d), now);
    const holiday = holidayAt(d, calendar(opts).holidays);
    daily.push({
      date: localIsoDate(d),
      used: Math.max(0, at(to) - at(from)),
      offDay: !isWorkDay(d, opts),
      estimated: to <= firstReal,
      // Nothing left to spend from the start of this day on.
      exhausted: snap.entitlement > 0 && at(from) >= snap.entitlement - 1e-6,
      ...(holiday ? { holiday } : {}),
    });
  }

  const own = cycleStreak(snap, history, opts, now);
  const streakDays = own.days + (own.reachesStart ? carriedStreak(streak?.previous, start) : 0);

  return {
    today,
    last7Days,
    cycleAverage,
    buffer,
    bufferDays,
    streakDays,
    streakBest: Math.max(streakDays, streak?.best ?? 0),
    streakTier: streakTier(streakDays),
    daily,
    planPerDay,
    demand: estimateDemand(),
  };

  function estimateDemand(): Demand | undefined {
    if (snap.unlimited || snap.entitlement <= 0) {
      return undefined;
    }
    let rate: number | undefined;
    let exhaustedOn: number | undefined;
    if (snap.overageCount > 0) {
      // Paid overage: real usage keeps counting beyond the allowance.
      rate = paceElapsed >= 1 - 1e-9 ? (snap.used + snap.overageCount) / paceElapsed : undefined;
    } else if (snap.remaining <= 0) {
      // Capped at the allowance: use the pace until it ran out.
      exhaustedOn = timeReaching(at, start, now, snap.entitlement - 1e-6);
      const days = exhaustedOn !== undefined ? budgetDays(start, exhaustedOn, opts) : 0;
      rate = days >= 0.5 ? snap.entitlement / days : undefined;
    } else {
      rate = paceElapsed >= 1 - 1e-9 ? snap.used / paceElapsed : undefined;
    }
    if (rate === undefined) {
      return undefined;
    }
    const estimate = Math.max(snap.used, rate * totalDays);
    return {
      estimate,
      overBy: estimate - snap.entitlement,
      exhaustedOn: exhaustedOn !== undefined ? new Date(exhaustedOn).toISOString() : undefined,
    };
  }
}

/**
 * The streak within one cycle: consecutive finished local days (newest
 * first) at whose END the cumulative usage was within the cumulative plan
 * (entitlement × elapsed budget days / budget days of the cycle). Saving
 * early and spending the saved budget later is fine, and so is reaching the
 * limit exactly at the end of the last budget day. Days off without usage
 * are skipped. Days before the first recorded data point (estimated) end the
 * streak, unless nothing had been used by then (known to be within plan).
 *
 * A day is finished once it ended (or the cycle ended): pass the reset as
 * `now` to get the streak at the end of a cycle. reachesStart is true if no
 * day broke the streak back to the cycle start (it may then continue a
 * streak from the previous cycle).
 */
export function cycleStreak(
  snap: QuotaSnapshot,
  history: HistoryPoint[],
  opts: ForecastOptions,
  now: number,
): { days: number; reachesStart: boolean } {
  const resetMs = new Date(snap.resetDate).getTime();
  const { start, firstReal, at } = usageCurve(snap, history, Math.min(now, resetMs));
  const total = Math.max(budgetDays(start, resetMs, opts), 1e-6);
  const eps = 1e-6 * Math.max(1, snap.entitlement);
  const ends: number[] = [];
  for (let d = localDayStart(start); d < resetMs; d = nextLocalDay(d)) {
    const end = Math.min(nextLocalDay(d), resetMs);
    if (end > now) {
      break;
    }
    ends.push(d);
  }
  let days = 0;
  for (let i = ends.length - 1; i >= 0; i--) {
    const d = ends[i];
    const from = Math.max(d, start);
    const to = Math.min(nextLocalDay(d), resetMs);
    const cumulative = at(to);
    if (to <= firstReal && cumulative > eps) {
      return { days, reachesStart: false };
    }
    if (!isWorkDay(d, opts) && cumulative - at(from) <= eps) {
      continue;
    }
    const plan = (snap.entitlement * budgetDays(start, to, opts)) / total;
    if (cumulative > plan + eps) {
      return { days, reachesStart: false };
    }
    days++;
  }
  return { days, reachesStart: true };
}
