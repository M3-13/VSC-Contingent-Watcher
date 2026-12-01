import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ActivityState,
  addActiveTime,
  addUsage,
  attributesUsage,
  buildActivity,
  CommitInfo,
  countsAsActive,
  emptyState,
  IDLE_MS,
  isDefaultBranch,
  isNoteworthyCommit,
  KEEP_DAYS,
  localDate,
  MAX_COMMITS,
  migrate,
  noteCommit,
  recentKey,
  setHead,
  USAGE_WINDOW_MS,
} from '../core/activity';

/** Friday 20 Nov 2026, 10:00 local. */
const T0 = new Date(2026, 10, 20, 10).getTime();
const MIN = 60_000;
const DAY = 86_400_000;
const MAIN = { repo: 'app', branch: 'main' };
const FEAT = { repo: 'app', branch: 'feature/login' };
const ME = 'me@example.com';

/** Local time on the day `offset` days from T0's day. */
const at = (offset: number, hour: number, minute = 0) => new Date(2026, 10, 20 + offset, hour, minute).getTime();

const commit = (hash: string, message: string, o: Partial<CommitInfo> = {}): CommitInfo => ({ hash, message, authorEmail: ME, time: T0, ...o });

/** Works `minutes` on key (in 30 s ticks), starting at t. */
function work(s: ActivityState, key: { repo: string; branch?: string } | undefined, t: number, minutes: number): ActivityState {
  for (let i = 1; i <= minutes * 2; i++) {
    s = addActiveTime(s, key, t + i * 30_000, 30_000);
  }
  return s;
}

// ------------------------------------------------------------------ heartbeat rules

test('heartbeat: only focused ticks with editor activity in the last 5 minutes count', () => {
  assert.equal(IDLE_MS, 5 * MIN);
  assert.ok(countsAsActive(T0, T0 - IDLE_MS, true));
  assert.ok(!countsAsActive(T0, T0 - IDLE_MS - 1, true));
  assert.ok(!countsAsActive(T0, T0, false), 'unfocused window never counts');
});

test('heartbeat: usage is attributed only within 20 minutes of activity', () => {
  assert.equal(USAGE_WINDOW_MS, 20 * MIN);
  assert.ok(attributesUsage(T0, T0 - 20 * MIN));
  assert.ok(!attributesUsage(T0, T0 - 20 * MIN - 1));
});

// ------------------------------------------------------------------ buckets

test('buckets: time per repo + branch + local day', () => {
  let s = work(emptyState(), MAIN, at(0, 9), 30);
  s = work(s, FEAT, at(0, 11), 15);
  s = work(s, MAIN, at(0, 14), 10);
  s = work(s, MAIN, at(1, 9), 5);
  assert.equal(s.buckets.length, 3);
  const main0 = s.buckets.find((b) => b.branch === 'main' && b.day === '2026-11-20')!;
  assert.equal(main0.activeMs, 40 * MIN);
  assert.equal(main0.lastActive, at(0, 14, 10));
  assert.equal(s.buckets.find((b) => b.branch === 'main' && b.day === '2026-11-21')!.activeMs, 5 * MIN);
  assert.equal(s.buckets.find((b) => b.branch === 'feature/login')!.activeMs, 15 * MIN);
  // No workspace, nothing recorded; non-positive time ignored.
  assert.equal(addActiveTime(emptyState(), undefined, T0, 30_000).buckets.length, 0);
  assert.equal(addActiveTime(emptyState(), MAIN, T0, 0).buckets.length, 0);
});

test('usage: goes to the bucket active within the last 20 minutes, else the fallback, else nowhere', () => {
  let s = work(emptyState(), FEAT, at(0, 9), 10); // last active 09:10
  s = addUsage(s, at(0, 9, 25), 3, MAIN); // within 20 min → feature branch, not the fallback
  assert.equal(s.buckets.find((b) => b.branch === 'feature/login')!.used, 3);
  s = addUsage(s, at(0, 9, 40), 2, MAIN); // 30 min later → fallback (current branch, recent editor signal)
  assert.equal(s.buckets.find((b) => b.branch === 'main')!.used, 2);
  const before = s;
  assert.equal(addUsage(s, at(0, 12), 4), before, 'no recent activity, no fallback → not attributed');
  assert.equal(addUsage(s, at(0, 9, 41), 0, MAIN), before, 'only positive amounts');
  assert.equal(addUsage(s, at(0, 9, 41), -2, MAIN), before);
  assert.deepEqual(recentKey(s, at(0, 9, 30)), { repo: 'app', branch: 'feature/login' });
  assert.equal(recentKey(s, at(0, 11)), undefined);
});

test('usage just after midnight goes to the recently active branch on the new day', () => {
  let s = work(emptyState(), FEAT, at(0, 23, 50), 5); // until 23:55
  s = addUsage(s, at(1, 0, 5), 7);
  const b = s.buckets.find((x) => x.day === '2026-11-21')!;
  assert.deepEqual([b.branch, b.used, b.activeMs], ['feature/login', 7, 0]);
});

// ------------------------------------------------------------------ commits

test('commits: latest subjects per branch, newest first, max 3, no duplicates', () => {
  let s = emptyState();
  for (let i = 1; i <= 5; i++) {
    s = noteCommit(s, FEAT, commit(`h${i}`, `Step ${i}\n\nbody`, { time: T0 + i * MIN }), T0 + i * MIN);
  }
  s = noteCommit(s, FEAT, commit('h5', 'Step 5'), T0 + 6 * MIN);
  s = noteCommit(s, MAIN, commit('m1', 'Hotfix'), T0);
  assert.equal(MAX_COMMITS, 3);
  const feat = s.commits.find((c) => c.branch === 'feature/login')!;
  assert.deepEqual(
    feat.commits.map((c) => c.subject),
    ['Step 5', 'Step 4', 'Step 3'],
  );
  assert.equal(s.commits.find((c) => c.branch === 'main')!.commits[0].subject, 'Hotfix');
  assert.equal(noteCommit(s, MAIN, commit('x', '   '), T0), s, 'empty subject ignored');
});

test('commits: only recent HEAD commits by the user are noted (not checkouts of old commits or pulled colleague commits)', () => {
  assert.ok(isNoteworthyCommit(commit('b', 'x'), ME, T0));
  assert.ok(isNoteworthyCommit(commit('b', 'x', { authorEmail: ' Me@Example.COM ' }), ME, T0));
  assert.ok(!isNoteworthyCommit(commit('b', 'x', { authorEmail: 'colleague@example.com' }), ME, T0));
  assert.ok(!isNoteworthyCommit(commit('b', 'x', { time: T0 - 2 * 60 * MIN }), ME, T0));
  assert.ok(isNoteworthyCommit(commit('b', 'x'), undefined, T0), 'unknown email: noted');
});

test('heads: remembered per repository root', () => {
  const s = setHead(emptyState(), '/w/app', 'a');
  assert.equal(setHead(s, '/w/app', 'a'), s);
  assert.deepEqual(setHead(s, '/w/lib', 'x').heads, { '/w/app': 'a', '/w/lib': 'x' });
});

// ------------------------------------------------------------------ view

test('view: today, last 7 days, week by repo → branch; default branches per day with a weekday label', () => {
  let s = emptyState();
  // Mon 16 Nov … Fri 20 Nov (T0 day = Friday).
  s = work(s, MAIN, at(-4, 9), 20); // Mon: main 20 min
  s = work(s, FEAT, at(-4, 10), 40); // Mon: feature 40 min
  s = work(s, FEAT, at(-1, 10), 60); // Thu: feature 60 min
  s = work(s, MAIN, at(0, 9), 30); // Fri: main 30 min
  s = addUsage(s, at(0, 9, 31), 5);
  s = work(s, { repo: 'lib', branch: 'master' }, at(0, 11), 10);
  s = work(s, MAIN, at(-10, 9), 99); // older than a week: not in the week
  s = noteCommit(s, FEAT, commit('f1', 'Add login form', { time: at(-1, 11) }), at(-1, 11));
  s = noteCommit(s, MAIN, commit('m1', 'Fix typo', { time: at(-4, 9, 30) }), at(-4, 9, 30));
  const v = buildActivity(s, at(0, 12), (d) => `WD(${d.slice(8)})`);
  assert.deepEqual(v.today, { activeMinutes: 40, used: 5 });
  assert.deepEqual(
    v.days.map((d) => [d.date, d.activeMinutes, d.used]),
    [
      ['2026-11-14', 0, 0],
      ['2026-11-15', 0, 0],
      ['2026-11-16', 60, 0],
      ['2026-11-17', 0, 0],
      ['2026-11-18', 0, 0],
      ['2026-11-19', 60, 0],
      ['2026-11-20', 40, 5],
    ],
  );
  assert.deepEqual(
    v.week.map((w) => [w.repo, w.label, w.activeMinutes, w.used, w.lastCommits]),
    [
      ['app', 'feature/login', 100, 0, ['Add login form']],
      ['app', 'main · WD(20)', 30, 5, []],
      ['app', 'main · WD(16)', 20, 0, ['Fix typo']],
      ['lib', 'master · WD(20)', 10, 0, []],
    ],
  );
  const feat = v.week[0];
  assert.equal(feat.branch, 'feature/login');
  assert.deepEqual(
    feat.days.map((d) => [d.date, d.activeMinutes]),
    [
      ['2026-11-16', 40],
      ['2026-11-19', 60],
    ],
  );
  assert.ok(Math.abs(feat.share - 100 / 160) < 1e-9);
  assert.ok(Math.abs(v.week.reduce((a, w) => a + w.share, 0) - 1) < 1e-9);
  assert.equal(feat.lastActive, at(-1, 11));
  assert.equal(new Set(v.week.map((w) => w.id)).size, v.week.length, 'unique ids');
  // Default weekday labels are English short names.
  assert.equal(buildActivity(s, at(0, 12)).week[1].label, 'main · Fri');
});

test('view: default branches and no git', () => {
  for (const b of ['main', 'master', 'develop', 'trunk', 'HEAD', undefined]) {
    assert.ok(isDefaultBranch(b), String(b));
  }
  assert.ok(!isDefaultBranch('feature/x'));
  const s = work(emptyState(), { repo: 'notes' }, at(0, 9), 5);
  const v = buildActivity(s, at(0, 10), () => 'Fri');
  assert.deepEqual([v.week[0].label, v.week[0].branch, v.week[0].repo], ['notes · Fri', undefined, 'notes']);
  assert.deepEqual(buildActivity(emptyState(), at(0, 10)).week, []);
  assert.equal(buildActivity(emptyState(), at(0, 10)).days.length, 7);
});

// ------------------------------------------------------------------ migration, cap

test('migration v1: old per-branch/per-day items become buckets by day; details become commits', () => {
  const old = [
    { id: 'app::main::2026-11-19', repo: 'app', branch: 'main', day: '2026-11-19', start: at(-1, 9), end: at(-1, 10), activeMs: 30 * MIN, used: 2 },
    { id: 'app::feature/x', repo: 'app', branch: 'feature/x', detail: 'Add x', start: at(-2, 9), end: T0, activeMs: 10 * MIN, used: 1 },
    { bogus: true },
    null,
  ];
  const s = migrate(old, T0);
  assert.equal(s.version, 3);
  assert.deepEqual(
    s.buckets.map((b) => [b.branch, b.day, b.activeMs, b.used]).sort(),
    [
      ['feature/x', localDate(T0), 10 * MIN, 1],
      ['main', '2026-11-19', 30 * MIN, 2],
    ],
  );
  assert.deepEqual(
    s.commits.map((c) => [c.branch, c.commits.map((x) => x.subject)]),
    [['feature/x', ['Add x']]],
  );
});

test('migration v2: finished, open and manual units become buckets by the day they ended', () => {
  const v2 = {
    version: 2,
    units: [
      { id: 'commit:b', kind: 'commit', repo: 'app', branch: 'main', message: 'Fix login\n\nbody', hash: 'b', start: at(-1, 9), end: at(-1, 11), activeMs: 50 * MIN, used: 3, commits: 1 },
      { id: 'commit:c', kind: 'commit', repo: 'app', branch: 'main', message: 'Second', hash: 'c', start: at(-1, 12), end: at(-1, 13), activeMs: 10 * MIN, used: 1, commits: 1 },
      { id: 'manual:1', kind: 'manual', repo: '', message: 'PROJ-7 Review', start: at(-2, 9), end: at(-2, 10), activeMs: 20 * MIN, used: 0, commits: 0 },
      { id: 'legacy:x', kind: 'legacy', repo: 'app', branch: 'feature/x', day: '2026-11-17', start: 1, end: at(-3, 9), activeMs: MIN, used: 0, commits: 0 },
      { kind: 'commit', end: 'garbage' },
    ],
    open: [{ repo: 'app', branch: 'feature/y', start: at(0, 8), end: at(0, 9), activeMs: 15 * MIN, used: 2 }],
    manual: { name: 'Running', repo: 'app', branch: 'main', start: at(0, 9), end: at(0, 9, 30), activeMs: 5 * MIN, used: 1 },
    heads: { '/w/app': 'c', bad: 5 },
  };
  const s = migrate(v2, T0);
  const get = (branch: string | undefined, day: string) => s.buckets.find((b) => b.branch === branch && b.day === day);
  assert.deepEqual([get('main', '2026-11-19')?.activeMs, get('main', '2026-11-19')?.used], [60 * MIN, 4]);
  assert.equal(get(undefined, '2026-11-18')?.activeMs, 20 * MIN, 'manual task (no repo)');
  assert.equal(get('feature/x', '2026-11-17')?.activeMs, MIN, 'legacy unit keeps its day');
  assert.deepEqual([get('feature/y', '2026-11-20')?.activeMs, get('feature/y', '2026-11-20')?.used], [15 * MIN, 2]);
  assert.deepEqual([get('main', '2026-11-20')?.activeMs, get('main', '2026-11-20')?.used], [5 * MIN, 1], 'running manual task');
  assert.deepEqual(
    s.commits.find((c) => c.branch === 'main')!.commits.map((c) => c.subject),
    ['Second', 'Fix login'],
  );
  assert.deepEqual(s.heads, { '/w/app': 'c' });
  // The migrated state renders.
  assert.ok(buildActivity(s, T0).week.length >= 3);
});

test('migration: current format round-trips; garbage yields an empty state (never throws)', () => {
  let s = work(emptyState(), MAIN, T0, 1);
  s = noteCommit(setHead(s, '/w/app', 'a'), MAIN, commit('b', 'x'), T0);
  assert.deepEqual(migrate(structuredClone(s), T0), s);
  for (const raw of [undefined, null, 'x', 42, { version: 1 }, { version: 2, units: 'x', open: 5 }, { version: 3, buckets: [null, 1], commits: [{ commits: [null] }] }]) {
    assert.deepEqual(migrate(raw, T0), emptyState(), JSON.stringify(raw));
  }
});

test('cap: data older than 120 days is dropped', () => {
  let s = work(emptyState(), MAIN, T0 - (KEEP_DAYS + 5) * DAY, 1);
  s = noteCommit(s, FEAT, commit('old', 'Old', { time: T0 - (KEEP_DAYS + 5) * DAY }), T0 - (KEEP_DAYS + 5) * DAY);
  s = work(s, MAIN, T0, 1);
  assert.deepEqual(
    s.buckets.map((b) => b.day),
    [localDate(T0)],
  );
  assert.deepEqual(s.commits, []);
  assert.equal(migrate({ version: 3, buckets: [{ repo: 'a', day: '2020-01-01', activeMs: 1, used: 0, lastActive: 1 }], commits: [], heads: {} }, T0).buckets.length, 0);
});

test('state updates are immutable', () => {
  const s0 = work(emptyState(), MAIN, T0, 1);
  const frozen = structuredClone(s0);
  addActiveTime(s0, MAIN, T0 + 5 * MIN, 30_000);
  addUsage(s0, T0 + MIN, 1, MAIN);
  noteCommit(s0, MAIN, commit('b', 'x'), T0);
  setHead(s0, '/w', 'a');
  assert.deepEqual(s0, frozen);
});
