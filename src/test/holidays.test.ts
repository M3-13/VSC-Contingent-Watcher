import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addBudgetDays, budgetDays, computeForecast, isWorkDay } from '../core/forecast';
import { austrianHolidays, easterSunday, holidayAt, holidayRegion } from '../core/holidays';
import { computeMetrics } from '../core/metrics';
import { QuotaSnapshot } from '../core/types';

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

function snap(resetDate: string, used: number, now: number): QuotaSnapshot {
  return {
    entitlement: 300,
    used,
    remaining: 300 - used,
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
const NONE = { workDays: MON_FRI, reserve: 0 };

test('Easter Sunday (Gregorian): 2024–2030 and extremes', () => {
  const expected: Record<number, string> = {
    2024: '03-31',
    2025: '04-20',
    2026: '04-05',
    2027: '03-28',
    2028: '04-16',
    2029: '04-01',
    2030: '04-21',
    2000: '04-23',
    1943: '04-25', // latest possible
    2285: '03-22', // earliest possible
    2038: '04-25',
  };
  for (const [y, md] of Object.entries(expected)) {
    const e = easterSunday(Number(y));
    assert.equal(`${String(e.month).padStart(2, '0')}-${String(e.day).padStart(2, '0')}`, md, `Easter ${y}`);
  }
});

test('Austrian public holidays 2026 (no Good Friday since 2019)', () => {
  assert.deepEqual(
    austrianHolidays(2026).map((h) => `${h.date} ${h.id}`),
    [
      '2026-01-01 newYear',
      '2026-01-06 epiphany',
      '2026-04-06 easterMonday',
      '2026-05-01 labourDay',
      '2026-05-14 ascension',
      '2026-05-25 whitMonday',
      '2026-06-04 corpusChristi',
      '2026-08-15 assumption',
      '2026-10-26 nationalDay',
      '2026-11-01 allSaints',
      '2026-12-08 immaculateConception',
      '2026-12-25 christmas',
      '2026-12-26 stStephen',
    ],
  );
  // Easter-based dates in other years.
  const at = (y: number, id: string) => austrianHolidays(y).find((h) => h.id === id)!.date;
  assert.equal(at(2025, 'easterMonday'), '2025-04-21');
  assert.equal(at(2025, 'ascension'), '2025-05-29');
  assert.equal(at(2025, 'whitMonday'), '2025-06-09');
  assert.equal(at(2025, 'corpusChristi'), '2025-06-19');
  assert.equal(at(2027, 'easterMonday'), '2027-03-29');
  assert.equal(at(2027, 'corpusChristi'), '2027-05-27');
  assert.equal(austrianHolidays(2031).length, 13, 'any year');
});

test('holidayAt uses the LOCAL date; region "none" has no holidays', () => {
  for (const tz of ['UTC', 'Europe/Berlin', 'America/Los_Angeles']) {
    withTz(tz, () => {
      assert.equal(holidayAt(new Date(2026, 4, 1, 0, 0).getTime(), 'AT'), 'labourDay', tz);
      assert.equal(holidayAt(new Date(2026, 4, 1, 23, 59).getTime(), 'AT'), 'labourDay', tz);
      assert.equal(holidayAt(new Date(2026, 4, 2, 0, 0).getTime(), 'AT'), undefined, tz);
      assert.equal(holidayAt(new Date(2026, 3, 3, 12).getTime(), 'AT'), undefined, `${tz}: Good Friday is a work day`);
      assert.equal(holidayAt(new Date(2026, 4, 1, 12).getTime(), 'none'), undefined);
      assert.equal(holidayAt(new Date(2026, 4, 1, 12).getTime(), undefined), undefined);
      assert.ok(!isWorkDay(new Date(2026, 11, 8, 12).getTime(), AT), 'Tue 8 Dec is off');
      assert.ok(isWorkDay(new Date(2026, 11, 8, 12).getTime(), NONE));
      assert.ok(isWorkDay(new Date(2026, 11, 8, 12).getTime(), MON_FRI));
    });
  }
  assert.equal(holidayRegion('AT'), 'AT');
  assert.equal(holidayRegion('DE'), 'none');
  assert.equal(holidayRegion(undefined), 'none');
});

test('holidays reduce the budget days: December 2026 (23 → 21) and May 2026 (21 → 18)', () => {
  withTz('UTC', () => {
    const dec1 = Date.UTC(2026, 11, 1);
    const jan1 = Date.UTC(2027, 0, 1);
    assert.equal(budgetDays(dec1, jan1, NONE), 23);
    assert.equal(budgetDays(dec1, jan1, AT), 21, 'Dec 8 (Tue) and Dec 25 (Fri); Dec 26 is a Saturday');
    assert.equal(budgetDays(Date.UTC(2026, 4, 1), Date.UTC(2026, 5, 1), AT), 18, 'May 1, Ascension May 14, Whit Monday May 25');
    // Every day + holidays: holidays are off even when every weekday counts.
    assert.equal(budgetDays(dec1, jan1, { workDays: [], holidays: 'AT' }), 28);

    const f = computeForecast(snap('2027-01-01T00:00:00.000Z', 0, dec1), [], AT, dec1);
    assert.equal(f.daysLeft, 21);
    assert.ok(Math.abs(f.dailyBudget - 300 / 21) < 1e-9);
    assert.equal(computeForecast(snap('2027-01-01T00:00:00.000Z', 0, dec1), [], NONE, dec1).daysLeft, 23);
    // Pace: by the end of Wed 9 Dec, 6 budget days have passed (Dec 8 is off).
    const now = Date.UTC(2026, 11, 9, 12);
    const p = computeForecast(snap('2027-01-01T00:00:00.000Z', 6 * (300 / 21), now), [], AT, now);
    assert.ok(Math.abs(p.paceRatio - 1) < 1e-9, `paceRatio ${p.paceRatio}`);
  });
});

test('holidays: exhaustion dates and added budget days skip them; the chart marks them', () => {
  withTz('UTC', () => {
    // Mon 7 Dec 12:00 + 1 budget day → Wed 9 Dec 12:00 (Tue 8 Dec is off).
    assert.equal(addBudgetDays(Date.UTC(2026, 11, 7, 12), 1, AT).getTime(), Date.UTC(2026, 11, 9, 12));
    assert.equal(addBudgetDays(Date.UTC(2026, 11, 7, 12), 1, NONE).getTime(), Date.UTC(2026, 11, 8, 12));
    const now = Date.UTC(2026, 11, 10, 12);
    const m = computeMetrics(snap('2027-01-01T00:00:00.000Z', 40, now), [{ t: Date.UTC(2026, 11, 1, 1), used: 0 }], AT, now);
    const d8 = m.daily.find((d) => d.date === '2026-12-08')!;
    assert.deepEqual([d8.offDay, d8.holiday], [true, 'immaculateConception']);
    const d9 = m.daily.find((d) => d.date === '2026-12-09')!;
    assert.deepEqual([d9.offDay, d9.holiday], [false, undefined]);
    assert.ok(Math.abs(m.planPerDay - 300 / 21) < 1e-9);
    // Demand counts only budget days: 40 used over 7 budget days (Dec 1–10 without Dec 8, today full) → × 21.
    assert.ok(m.demand && Math.abs(m.demand.estimate - (40 / 7) * 21) < 1e-9, `demand ${m.demand?.estimate}`);
    const f = computeForecast(snap('2027-01-01T00:00:00.000Z', 290, now), [], AT, now);
    assert.ok(f.exhaustionDate);
    assert.equal(holidayAt(f.exhaustionDate!.getTime(), 'AT'), undefined);
  });
});
