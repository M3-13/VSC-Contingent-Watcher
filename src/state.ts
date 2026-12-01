import * as vscode from 'vscode';
import { localDate } from './core/activity';
import { addCycle, CycleSummary, summarizeCycle } from './core/cycles';
import { compact } from './core/history';
import { cycleStart } from './core/forecast';
import { cycleStreak } from './core/metrics';
import { endOfCycleRecord, StreakHistory, StreakRecord } from './core/streak';
import { cycleKey } from './core/thresholds';
import { ForecastOptions, HistoryPoint, QuotaSnapshot } from './core/types';

const K_HISTORY = 'history';
const K_LAST = 'lastSnapshot';
const K_NOTIFIED = 'notified';
const K_SNOOZE = 'snoozeUntil';
const K_PACE_DAY = 'paceWarnedDay';
const K_CYCLES = 'cycles';
const K_SURPLUS = 'surplusNotified';
const K_STREAK = 'streak';
const K_STREAK_BEST = 'streakBest';

interface NotifiedState {
  cycle: string;
  thresholds: number[];
}

/** Persists history and notification state in globalState (synced off). */
export class State {
  constructor(private readonly mem: vscode.Memento) {}

  get last(): QuotaSnapshot | undefined {
    return this.mem.get<QuotaSnapshot>(K_LAST);
  }

  get history(): HistoryPoint[] {
    return this.mem.get<HistoryPoint[]>(K_HISTORY, []);
  }

  /**
   * Stores the snapshot; clears history when a new cycle has started. `opts`
   * (work days, holidays) are used for the archived cycle's summary and its
   * streak at the end of the cycle.
   */
  async record(snap: QuotaSnapshot, opts: ForecastOptions = { workDays: [], reserve: 0 }): Promise<void> {
    const prev = this.last;
    let history = this.history;
    const newCycle = prev && (cycleKey(prev.resetDate) !== cycleKey(snap.resetDate) || snap.used < prev.used);
    if (newCycle && prev) {
      // Archive the finished cycle before its history is dropped.
      const summary = summarizeCycle(prev, history, { workDays: [], reserve: 0 }, prev.fetchedAt);
      await this.mem.update(K_CYCLES, addCycle(this.cycles, summary));
      await this.archiveStreak(prev, history, opts, snap.fetchedAt);
      history = [];
    }
    const lastPt = history[history.length - 1];
    // Only store a point if usage changed or an hour passed: keeps state small.
    if (!lastPt || lastPt.used !== snap.used || snap.fetchedAt - lastPt.t > 3_600_000) {
      history.push({ t: snap.fetchedAt, used: snap.used });
    }
    history = compact(history, snap.fetchedAt);
    await this.mem.update(K_HISTORY, history);
    await this.mem.update(K_LAST, snap);
  }

  /** The streak at the end of the cycle that `prev` belongs to (continues into the next cycle). */
  private async archiveStreak(prev: QuotaSnapshot, history: HistoryPoint[], opts: ForecastOptions, now: number): Promise<void> {
    try {
      const resetMs = new Date(prev.resetDate).getTime();
      if (!Number.isFinite(resetMs) || prev.unlimited) {
        return;
      }
      const startMs = cycleStart(new Date(prev.resetDate)).getTime();
      const stored = this.streak.previous;
      // The streak record of the cycle before (ending where prev's cycle started).
      const before = stored && cycleKey(stored.resetDate) !== cycleKey(prev.resetDate) ? stored : undefined;
      // Normally the cycle is over (now >= reset): every day of it is finished.
      const own = cycleStreak(prev, history, opts, Math.min(resetMs, now));
      const rec = endOfCycleRecord(prev.resetDate, own, before, startMs);
      await this.mem.update(K_STREAK, rec);
      await this.noteStreak(rec.days);
    } catch {
      // Never let the streak break recording.
    }
  }

  /** Persisted streak data: the record of the last archived cycle and the best streak. */
  get streak(): StreakHistory {
    const p = this.mem.get<StreakRecord>(K_STREAK);
    const previous =
      p && typeof p === 'object' && typeof p.resetDate === 'string' && Number.isFinite(p.days) ? { ...p, unbroken: p.unbroken !== false } : undefined;
    const best = this.mem.get<number>(K_STREAK_BEST, 0);
    return { previous, best: Number.isFinite(best) ? best : 0 };
  }

  /** Remembers a new best streak. */
  async noteStreak(days: number): Promise<void> {
    if (Number.isFinite(days) && days > (this.streak.best ?? 0)) {
      await this.mem.update(K_STREAK_BEST, Math.floor(days));
    }
  }

  get cycles(): CycleSummary[] {
    return this.mem.get<CycleSummary[]>(K_CYCLES, []);
  }

  surplusNotified(resetDate: string): boolean {
    return this.mem.get<string>(K_SURPLUS) === cycleKey(resetDate);
  }

  async markSurplusNotified(resetDate: string): Promise<void> {
    await this.mem.update(K_SURPLUS, cycleKey(resetDate));
  }

  notifiedThresholds(resetDate: string): number[] {
    const s = this.mem.get<NotifiedState>(K_NOTIFIED);
    return s && s.cycle === cycleKey(resetDate) ? s.thresholds : [];
  }

  async markNotified(resetDate: string, threshold: number, all: number[]): Promise<void> {
    // Mark the crossed threshold and every lower one, so we never spam.
    const prev = this.notifiedThresholds(resetDate);
    const merged = [...new Set([...prev, ...all.filter((t) => t <= threshold)])];
    await this.mem.update(K_NOTIFIED, { cycle: cycleKey(resetDate), thresholds: merged });
  }

  get snoozedUntil(): number | undefined {
    const t = this.mem.get<number>(K_SNOOZE, 0);
    return t > Date.now() ? t : undefined;
  }

  async unsnooze(): Promise<void> {
    await this.mem.update(K_SNOOZE, 0);
  }

  get snoozed(): boolean {
    return Date.now() < this.mem.get<number>(K_SNOOZE, 0);
  }

  async snooze(hours: number): Promise<void> {
    await this.mem.update(K_SNOOZE, Date.now() + hours * 3_600_000);
  }

  // "Today" is the user's local day (not the UTC date), so the pace warning
  // appears at most once per local day in every time zone.
  paceWarnedToday(): boolean {
    return this.mem.get<string>(K_PACE_DAY) === localDate(Date.now());
  }

  async markPaceWarned(): Promise<void> {
    await this.mem.update(K_PACE_DAY, localDate(Date.now()));
  }
}
