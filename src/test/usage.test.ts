import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSessionUsage } from '../btw/chatSessionParse';
import { addRecords, attributeUsage, buildUsageReport, KEEP_DAYS, MAX_RECORDS, UsageRecord, usageDelta, WindowRequest } from '../core/usage';
import { QuotaSnapshot } from '../core/types';

const T0 = Date.UTC(2026, 10, 26, 9, 0);
const MIN = 60_000;

const SECRET = 'my secret prompt about the payroll database and the password hunter2';

function request(text: string, o: Record<string, unknown> = {}) {
  return { message: { text }, response: [{ value: 'Answer: ' + 'x'.repeat(40) }], ...o };
}

const SESSION = {
  version: 3,
  sessionId: 'sess-1',
  requests: [
    request('Refactor the parser so that it handles every file', {
      timestamp: T0,
      modelId: 'copilot/claude-sonnet-4.5',
      result: { timings: { totalElapsed: 90_000 }, details: 'Claude Sonnet 4.5 • 1x', metadata: { toolCallResults: { a: { content: [{ value: 'y'.repeat(500) }] } } } },
    }),
    request(SECRET, { timestamp: T0 + 10 * MIN, modelId: 'copilot/gpt-4.1', result: { details: 'GPT-4.1 • 0x' } }),
    // Cancelled: no details, same model as the first → same display name.
    request('again', { timestamp: T0 + 20 * MIN, modelId: 'copilot/claude-sonnet-4.5', result: {} }),
  ],
};

test('parser: per-request time (start + elapsed), model name, multiplier and size weight (JSON)', () => {
  const s = parseSessionUsage(JSON.stringify(SESSION));
  assert.ok(s);
  assert.equal(s.id, 'sess-1');
  assert.equal(s.title, 'Refactor the parser so that it handles every file');
  assert.equal(s.requests.length, 3);
  const [a, b, c] = s.requests;
  assert.equal(a.time, T0 + 90_000);
  assert.equal(a.model, 'Claude Sonnet 4.5');
  assert.equal(a.multiplier, 1);
  // prompt + response + tool output
  assert.equal(a.weight, 'Refactor the parser so that it handles every file'.length + 'Answer: '.length + 40 + 500);
  assert.equal(b.model, 'GPT-4.1');
  assert.equal(b.multiplier, 0);
  assert.equal(c.model, 'Claude Sonnet 4.5', 'name from another request of the same model');
  assert.equal(c.multiplier, undefined);
  assert.equal(c.time, T0 + 20 * MIN);
});

test('parser: JSONL mutation log, ISO timestamps, model id fallback and long titles', () => {
  const long = 'Please '.repeat(20);
  const lines = [
    { kind: 0, v: { version: 3, sessionId: 'log-1', requests: [], inputState: { selectedModel: { identifier: 'copilot/gpt-5' } } } },
    { kind: 2, k: ['requests'], v: [{ message: { text: long }, timestamp: new Date(T0).toISOString(), response: [] }] },
    { kind: 2, k: ['requests', 0, 'response'], v: [{ value: 'done' }] },
    { kind: 2, k: ['requests'], v: [{ message: { text: 'second' }, response: [], modelId: 'copilot/o4-mini' }] },
  ];
  const s = parseSessionUsage(lines.map((l) => JSON.stringify(l)).join('\n'));
  assert.ok(s);
  assert.equal(s.id, 'log-1');
  assert.equal(s.title!.length, 60);
  assert.ok(s.title!.endsWith('…'));
  assert.equal(s.requests[0].time, T0);
  assert.equal(s.requests[0].model, 'gpt-5', 'session model when the request names none, without the copilot/ prefix');
  assert.equal(s.requests[0].weight, long.length + 4);
  assert.equal(s.requests[1].time, undefined);
  assert.equal(s.requests[1].model, 'o4-mini');
  assert.equal(parseSessionUsage('garbage'), undefined);
});

// ------------------------------------------------------------------ attribution

const wr = (session: string, time: number, weight: number, o: Partial<WindowRequest> = {}): WindowRequest => ({
  session,
  title: `Title ${session}`,
  model: 'GPT-5',
  time,
  weight,
  ...o,
});

test('attribution: splits Δ by size (credits) and by multiplier (requests), only inside the window', () => {
  const reqs = [wr('a', T0 + MIN, 300), wr('b', T0 + 2 * MIN, 100), wr('old', T0 - MIN, 10_000), wr('late', T0 + 30 * MIN, 10_000)];
  const recs = attributeUsage(8, reqs, T0, T0 + 10 * MIN, 'credits');
  assert.deepEqual(
    recs.map((r) => [r.s, r.u]),
    [
      ['a', 6],
      ['b', 2],
    ],
  );
  assert.ok(recs.every((r) => r.n === 'credits' && r.d === '2026-11-26'));
  // Request-based plans: one premium request × multiplier per prompt, size does not matter.
  const byMult = attributeUsage(4, [wr('a', T0 + MIN, 10, { multiplier: 3 }), wr('b', T0 + MIN, 99_999, { multiplier: 1 })], T0, T0 + MIN, 'requests');
  assert.deepEqual(
    byMult.map((r) => [r.s, r.u]),
    [
      ['a', 3],
      ['b', 1],
    ],
  );
  // Free models (0x) get nothing.
  const free = attributeUsage(5, [wr('a', T0 + MIN, 100), wr('free', T0 + MIN, 100, { multiplier: 0 })], T0, T0 + MIN, 'credits');
  assert.deepEqual(free.map((r) => r.s), ['a']);
});

test('attribution: no chat request in the window → one "outside chat" record; no Δ → nothing', () => {
  const recs = attributeUsage(3, [wr('a', T0 - MIN, 100)], T0, T0 + 10 * MIN, 'requests');
  assert.deepEqual(recs, [{ d: '2026-11-26', s: '', u: 3, n: 'requests', a: T0 + 10 * MIN }]);
  assert.deepEqual(attributeUsage(3, [wr('free', T0 + MIN, 100, { multiplier: 0 })], T0, T0 + 10 * MIN, 'requests')[0].s, '');
  assert.deepEqual(attributeUsage(0, [wr('a', T0 + MIN, 100)], T0, T0 + 10 * MIN, 'requests'), []);
});

test('delta: same cycle and unit only, never negative', () => {
  const snap = (used: number, resetDate = '2026-12-01T00:00:00.000Z', unit: 'requests' | 'credits' = 'requests'): QuotaSnapshot => ({
    entitlement: 300,
    used,
    remaining: 300 - used,
    unlimited: false,
    overagePermitted: false,
    overageCount: 0,
    resetDate,
    unit,
    quotaId: 'premium_interactions',
    fetchedAt: T0,
  });
  assert.equal(usageDelta(snap(10), snap(14)), 4);
  assert.equal(usageDelta(undefined, snap(14)), 0);
  assert.equal(usageDelta(snap(10), snap(10)), 0, 'no change');
  assert.equal(usageDelta(snap(200), snap(5, '2027-01-01T00:00:00.000Z')), 0, 'cycle reset');
  assert.equal(usageDelta(snap(200), snap(5)), 0, 'went down');
  assert.equal(usageDelta(snap(10), snap(14, undefined, 'credits')), 0, 'unit switched');
});

// ------------------------------------------------------------------ storage and aggregation

const rec = (d: string, s: string, u: number, a: number, o: Partial<UsageRecord> = {}): UsageRecord => ({ d, s, t: `T ${s}`, m: 'GPT-5', u, n: 'requests', a, ...o });

test('storage: merges same day/session/model, keeps the latest title, drops > 90 days and caps the count', () => {
  const now = Date.UTC(2026, 10, 26, 12);
  const merged = addRecords([rec('2026-11-26', 'a', 1, now - 2 * MIN, { t: 'Old title' })], [rec('2026-11-26', 'a', 2, now, { t: 'New title' })], now);
  assert.deepEqual(merged, [rec('2026-11-26', 'a', 3, now, { t: 'New title' })]);
  const old = addRecords([rec('2026-08-01', 'x', 1, now - 120 * 86_400_000)], [], now);
  assert.deepEqual(old, [], `older than ${KEEP_DAYS} days`);
  const many = Array.from({ length: MAX_RECORDS + 10 }, (_, i) => rec('2026-11-26', `s${i}`, 1, now + i));
  const capped = addRecords([], many, now);
  assert.equal(capped.length, MAX_RECORDS);
  assert.equal(capped[0].s, 's10', 'oldest dropped');
  // Damaged entries are ignored.
  assert.deepEqual(addRecords([{ foo: 1 } as never, rec('bad', 'a', 1, now)], [], now), []);
});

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

for (const tz of ['UTC', 'Europe/Berlin', 'America/Los_Angeles']) {
  test(`aggregation: today / 7 days / month by local date (${tz})`, () =>
    withTz(tz, () => {
      // Local Thu 26 Nov 2026, 12:00.
      const now = new Date(2026, 10, 26, 12).getTime();
      const local = (d: number, h = 10) => new Date(2026, 10, d, h).getTime();
      const added = [
        ...attributeUsage(6, [wr('a', local(26, 9), 1, { model: 'Claude', multiplier: 2 }), wr('b', local(26, 11), 1)], local(26, 8), now, 'requests'),
        // Just before local midnight: yesterday, also in this time zone.
        ...attributeUsage(3, [wr('a', local(25, 23) + 59 * MIN, 1)], local(25, 22), local(26, 0), 'requests'),
        ...attributeUsage(2, [], local(26, 8), local(26, 9), 'requests'),
        ...attributeUsage(5, [wr('c', local(20), 1)], local(19), local(21), 'requests'),
        ...attributeUsage(7, [wr('d', local(2), 1)], local(1), local(3), 'requests'),
        // Other unit: not mixed in.
        ...attributeUsage(99, [wr('e', local(26, 9), 1)], local(26, 8), now, 'credits'),
      ];
      const r = buildUsageReport(addRecords([], added, now), now, 'requests');
      // Today: a (Claude) 4, b 2, outside 2.
      assert.equal(r.today.total, 8);
      assert.equal(r.today.unattributed, 2);
      assert.deepEqual(
        r.today.sessions.map((s) => [s.id, s.used, s.models, s.title]),
        [
          ['a', 4, ['Claude'], 'Title a'],
          ['b', 2, ['GPT-5'], 'Title b'],
        ],
      );
      assert.equal(r.today.sessions[0].share, 0.5);
      assert.deepEqual(
        r.today.models.map((m) => [m.model, m.used]),
        [
          ['Claude', 4],
          ['GPT-5', 2],
        ],
      );
      // 7 days (20–26 Nov): + a 3 yesterday (GPT-5), + c 5.
      assert.equal(r.week.total, 16);
      assert.deepEqual(
        r.week.sessions.map((s) => [s.id, s.used, s.models]),
        [
          ['a', 7, ['Claude', 'GPT-5']],
          ['c', 5, ['GPT-5']],
          ['b', 2, ['GPT-5']],
        ],
      );
      // Month: + d 7 on 2 Nov.
      assert.equal(r.month.total, 23);
      assert.equal(r.month.sessionCount, 4);
    }));
}

test('aggregation: at most 15 sessions, sessionCount tells how many there are', () => {
  const now = Date.UTC(2026, 10, 26, 12);
  const recs = Array.from({ length: 20 }, (_, i) => rec('2026-11-26', `s${i}`, i + 1, now - i));
  const r = withTz('UTC', () => buildUsageReport(recs, now, 'requests'));
  assert.equal(r.today.sessions.length, 15);
  assert.equal(r.today.sessionCount, 20);
  assert.equal(r.today.sessions[0].id, 's19');
});

test('privacy: stored records contain no prompt or response text, titles are short', () => {
  // The title is the first prompt, cut to 60 characters (the secret's tail is beyond that).
  const s = parseSessionUsage(JSON.stringify({ ...SESSION, requests: [request(SECRET + ' '.repeat(3) + 'z'.repeat(200), { timestamp: T0 })] }));
  assert.ok(s);
  const reqs = s.requests.map((r) => ({ session: s.id!, title: s.title, model: r.model, time: r.time!, weight: r.weight, multiplier: r.multiplier }));
  // A second request in the same session (its prompt must not appear at all).
  const s2 = parseSessionUsage(JSON.stringify(SESSION))!;
  s2.requests.forEach((r) => reqs.push({ session: 'sess-2', title: s2.title, model: r.model, time: r.time!, weight: r.weight, multiplier: r.multiplier }));
  const stored = JSON.stringify(addRecords([], attributeUsage(10, reqs, T0 - 1, T0 + 60 * MIN, 'credits'), T0));
  assert.ok(!stored.includes('hunter2'), stored);
  assert.ok(!stored.includes('Answer:'), stored);
  assert.ok(!stored.includes('yyyy'), stored);
  for (const r of JSON.parse(stored) as UsageRecord[]) {
    assert.deepEqual(Object.keys(r).filter((k) => !['a', 'd', 'm', 'n', 's', 't', 'u'].includes(k)), []);
    assert.ok(r.t!.length <= 60);
  }
});
