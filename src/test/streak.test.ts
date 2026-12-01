import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeMetrics, cycleStreak } from '../core/metrics';
import { carriedStreak, endOfCycleRecord, streakTier } from '../core/streak';
import { HistoryPoint, QuotaSnapshot } from '../core/types';

const H = 3_600_000;
const D = 24 * H;
const TZS = ['UTC', 'Europe/Berlin', 'America/Los_Angeles'];

function withTz<T>(tz: string, fn: () => T): T {
  const prev = process.env.TZ;
  process.env.TZ = tz;
  try {
    return fn();
  } finally {
    if (prev === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = prev;
    }
  }
}

function snap(resetDate: string, used: number, now: number, entitlement = 300): QuotaSnapshot {
  return {
    entitlement,
    used,
    remaining: Math.max(0, entitlement - used),
    unlimited: false,
    overagePermitted: false,
    overageCount: 0,
    resetDate,
    unit: 'requests',
    quotaId: 'premium_interactions',
    fetchedAt: now,
  };
}

const MON_FRI = [1, 2, 3, 4, 5];
const AT = { workDays: MON_FRI, reserve: 0, holidays: 'AT' as const };

/**
 * History with usage as steps at 12:00–13:00 UTC on the given UTC dates
 * (so every tested time zone sees it on the same local date).
 */
function steps(from: number, to: number, perDay: (t: number) => number): HistoryPoint[] {
  const out: HistoryPoint[] = [{ t: from + 60_000, used: 0 }];
  let used = 0;
  for (let d = from; d < to; d += D) {
    out.push({ t: d + 12 * H, used });
    used += perDay(d);
    out.push({ t: d + 13 * H, used });
  }
  return out;
}

const OCT1 = Date.UTC(2026, 9, 1);
const NOV1 = Date.UTC(2026, 10, 1);
const OCT_RESET = '2026-11-01T00:00:00.000Z';
const NOV_RESET = '2026-12-01T00:00:00.000Z';
/** UTC weekday work day without the Austrian holiday Oct 26. */
const octWork = (t: number) => MON_FRI.includes(new Date(t).getUTCDay()) && t !== Date.UTC(2026, 9, 26);
/** In Los Angeles the October cycle starts on Wed 30 Sep, 17:00 local: that sliver is a (within-plan) work day too. */
const octDays = (tz: string) => (tz === 'America/Los_Angeles' ? 22 : 21);

test('streak tiers: 0 none, 1: 1–2, 2: 3–6, 3: 7–13, 4: 14–29, 5: 30+', () => {
  assert.deepEqual(
    [0, 1, 2, 3, 6, 7, 13, 14, 29, 30, 365, NaN, -1].map(streakTier),
    [0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 0, 0],
  );
});

test('streak: saving early and spending the saved budget on the last day keeps it; exactly reaching the limit is fine', () => {
  for (const tz of TZS) {
    withTz(tz, () => {
      // October 2026, Mon–Fri + AT holidays: 21 budget days, 210 → plan 10/day.
      // 5/day for 20 days (100), then 110 on Fri 30 Oct → exactly 210 (then a weekend).
      const lastDay = Date.UTC(2026, 9, 30);
      const per = (t: number) => (!octWork(t) ? 0 : t === lastDay ? 110 : 5);
      const hist = steps(OCT1, NOV1, per);
      const end = cycleStreak(snap(OCT_RESET, 210, NOV1, 210), hist, AT, NOV1);
      assert.deepEqual(end, { days: octDays(tz), reachesStart: true }, tz);
      // One more request on the last day breaks it (on that day).
      const over = steps(OCT1, NOV1, (t) => per(t) + (t === lastDay ? 1 : 0));
      assert.deepEqual(cycleStreak(snap(OCT_RESET, 211, NOV1, 210), over, AT, NOV1), { days: 0, reachesStart: false }, tz);
      // During the cycle: Thu 29 Oct evening, finished days Oct 1 … Oct 28 (19 work days).
      const now = Date.UTC(2026, 9, 29, 20);
      const m = computeMetrics(snap(OCT_RESET, 100, now, 210), hist.filter((p) => p.t <= now), AT, now);
      assert.equal(m.streakDays, octDays(tz) - 2, tz);
    });
  }
});

test('streak: a day over the cumulative plan breaks it; days off without usage are skipped', () => {
  withTz('UTC', () => {
    const now = Date.UTC(2026, 10, 5, 12); // Thu 5 Nov
    // Nov, Mon–Fri: 21 budget days, 210 → 10/day. Nov 1 (Sun) is off.
    const over = steps(NOV1, Date.UTC(2026, 10, 5), (t) => ({ [Date.UTC(2026, 10, 2)]: 15, [Date.UTC(2026, 10, 3)]: 2, [Date.UTC(2026, 10, 4)]: 3 })[t] ?? 0);
    assert.equal(computeMetrics(snap(NOV_RESET, 20, now, 210), over, AT, now).streakDays, 2, 'Nov 2 over plan, Nov 3/4 back within');
    // Usage on a day off counts as a streak day when still within the cumulative plan.
    const sunday = steps(NOV1, Date.UTC(2026, 10, 5), (t) => (t === NOV1 ? 5 : 1));
    assert.deepEqual(cycleStreak(snap(NOV_RESET, 8, now, 210), sunday, AT, now), { days: 3, reachesStart: false }, 'Sun 1 Nov: 5 > plan 0 at its end');
    const later = steps(NOV1, Date.UTC(2026, 10, 5), (t) => (t === Date.UTC(2026, 10, 4) ? 0 : 1));
    assert.deepEqual(cycleStreak(snap(NOV_RESET, 3, now, 210), later, AT, now), { days: 3, reachesStart: false }, 'Sun 1 Nov: 1 > 0');
  });
});

test('streak: estimated days (before the first data point) end it, unless nothing was used yet', () => {
  withTz('UTC', () => {
    const now = Date.UTC(2026, 10, 6, 12);
    const late = [{ t: Date.UTC(2026, 10, 4, 13), used: 25 }];
    const prev = { previous: { resetDate: OCT_RESET, days: 21, unbroken: true }, best: 5 };
    const m = computeMetrics(snap(NOV_RESET, 30, now), late, AT, now, prev);
    assert.equal(m.streakDays, 2, 'Nov 4 and 5; Nov 3 is estimated with usage');
    const zero = [{ t: Date.UTC(2026, 10, 4, 13), used: 0 }];
    assert.equal(computeMetrics(snap(NOV_RESET, 0, now), zero, AT, now, prev).streakDays, 4 + 21, 'known zero → continues the October streak');
  });
});

test('streak continues across months: October record + November streak; best and tier', () => {
  for (const tz of TZS) {
    withTz(tz, () => {
      const oct = steps(OCT1, NOV1, (t) => (octWork(t) ? 10 : 0));
      const own = cycleStreak(snap(OCT_RESET, 210, Date.UTC(2026, 9, 31, 18)), oct, AT, NOV1);
      const n = octDays(tz);
      assert.deepEqual(own, { days: n, reachesStart: true }, tz);
      const rec = endOfCycleRecord(OCT_RESET, own, undefined, OCT1);
      assert.deepEqual(rec, { resetDate: OCT_RESET, days: n, unbroken: true });
      // November: Sun 1 Nov (also a holiday) skipped, Mon 2 … Wed 4 within plan.
      const now = Date.UTC(2026, 10, 5, 20);
      const nov = steps(NOV1, Date.UTC(2026, 10, 5), (t) => (MON_FRI.includes(new Date(t).getUTCDay()) ? 5 : 0));
      const m = computeMetrics(snap(NOV_RESET, 15, now), nov, AT, now, { previous: rec, best: 10 });
      assert.equal(m.streakDays, 3 + n, tz);
      assert.equal(m.streakBest, 3 + n);
      assert.equal(m.streakTier, 4);
      assert.equal(computeMetrics(snap(NOV_RESET, 15, now), nov, AT, now, { previous: rec, best: 40 }).streakBest, 40);
      // Broken in November → no carry.
      const broken = steps(NOV1, Date.UTC(2026, 10, 5), (t) => (t === Date.UTC(2026, 10, 2) ? 50 : 0));
      assert.equal(computeMetrics(snap(NOV_RESET, 50, now), broken, AT, now, { previous: rec }).streakDays, 0, tz);
      // Three months in a row: the November record carries October's streak.
      const novEnd = endOfCycleRecord(NOV_RESET, { days: 20, reachesStart: true }, rec, NOV1);
      assert.deepEqual(novEnd, { resetDate: NOV_RESET, days: 20 + n, unbroken: true });
      assert.equal(endOfCycleRecord(NOV_RESET, { days: 4, reachesStart: false }, rec, NOV1).days, 4);
      assert.equal(endOfCycleRecord(NOV_RESET, { days: 0, reachesStart: false }, rec, NOV1).unbroken, false);
    });
  }
});

test('carried streak only from the directly preceding cycle and only if unbroken', () => {
  const rec = { resetDate: OCT_RESET, days: 12, unbroken: true };
  assert.equal(carriedStreak(rec, NOV1), 12);
  assert.equal(carriedStreak({ ...rec, unbroken: false }, NOV1), 0);
  assert.equal(carriedStreak({ ...rec, resetDate: '2026-10-01T00:00:00.000Z' }, NOV1), 0, 'a month was skipped');
  assert.equal(carriedStreak(undefined, NOV1), 0);
  void D;
});
