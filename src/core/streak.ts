import { cycleKey } from './thresholds';

/** The streak at the end of an archived cycle (persisted, continues into the next cycle). */
export interface StreakRecord {
  /** Reset date (ISO) that ended the cycle. */
  resetDate: string;
  /** Streak at the cycle's end, incl. what it carried over from earlier cycles. */
  days: number;
  /** The streak was still alive at the cycle's end (not broken on its last days). */
  unbroken: boolean;
}

/** Persisted streak data passed to the metrics. */
export interface StreakHistory {
  /** Streak at the end of the previous cycle, if archived. */
  previous?: StreakRecord;
  /** Longest streak so far. */
  best?: number;
}

/**
 * Streak carried over from the previous cycle: only if that cycle ended
 * exactly where the current one starts and its streak was still alive.
 */
export function carriedStreak(previous: StreakRecord | undefined, cycleStartMs: number): number {
  if (!previous || !previous.unbroken || !(previous.days > 0)) {
    return 0;
  }
  return cycleKey(previous.resetDate) === cycleKey(new Date(cycleStartMs).toISOString()) ? Math.floor(previous.days) : 0;
}

/** Level of the evolving streak symbol: 0 none, 1: 1–2, 2: 3–6, 3: 7–13, 4: 14–29, 5: 30+ days. */
export function streakTier(days: number): number {
  if (!(days >= 1)) {
    return 0;
  }
  if (days < 3) {
    return 1;
  }
  if (days < 7) {
    return 2;
  }
  if (days < 14) {
    return 3;
  }
  return days < 30 ? 4 : 5;
}

/**
 * The record for a cycle that just ended: its own streak at the end plus,
 * if it reached back to the cycle start, the carried streak.
 */
export function endOfCycleRecord(
  resetDate: string,
  own: { days: number; reachesStart: boolean },
  previous: StreakRecord | undefined,
  cycleStartMs: number,
): StreakRecord {
  const carried = own.reachesStart ? carriedStreak(previous, cycleStartMs) : 0;
  return { resetDate, days: own.days + carried, unbroken: own.days > 0 || (own.reachesStart && (previous?.unbroken ?? true)) };
}
