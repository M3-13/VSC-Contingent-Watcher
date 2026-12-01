/**
 * QA: extension-level tests. Loads out/extension.js against a fake `vscode`
 * (see qa-vscode-mock.ts), stubs fetch with realistic copilot_internal/user
 * answers and checks status bar, notifications, commands, the dashboard
 * model and every dashboard setting/command.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { test, TestContext } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BODIES, createFakeVscode, FakeEnv, fakeChatModel, fakeContext, fakeWebviewView, json, loadExtension, ROOT, stubFetch } from './qa-vscode-mock';

const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
/** Thursday 26 Nov 2026, 12:00 UTC. */
const NOW = Date.UTC(2026, 10, 26, 12);
const D = 86_400_000;

interface Boot {
  env: FakeEnv;
  ctx: ReturnType<typeof fakeContext>;
  fetchCalls: { url: string; init: any }[];
  item(): any;
  refresh(): Promise<void>;
  dashboard(): { view: any; model(): any; send(m: any): Promise<void> };
  setBody(h: (url: string) => Response | Promise<Response>): void;
  done(): void;
}

const mocked = new WeakSet<TestContext>();
const tick = () => new Promise<void>((r) => setImmediate(r));

/** Waits until the status bar left the loading state and the event loop is quiet. */
async function settle(env: FakeEnv): Promise<void> {
  for (let i = 0; i < 200; i++) {
    await tick();
    const item = env.statusItems.filter((x) => !x.disposed).at(-1);
    if (item && !String(item.text).includes('sync~spin') && i > 10) {
      return;
    }
  }
}

async function boot(
  t: TestContext,
  o: {
    locale?: string;
    config?: Record<string, any>;
    handler?: (url: string) => Response | Promise<Response>;
    now?: number;
    globalState?: Record<string, any>;
    noSession?: boolean;
    secrets?: Record<string, string>;
    extensions?: Record<string, any>;
    activeEditor?: any;
    /** Copilot chat model families vscode.lm offers (fake models answering "ok"). */
    models?: string[];
    /** Don't wait for the first refresh (e.g. a fetch that never answers). */
    noWait?: boolean;
  } = {},
): Promise<Boot> {
  if (!mocked.has(t)) {
    t.mock.timers.enable({ apis: ['Date'], now: o.now ?? NOW });
    mocked.add(t);
  } else {
    t.mock.timers.setTime(o.now ?? NOW);
  }
  const env = createFakeVscode(o.locale ?? 'en');
  for (const [k, v] of Object.entries(o.config ?? {})) {
    env.config.set(k, v);
  }
  if (o.noSession) {
    env.session = undefined;
  }
  for (const [k, v] of Object.entries(o.extensions ?? {})) {
    env.extensions.set(k, v);
  }
  env.vscode.window.activeTextEditor = o.activeEditor;
  env.lmModels = (o.models ?? []).map((f) => fakeChatModel(env, f));
  for (const [k, v] of Object.entries(o.secrets ?? {})) {
    env.secrets.set(k, v);
  }
  let handler = o.handler ?? (() => json(BODIES.requests(120)));
  const stub = stubFetch((u) => handler(u));
  const ext = loadExtension(env);
  const ctx = fakeContext(env);
  for (const [k, v] of Object.entries(o.globalState ?? {})) {
    await ctx.globalState.update(k, v);
  }
  ext.activate(ctx);
  if (!o.noWait) {
    // Wait for the automatic first refresh (start()) to settle.
    await settle(env);
  }
  await tick();
  let view: any;
  const b: Boot = {
    env,
    ctx,
    fetchCalls: stub.calls,
    item: () => env.statusItems.filter((i) => !i.disposed).at(-1),
    refresh: async () => {
      await env.commands.get('contingentWatcher.refresh')!();
      await tick();
    },
    dashboard: () => {
      if (!view) {
        view = fakeWebviewView();
        env.viewProviders.get('contingentWatcher.dashboard').resolveWebviewView(view, {}, {});
        view.webview.send({ type: 'ready' });
      }
      return {
        view,
        model: () => view.webview.posted.filter((m: any) => m.type === 'model').at(-1)?.model,
        send: async (m: any) => {
          view.webview.send(m);
          for (let i = 0; i < 5; i++) {
            await tick();
          }
        },
      };
    },
    setBody: (h) => (handler = h),
    done: () => {
      for (const d of ctx.subscriptions) {
        d.dispose();
      }
      stub.restore();
    },
  };
  t.after(() => b.done());
  return b;
}

const cfg = (b: Boot, key: string) => b.env.config.get(`contingentWatcher.${key}`);

// ------------------------------------------------------------------ status bar

test('status bar: remaining / used / percent / dailyBudget for Mon–Fri and Mon/Tue/Thu', async (t) => {
  const cases: [Record<string, any>, string][] = [
    [{}, '$(contingent-level-2) 120'],
    [{ 'contingentWatcher.statusBar.display': 'used' }, '$(contingent-level-2) 180/300'],
    [{ 'contingentWatcher.statusBar.display': 'percent' }, '$(contingent-level-2) 60%'],
    // Thu 12:00 → Thu ½ + Fri + Mon 30 = 2.5 days → 120 / 2.5 = 48.
    [{ 'contingentWatcher.statusBar.display': 'dailyBudget' }, '$(contingent-level-2) 48/day'],
    // Mon/Tue/Thu → Thu ½ + Mon 30 = 1.5 days → 80.
    [{ 'contingentWatcher.statusBar.display': 'dailyBudget', 'contingentWatcher.budget.workDays': ['mon', 'tue', 'thu'] }, '$(contingent-level-2) 80/day'],
    // Sat only: nothing but Sat 28 → 120/1.
    [{ 'contingentWatcher.statusBar.display': 'dailyBudget', 'contingentWatcher.budget.workDays': ['sat'] }, '$(contingent-level-2) 120/day'],
    // All 7 days: 4.5 days → 26.7.
    [{ 'contingentWatcher.statusBar.display': 'dailyBudget', 'contingentWatcher.budget.workDays': ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] }, '$(contingent-level-2) 26.7/day'],
    // Legacy countWeekends fallback.
    [{ 'contingentWatcher.statusBar.display': 'dailyBudget', 'contingentWatcher.budget.countWeekends': true }, '$(contingent-level-2) 26.7/day'],
    // Reserve 50 → (120-50)/2.5 = 28.
    [{ 'contingentWatcher.statusBar.display': 'dailyBudget', 'contingentWatcher.budget.reserve': 50 }, '$(contingent-level-2) 28/day'],
    [{ 'contingentWatcher.statusBar.icon': 'battery' }, '$(contingent-battery-2) 120'],
    [{ 'contingentWatcher.statusBar.icon': 'ring' }, '$(contingent-ring-2) 120'],
    [{ 'contingentWatcher.statusBar.icon': 'bars' }, '$(contingent-bars-2) 120'],
    [{ 'contingentWatcher.statusBar.icon': 'none' }, '120'],
  ];
  for (const [config, expected] of cases) {
    await t.test(JSON.stringify(config), async (t2) => {
      const b = await boot(t2, { config });
      assert.equal(b.item().text, expected);
      assert.equal(b.item().command, 'contingentWatcher.showDetails');
      assert.equal(b.item().backgroundColor, undefined, 'on track: no warning background');
      const tip = b.item().tooltip.value as string;
      assert.match(tip, /Remaining: \*\*120\*\* \/ 300 requests/);
      assert.match(tip, /On track/);
      assert.match(tip, /Resets on/);
      if (config['contingentWatcher.budget.reserve']) {
        assert.match(tip, /Reserve: 50/);
      }
    });
  }
});

test('status bar: alignment, colours and warning backgrounds', async (t) => {
  const b = await boot(t, { config: { 'contingentWatcher.statusBar.alignment': 'left', 'contingentWatcher.statusBar.color': 'teal' } });
  assert.equal(b.item().alignment, 1, 'left');
  assert.equal(b.item().color, '#14b8a6');
  // Change alignment at runtime: item is recreated on the right.
  await b.env.vscode.workspace.getConfiguration('contingentWatcher').update('statusBar.alignment', 'right', 1);
  assert.equal(b.item().alignment, 2);
  assert.equal(b.env.statusItems.filter((i) => !i.disposed).length, 1, 'old item disposed');
  await b.env.vscode.workspace.getConfiguration('contingentWatcher').update('statusBar.color', '#f80', 1);
  assert.equal(b.item().color, '#f80');
  await b.env.vscode.workspace.getConfiguration('contingentWatcher').update('statusBar.color', 'not-a-colour', 1);
  assert.equal(b.item().color, undefined);

  // Exhausted → error background with default colour; none with a custom colour.
  b.setBody(() => json(BODIES.requests(0)));
  await b.refresh();
  assert.equal(b.item().text, '$(contingent-level-0) 0');
  assert.equal(b.item().backgroundColor?.id, 'statusBarItem.errorBackground');
  assert.match(b.item().tooltip.value, /Allowance used up/);
  await b.env.vscode.workspace.getConfiguration('contingentWatcher').update('statusBar.color', 'pink', 1);
  assert.equal(b.item().backgroundColor, undefined);
  assert.equal(b.item().color, '#ec4899');
});

test('status bar: credits account shows credits, unit=requests switches back', async (t) => {
  const b = await boot(t, { handler: () => json(BODIES.credits(1300)) });
  assert.equal(b.item().text, '$(contingent-level-2) 1,300');
  const tip = b.item().tooltip.value as string;
  assert.match(tip, /Remaining: \*\*1,300\*\* \/ 3,900 credits/);
  assert.match(tip, /Daily budget: \*\*520\*\* credits/);
  assert.doesNotMatch(tip, /requests/);
  await b.env.vscode.workspace.getConfiguration('contingentWatcher').update('unit', 'requests', 1);
  await b.refresh();
  assert.equal(b.item().text, '$(contingent-level-2) 120');
  assert.match(b.item().tooltip.value, /\/ 300 requests/);
});

test('status bar: unlimited, 401, 403, 404, 500, network error, garbage, no session', async (t) => {
  await t.test('unlimited', async (t2) => {
    const b = await boot(t2, { handler: () => json(BODIES.unlimited()) });
    assert.equal(b.item().text, '$(contingent-level-4) ∞');
    assert.match(String(b.item().tooltip), /Unlimited/);
  });
  await t.test('401 → signed out', async (t2) => {
    const b = await boot(t2, { handler: () => json({ message: 'Bad credentials' }, 401) });
    assert.equal(b.item().text, '$(contingent-level-4) $(account)');
    assert.equal(b.item().command, 'contingentWatcher.signIn');
    assert.match(b.item().tooltip.value, /Sign in with GitHub to see/);
  });
  await t.test('403 → SSO hint', async (t2) => {
    const b = await boot(t2, { handler: () => json({ message: 'Resource protected by organization SAML enforcement' }, 403) });
    assert.equal(b.item().text, '$(contingent-level-4) —');
    assert.match(b.item().tooltip.value, /403/);
  });
  await t.test('404 → no Copilot', async (t2) => {
    const b = await boot(t2, { handler: () => json({ message: 'Not Found' }, 404) });
    assert.equal(b.item().text, '$(contingent-level-4) —');
    assert.match(b.item().tooltip.value, /No metered Copilot quota/);
  });
  await t.test('500 → error', async (t2) => {
    const b = await boot(t2, { handler: () => json({}, 500) });
    assert.equal(b.item().text, '$(contingent-level-4) $(warning)');
    assert.match(String(b.item().tooltip), /HTTP 500/);
  });
  await t.test('network error → error, then cached data marked stale', async (t2) => {
    const b = await boot(t2, {
      handler: () => {
        throw new TypeError('fetch failed');
      },
    });
    assert.equal(b.item().text, '$(contingent-level-4) $(warning)');
    assert.match(String(b.item().tooltip), /fetch failed/);
    // With a cached snapshot the last values stay visible with a history marker.
    b.setBody(() => json(BODIES.requests(120)));
    await b.refresh();
    b.setBody(() => {
      throw new TypeError('fetch failed');
    });
    await b.refresh();
    assert.equal(b.item().text, '$(contingent-level-2) 120 $(history)');
    assert.match(b.item().tooltip.value, /Offline/);
    const m = b.dashboard().model();
    assert.equal(m.state, 'ok');
    assert.equal(m.stale, true);
    assert.equal(m.errorMessage, 'fetch failed');
  });
  await t.test('garbage body → error, no crash', async (t2) => {
    const b = await boot(t2, { handler: () => new Response('<html>rate limited</html>', { status: 200 }) });
    assert.equal(b.item().text, '$(contingent-level-4) $(warning)');
    const b2 = await boot(t2, { handler: () => json({ quota_snapshots: 'nope' }) });
    assert.equal(b2.item().text, '$(contingent-level-4) —', 'no metered quota');
    const b3 = await boot(t2, { handler: () => json(null) });
    assert.equal(b3.item().text, '$(contingent-level-4) —');
  });
  await t.test('no GitHub session → signed out, no request sent', async (t2) => {
    const b = await boot(t2, { noSession: true });
    assert.equal(b.item().text, '$(contingent-level-4) $(account)');
    assert.equal(b.fetchCalls.length, 0);
    assert.ok(b.env.sessionRequests.every((r) => r.opts?.silent), 'no interactive sign-in on startup');
  });
  await t.test('cached snapshot is shown immediately on startup', async (t2) => {
    const last = {
      entitlement: 300, used: 30, remaining: 270, unlimited: false, overagePermitted: false, overageCount: 0,
      resetDate: '2026-12-01T00:00:00.000Z', unit: 'requests', quotaId: 'premium_interactions', fetchedAt: NOW - 3600_000,
    };
    const b = await boot(t2, { globalState: { lastSnapshot: last }, handler: () => new Promise<Response>(() => undefined), noWait: true });
    assert.equal(b.item().text, '$(contingent-level-4) 270');
  });
});

test('request: token header, endpoint, enterprise host and apiUrl override', async (t) => {
  const b = await boot(t);
  assert.equal(b.fetchCalls[0].url, 'https://api.github.com/copilot_internal/user');
  assert.equal(b.fetchCalls[0].init.headers.Authorization, 'token gho_test');
  assert.ok(!b.env.logs.some((l) => l.includes('gho_test')), 'token never logged');
  const b2 = await boot(t, { config: { 'github-enterprise.uri': 'https://acme.ghe.com' } });
  assert.equal(b2.fetchCalls[0].url, 'https://api.acme.ghe.com/copilot_internal/user');
  const b3 = await boot(t, { config: { 'contingentWatcher.auth.apiUrl': 'https://api.example.com/' } });
  assert.equal(b3.fetchCalls[0].url, 'https://api.example.com/copilot_internal/user');
});

// ------------------------------------------------------------------ notifications

test('notifications: once per threshold, highest crossed only, snooze respected', async (t) => {
  // Wed 18 Nov (not in the surplus window).
  const b = await boot(t, { handler: () => json(BODIES.requests(120)), now: Date.UTC(2026, 10, 18, 12) });
  // 60 % used → 50 % notification.
  assert.equal(b.env.notifications.length, 1, JSON.stringify(b.env.notifications));
  assert.equal(b.env.notifications[0].level, 'info');
  assert.match(b.env.notifications[0].message, /50% of your allowance used — 120 requests left, about 14.1 per day/);
  assert.deepEqual(b.env.notifications[0].items, ['Saving tips', 'Details', 'Snooze 24h']);
  await b.refresh();
  assert.equal(b.env.notifications.length, 1, 'not again');
  // Jump to 95 % → only the 90 % warning, 75 % is skipped.
  b.setBody(() => json(BODIES.requests(15)));
  await b.refresh();
  assert.equal(b.env.notifications.length, 2);
  assert.equal(b.env.notifications[1].level, 'warning');
  assert.match(b.env.notifications[1].message, /90%/);
  // Snooze, then 100 % → nothing.
  await b.env.commands.get('contingentWatcher.snooze')!();
  assert.deepEqual(b.env.statusMessages, ['Copilot quota warnings snoozed for 24h']);
  b.setBody(() => json(BODIES.requests(0)));
  await b.refresh();
  assert.equal(b.env.notifications.length, 2, 'snoozed');
  // Unsnooze via dashboard → 100 % message.
  const dash = b.dashboard();
  await dash.send({ type: 'command', command: 'unsnooze' });
  await b.refresh();
  assert.equal(b.env.notifications.length, 3);
  assert.match(b.env.notifications[2].message, /allowance used up/i);
});

test('notifications: "Snooze 24h" answer snoozes; warnings.enabled=false silences', async (t) => {
  const b = await boot(t, { handler: () => json(BODIES.requests(120)) });
  b.env.notificationAnswer = () => 'Snooze 24h';
  b.setBody(() => json(BODIES.requests(60)));
  await b.refresh();
  assert.equal(b.env.notifications.length, 2);
  const until = b.dashboard().model().settings.snoozedUntil;
  assert.equal(until, NOW + 24 * 3600_000);
  const b2 = await boot(t, { config: { 'contingentWatcher.warnings.enabled': false } });
  assert.equal(b2.env.notifications.length, 0);
  // "Saving tips" opens the dashboard.
  const b3 = await boot(t, { handler: () => json(BODIES.requests(299)) });
  b3.env.notificationAnswer = () => 'Saving tips';
  b3.setBody(() => json(BODIES.requests(120)));
  await b3.refresh();
  assert.ok(b3.env.executed.some((e) => e.id === 'contingentWatcher.showTips'));
  assert.ok(b3.env.executed.some((e) => e.id === 'contingentWatcher.dashboard.focus'));
});

test('notifications: surplus hint once per cycle in the last week; off switch works', async (t) => {
  // Thu 26 Nov, only 30 of 300 used → most will expire.
  const b = await boot(t, { handler: () => json(BODIES.requests(270)) });
  assert.equal(b.env.notifications.length, 1);
  assert.match(b.env.notifications[0].message, /About \d+ requests will expire unused on/);
  const m = b.dashboard().model();
  assert.ok(m.surplus && m.surplus.expectedUnused > 200);
  await b.refresh();
  assert.equal(b.env.notifications.length, 1, 'once per cycle');
  const b2 = await boot(t, { handler: () => json(BODIES.requests(270)), config: { 'contingentWatcher.warnings.surplusHint': false } });
  assert.equal(b2.env.notifications.length, 0);
  assert.equal(b2.dashboard().model().surplus, undefined);
  // Mid-month: no hint.
  const b3 = await boot(t, { handler: () => json(BODIES.requests(270)), now: Date.UTC(2026, 10, 10, 12) });
  assert.equal(b3.env.notifications.length, 0);
});

test('notifications: pace warning when the allowance runs out early (once a day)', async (t) => {
  // 10 Nov, 200 of 300 used after 7 work days → empty long before reset.
  const now = Date.UTC(2026, 10, 10, 12);
  const history = [
    { t: now - 3 * D, used: 120 },
    { t: now - 1 * D, used: 170 },
  ];
  const b = await boot(t, {
    now,
    handler: () => json(BODIES.requests(100)),
    globalState: { history, notified: { cycle: '2026-12-01', thresholds: [50] } },
  });
  assert.equal(b.item().backgroundColor?.id, 'statusBarItem.errorBackground');
  assert.match(b.item().tooltip.value, /At this pace empty on/);
  assert.equal(b.env.notifications.length, 1);
  assert.match(b.env.notifications[0].message, /at your current pace the allowance runs out on/);
  await b.refresh();
  assert.equal(b.env.notifications.length, 1, 'once a day');
  const m = b.dashboard().model();
  assert.equal(m.forecast.status, 'critical');
  assert.equal(m.forecast.statusLabel, 'Will run out before reset');
});

// ------------------------------------------------------------------ commands

test('commands: every manifest command is registered and runs; no askSparsam', async (t) => {
  const b = await boot(t);
  const manifest = PKG.contributes.commands.map((c: any) => c.command).sort();
  const registered = [...b.env.commands.keys()].sort();
  assert.deepEqual(registered, manifest);
  assert.ok(!registered.some((c) => /sparsam/i.test(c)));
  assert.ok(!JSON.stringify(PKG).includes('askSparsam'));
  assert.ok(!fs.readFileSync(path.join(ROOT, 'out', 'extension.js'), 'utf8').includes('askSparsam'));

  b.env.quickPickAnswer = () => undefined; // cancel sign-in
  b.env.notificationAnswer = () => undefined;
  for (const id of manifest) {
    await assert.doesNotReject(async () => b.env.commands.get(id)!(), id);
  }
  const ids = b.env.executed.map((e) => e.id);
  assert.ok(ids.includes('contingentWatcher.dashboard.focus'), 'showDetails/showTips focus the dashboard');
  const openSettings = b.env.executed.find((e) => e.id === 'workbench.action.openSettings');
  assert.deepEqual(openSettings?.args, ['@ext:m3-13.copilot-contingent-watcher']);
  assert.ok(b.env.logs.includes('[show]'), 'showLog');
  // btw opens its window beside the editor; it never opens or switches a chat session.
  assert.equal(b.env.webviewPanels.length, 1, 'btw window');
  assert.equal(b.env.webviewPanels[0].viewType, 'contingentWatcher.btw');
  assert.equal(b.env.webviewPanels[0].showOptions.viewColumn, -2);
  assert.match(b.env.webviewPanels[0].webview.html, /btw\.js/);
  assert.ok(!b.env.executed.some((e) => /chat\.(open|new)/i.test(e.id)), 'no chat session opened');
});

// ------------------------------------------------------------------ btw: /btw from the chat, auto mode, inline

const SESSIONS = '/tmp/emptyWindowChatSessions';
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function waitFor(cond: () => boolean, ms = 2000): Promise<void> {
  const end = performance.now() + ms;
  while (!cond() && performance.now() < end) {
    await sleep(15);
  }
}
function writeSession(b: Boot, name: string, data: unknown, mtime = Date.now()): void {
  b.env.files.set(`${SESSIONS}/${name}`, { data: typeof data === 'string' ? data : JSON.stringify(data), mtime });
}
function fireSession(b: Boot, name: string): void {
  for (const w of b.env.fsWatchers) {
    w.change.fire(b.env.vscode.Uri.file(`${SESSIONS}/${name}`));
  }
}
const mainReq = (text: string, extra: Record<string, unknown> = {}) => ({
  requestId: `r-${text}`,
  message: { text },
  response: [{ value: 'done' }],
  modelId: 'copilot/claude-sonnet-4.5',
  ...extra,
});
/** The working session: real work, model Claude Sonnet 4.5. */
const MAIN = { requests: [mainReq('Refactor the parser')] };
function fakeEditor(b: Boot) {
  const lines = ['const a = 1;', 'const b = 2;', 'export function parse() {}'];
  return {
    document: {
      uri: b.env.vscode.Uri.file('/w/src/app.ts'),
      languageId: 'typescript',
      isUntitled: false,
      lineCount: lines.length,
      lineAt: (i: number) => ({ text: lines[i] }),
      getText: () => lines.join('\n'),
    },
    selection: { isEmpty: true, active: { line: 2 }, start: { line: 2 }, end: { line: 2 } },
  };
}
async function windowAsk(b: Boot, question: string): Promise<void> {
  const panel = b.env.webviewPanels.at(-1);
  if (!panel.webview.posted.some((m: any) => m.type === 'init')) {
    panel.webview.send({ type: 'ready' });
    await tick();
  }
  const n = b.env.lmRequests.length;
  panel.webview.send({ type: 'ask', question });
  await waitFor(() => b.env.lmRequests.length > n);
}
const lastCard = (panel: any) =>
  [panel.webview.posted.find((m: any) => m.type === 'init')?.card, ...panel.webview.posted.filter((m: any) => m.type === 'card').map((m: any) => m.card)]
    .filter(Boolean)
    .at(-1);

test('btw: /btw typed in the chat is detected in the session file (JSON) and answered in the btw window', async (t) => {
  const b = await boot(t, { models: ['claude-sonnet-4.5', 'gpt-5-mini'] });
  // A session that existed before VS Code started, with an old /btw: ignored.
  writeSession(b, 'main.json', { requests: [...MAIN.requests, mainReq('/btw an old question')] }, Date.now() - 60_000);
  fireSession(b, 'main.json');
  await sleep(400);
  assert.equal(b.env.webviewPanels.length, 0, 'old /btw is not replayed');
  // A new /btw request in the same session → our window, focus stays in the chat.
  writeSession(b, 'main.json', { requests: [...MAIN.requests, mainReq('/btw an old question'), mainReq('/btw what does the parser do?')] });
  fireSession(b, 'main.json');
  await waitFor(() => b.env.webviewPanels.length > 0);
  const panel = b.env.webviewPanels[0];
  assert.equal(panel.viewType, 'contingentWatcher.btw');
  assert.equal(panel.showOptions.preserveFocus, true);
  panel.webview.send({ type: 'ready' });
  await waitFor(() => lastCard(panel)?.status === 'done');
  assert.equal(lastCard(panel).question, 'what does the parser do?');
  assert.ok(b.env.logs.some((l) => /detected \/btw in session main\.json/.test(l)));
  // The same /btw via the tool right after: deduplicated.
  const n = b.env.lmRequests.length;
  await b.env.tools.get('contingent_btw').invoke({ input: { question: 'What does the parser do' } }, {});
  await sleep(50);
  assert.equal(b.env.lmRequests.length, n, 'no second answer');
  assert.ok(b.env.logs.some((l) => /btw: deduped \(tool\)/.test(l)));
  assert.ok(!b.env.executed.some((e) => /chat\.(open|new)/i.test(e.id)), 'no chat session opened');
});

test('btw: /btw in a Copilot harness session (events.jsonl) is detected and uses that chat model', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'copilot-home-'));
  const prev = process.env.COPILOT_HOME;
  process.env.COPILOT_HOME = home;
  t.after(() => {
    process.env.COPILOT_HOME = prev;
    if (prev === undefined) {
      delete process.env.COPILOT_HOME;
    }
    fs.rmSync(home, { recursive: true, force: true });
  });
  const b = await boot(t, { models: ['claude-sonnet-4.5', 'gpt-5-mini'] });
  const file = path.join(home, 'session-state', 's-1', 'events.jsonl');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const ev = (type: string, data: object) => JSON.stringify({ type, data, id: Math.random().toString(36), parentId: null, timestamp: new Date().toISOString() });
  let text = [ev('session.start', { sessionId: 's-1', selectedModel: 'claude-sonnet-4.5' }), ev('user.message', { content: 'Refactor the parser' }), ev('assistant.message', { content: 'On it.' })].join('\n') + '\n';
  const write = () => {
    fs.writeFileSync(file, text);
    b.env.files.set(file, { data: text, mtime: Date.now() });
    for (const w of b.env.fsWatchers) {
      w.change.fire(b.env.vscode.Uri.file(file));
    }
  };
  write();
  await sleep(400);
  assert.equal(b.env.webviewPanels.length, 0, 'no /btw yet');
  assert.ok(b.env.fsWatchers.some((w) => String(w.pattern?.pattern) === '*/events.jsonl'), 'Copilot sessions watched');
  text += ev('user.message', { content: '/btw what does the parser do?', delivery: 'steering' }) + '\n';
  write();
  await waitFor(() => b.env.webviewPanels.length > 0);
  const panel = b.env.webviewPanels[0];
  panel.webview.send({ type: 'ready' });
  await waitFor(() => lastCard(panel)?.status === 'done');
  assert.equal(lastCard(panel).question, 'what does the parser do?');
  assert.ok(b.env.logs.some((l) => /detected \/btw in session s-1\/events\.jsonl/.test(l)));
  assert.ok(b.env.logs.some((l) => /model claude-sonnet-4\.5/.test(l)), 'chat model read from the Copilot session');
});

test('btw: /btw as prompt-file reference in a new JSONL session is detected', async (t) => {
  const b = await boot(t, { models: ['gpt-5-mini'] });
  const req = {
    requestId: 'p1',
    message: { text: '#prompt:btw.prompt.md why is the build red?', parts: [{ kind: 'text', text: '#prompt:btw.prompt.md why is the build red?' }] },
    variableData: {
      variables: [{ kind: 'promptFile', id: 'prompt:btw', name: 'prompt:btw.prompt.md', value: { scheme: 'file', path: '/ext/prompts/btw.prompt.md' }, range: { start: 0, endExclusive: 21 } }],
    },
    response: [],
  };
  const jsonl = [{ kind: 0, v: { requests: [] } }, { kind: 2, k: ['requests'], v: [req] }].map((l) => JSON.stringify(l)).join('\n');
  writeSession(b, 'new.jsonl', jsonl);
  for (const w of b.env.fsWatchers) {
    w.create.fire(b.env.vscode.Uri.file(`${SESSIONS}/new.jsonl`));
  }
  await waitFor(() => b.env.webviewPanels.length > 0);
  const panel = b.env.webviewPanels[0];
  panel.webview.send({ type: 'ready' });
  await waitFor(() => lastCard(panel)?.status === 'done');
  assert.equal(lastCard(panel).question, 'why is the build red?');
});

test('btw: mode "auto" wins at every entry point (never the chat model); "chat" uses the session model', async (t) => {
  const b = await boot(t, {
    models: ['claude-sonnet-4.5', 'gpt-5-mini'],
    config: { 'contingentWatcher.btw.model': 'auto' },
  });
  writeSession(b, 'main.json', MAIN, Date.now() - 60_000);
  // 1. Shortcut window.
  await b.env.commands.get('contingentWatcher.btw')!();
  await windowAsk(b, 'q1 shortcut');
  // 2. Dashboard "Ask btw" → same window.
  await b.dashboard().send({ type: 'command', command: 'btw' });
  await windowAsk(b, 'q2 dashboard');
  // 3. #btw tool.
  let n = b.env.lmRequests.length;
  await b.env.tools.get('contingent_btw').invoke({ input: { question: 'q3 tool' } }, {});
  await waitFor(() => b.env.lmRequests.length > n);
  // 4. /btw detected in the session.
  n = b.env.lmRequests.length;
  writeSession(b, 'main.json', { requests: [...MAIN.requests, mainReq('/btw q4 session')] });
  fireSession(b, 'main.json');
  await waitFor(() => b.env.lmRequests.length > n);
  // 5. Inline popup.
  b.env.vscode.window.activeTextEditor = fakeEditor(b);
  n = b.env.lmRequests.length;
  b.env.config.set('contingentWatcher.btw.openIn', 'inline');
  await b.env.tools.get('contingent_btw').invoke({ input: { question: 'q5 inline' } }, {});
  await waitFor(() => b.env.lmRequests.length > n);
  assert.equal(b.env.lmRequests.length, 5, 'five answers');
  assert.deepEqual(
    b.env.lmRequests.map((r) => r.model),
    ['gpt-5-mini', 'gpt-5-mini', 'gpt-5-mini', 'gpt-5-mini', 'gpt-5-mini'],
  );
  // Switching to "chat" applies immediately: the session's model answers.
  b.env.config.set('contingentWatcher.btw.model', 'chat');
  b.env.config.set('contingentWatcher.btw.openIn', 'side');
  b.env.fireConfigChange(['contingentWatcher.btw.model']);
  await windowAsk(b, 'q6 chat mode');
  assert.equal(b.env.lmRequests.at(-1)!.model, 'claude-sonnet-4.5');
  // And back to auto.
  b.env.config.set('contingentWatcher.btw.model', 'auto');
  b.env.fireConfigChange(['contingentWatcher.btw.model']);
  await windowAsk(b, 'q7 auto again');
  assert.equal(b.env.lmRequests.at(-1)!.model, 'gpt-5-mini');
});

test('btw: auto never falls back to a premium model', async (t) => {
  const b = await boot(t, { models: ['claude-sonnet-4.5', 'gpt-5'], config: { 'contingentWatcher.btw.model': 'auto' } });
  await b.env.commands.get('contingentWatcher.btw')!();
  const panel = b.env.webviewPanels[0];
  panel.webview.send({ type: 'ready' });
  await tick();
  panel.webview.send({ type: 'ask', question: 'anything' });
  await waitFor(() => lastCard(panel)?.status === 'error');
  assert.equal(b.env.lmRequests.length, 0, 'no request sent');
  assert.equal(lastCard(panel).fix, 'openSettings');
  assert.match(lastCard(panel).error, /never falls back to a premium model/);
});

test('btw inline popup: at the cursor, answer streamed into the thread, reply asks again, close disposes; no editor → window', async (t) => {
  const b = await boot(t, { models: ['gpt-5-mini'], config: { 'contingentWatcher.btw.openIn': 'inline', 'contingentWatcher.btw.model': 'auto' } });
  b.env.vscode.window.activeTextEditor = fakeEditor(b);
  await b.env.commands.get('contingentWatcher.btwInline')!();
  const thread = b.env.commentThreads[0];
  assert.ok(thread, 'thread created');
  assert.equal(thread.range.start.line, 2);
  assert.equal(thread.canReply, true);
  assert.equal(thread.collapsibleState, 1);
  assert.deepEqual(thread.comments, []);
  await b.env.commands.get('contingentWatcher.btwInlineAsk')!({ thread, text: 'what is parse()?' });
  assert.equal(thread.comments.length, 2);
  assert.equal(thread.comments[0].body, 'what is parse()?');
  assert.match(thread.comments[1].body.value, /^ok/);
  assert.match(thread.comments[1].body.value, /gpt-5-mini · doesn't use your allowance/);
  await b.env.commands.get('contingentWatcher.btwInlineClose')!(thread);
  assert.equal(thread.disposed, true);
  // The shortcut in "inline" mode opens the popup, not the window.
  await b.env.commands.get('contingentWatcher.btw')!();
  assert.equal(b.env.commentThreads.length, 2);
  assert.equal(b.env.webviewPanels.length, 0);
  // Without a text editor: the side window instead.
  b.env.vscode.window.activeTextEditor = undefined;
  await b.env.tools.get('contingent_btw').invoke({ input: { question: 'no editor here' } }, {});
  assert.equal(b.env.webviewPanels.length, 1);
});

test('btw tool (#btw): /btw from the chat is answered in the btw window, focus stays in the chat', async (t) => {
  const b = await boot(t);
  const decl = PKG.contributes.languageModelTools.find((x: any) => x.name === 'contingent_btw');
  assert.ok(decl, 'tool declared');
  assert.equal(decl.toolReferenceName, 'btw');
  assert.deepEqual(decl.inputSchema.required, ['question']);
  const tool = b.env.tools.get('contingent_btw');
  assert.ok(tool, 'tool registered');
  const prep = await tool.prepareInvocation({ input: { question: 'x' } }, {});
  assert.match(String(prep.invocationMessage), /btw/);
  // VS Code always confirms extension tools: the message says what happens.
  assert.equal(prep.confirmationMessages.title, 'Answer side question in the btw window?');
  assert.match(prep.confirmationMessages.message.value, /"x".*btw window/);
  // Empty question: nothing opens, the agent is told to continue.
  const empty = await tool.invoke({ input: { question: '  ' } }, {});
  assert.match(empty.content[0].value, /Continue your previous task/);
  assert.equal(b.env.webviewPanels.length, 0);
  // A question opens the window without stealing focus and starts answering there.
  const res = await tool.invoke({ input: { question: '/btw why is the build red?' } }, {});
  assert.match(res.content[0].value, /btw window/);
  assert.match(res.content[0].value, /Continue your previous task/);
  const panel = b.env.webviewPanels[0];
  assert.equal(panel.viewType, 'contingentWatcher.btw');
  assert.equal(panel.showOptions.preserveFocus, true);
  panel.webview.send({ type: 'ready' });
  for (let i = 0; i < 30; i++) {
    await tick();
  }
  const init = panel.webview.posted.find((m: any) => m.type === 'init');
  const cards = [init?.card, ...panel.webview.posted.filter((m: any) => m.type === 'card').map((m: any) => m.card)].filter(Boolean);
  assert.equal(cards.at(-1).question, 'why is the build red?');
  assert.ok(!b.env.executed.some((e) => /chat\.(open|new)/i.test(e.id)), 'no chat session opened');
});

test('btw settings: old chat.preferredModels moves to btw.cheapModels; "included" becomes "auto"', async (t) => {
  const b = await boot(t, {
    config: { 'contingentWatcher.chat.preferredModels': ['gpt-4.1', 'claude-haiku'], 'contingentWatcher.btw.model': 'included' },
  });
  for (let i = 0; i < 10; i++) {
    await tick();
  }
  const writes = b.env.configWrites.map((w) => [w.key, w.value]);
  assert.deepEqual(
    writes.filter(([k]) => /btw\.|preferredModels/.test(k)),
    [
      ['contingentWatcher.btw.cheapModels', ['gpt-4.1', 'claude-haiku']],
      ['contingentWatcher.chat.preferredModels', undefined],
      ['contingentWatcher.btw.model', 'auto'],
    ],
  );
  const s = b.dashboard().model().settings;
  assert.equal(s.btwModel, 'auto');
  assert.deepEqual(s.btwCheapModels, ['gpt-4.1', 'claude-haiku']);
  assert.equal(s.btwOpenIn, 'side');
  assert.equal(s.btwIncludeChat, true);
});

test('btw window: init, ask (answered or explained, never stuck), copy, close returns to the chat', async (t) => {
  const b = await boot(t);
  await b.env.commands.get('contingentWatcher.btw')!();
  const panel = b.env.webviewPanels[0];
  panel.webview.send({ type: 'ready' });
  await tick();
  const init = panel.webview.posted.find((m: any) => m.type === 'init');
  assert.ok(init, 'init posted');
  assert.equal(init.strings.send, 'Send');
  assert.deepEqual(init.focus, { prefill: undefined });
  panel.webview.send({ type: 'ask', question: 'what did the agent change?' });
  for (let i = 0; i < 30; i++) {
    await tick();
  }
  const cards = panel.webview.posted.filter((m: any) => m.type === 'card').map((m: any) => m.card);
  assert.ok(cards.length >= 1);
  assert.equal(cards[0].question, 'what did the agent change?');
  // No models in the fake → finished with an explanation, not stuck in "thinking".
  assert.equal(cards.at(-1).status, 'error');
  panel.webview.send({ type: 'copy', text: 'x' });
  await tick();
  let closed = false;
  panel.onDidDispose(() => (closed = true));
  panel.webview.send({ type: 'close' });
  for (let i = 0; i < 5; i++) {
    await tick();
  }
  assert.ok(closed, 'closed');
  assert.ok(!b.env.executed.some((e) => /chat\.(open|new)/i.test(e.id)), 'no chat session opened');
});

// ------------------------------------------------------------------ verify: /verify, tool, command, btw window

/** The working session: a request with an answer that did some work. */
const WORK = {
  requests: [
    mainReq('Fix the login bug', { response: [{ value: 'Fixed the null check in auth.ts.' }, { kind: 'toolInvocationSerialized', toolId: 'runInTerminal', invocationMessage: 'npm test' }] }),
  ],
};
const lastLm = (b: Boot) => b.env.lmRequests.at(-1)!;
const lmText = (r: { messages: any[] }) => r.messages.map((x: any) => x.content).join('\n');

async function readyPanel(b: Boot): Promise<any> {
  await waitFor(() => b.env.webviewPanels.length > 0);
  const panel = b.env.webviewPanels.at(-1);
  if (!panel.webview.posted.some((m: any) => m.type === 'init')) {
    panel.webview.send({ type: 'ready' });
    await tick();
  }
  return panel;
}

test('verify tool (#verify): declared, confirmation names the strong model and AI credits, verifies the last chat answer', async (t) => {
  const b = await boot(t, { models: ['claude-sonnet-4.5', 'claude-opus-4.5', 'gpt-5-mini'] });
  writeSession(b, 'main.json', WORK, Date.now() - 60_000);
  const decl = PKG.contributes.languageModelTools.find((x: any) => x.name === 'contingent_verify');
  assert.ok(decl, 'tool declared');
  assert.equal(decl.toolReferenceName, 'verify');
  assert.equal(decl.inputSchema.required, undefined, 'focus is optional');
  assert.ok(decl.inputSchema.properties.focus);
  assert.match(decl.modelDescription, /\/verify/);
  const tool = b.env.tools.get('contingent_verify');
  assert.ok(tool, 'tool registered');
  const prep = await tool.prepareInvocation({ input: { focus: 'null handling' } }, {});
  assert.equal(prep.confirmationMessages.title, 'Verify the last answer with a stronger model?');
  const msg = prep.confirmationMessages.message.value;
  assert.match(msg, /with claude-opus-4\.5/, 'model named before it runs');
  assert.match(msg, /AI credits/);
  assert.match(msg, /Focus: null handling/);
  assert.doesNotMatch(`${prep.invocationMessage} ${prep.confirmationMessages.title} ${msg}`, /premium|request/i);
  // Invoke: the window opens without focus and verifies the last answer with the strong model.
  const res = await tool.invoke({ input: { focus: '/verify null handling' } }, {});
  assert.match(res.content[0].value, /btw window/);
  assert.match(res.content[0].value, /Do not verify it yourself/);
  const panel = await readyPanel(b);
  assert.equal(panel.showOptions.preserveFocus, true);
  await waitFor(() => lastCard(panel)?.status === 'done');
  const card = lastCard(panel);
  assert.equal(card.kind, 'verify');
  assert.equal(card.question, 'Fix the login bug');
  assert.match(card.checked, /Fixed the null check in auth\.ts\./);
  assert.match(card.checked, /npm test/, 'agent actions are part of the verified answer');
  assert.equal(card.focus, 'null handling');
  assert.equal(card.model, 'claude-opus-4.5');
  assert.equal(card.note, undefined);
  assert.equal(card.answer, 'ok');
  assert.equal(lastLm(b).model, 'claude-opus-4.5');
  const sent = lmText(lastLm(b));
  assert.match(sent, /Verify it critically/);
  assert.match(sent, /<btw_verify_answer>\nFixed the null check/);
  assert.match(sent, /especially wants this checked: null handling/);
  assert.match(sent, /in English\.$/);
  assert.ok(b.env.logs.some((l) => /verify: asking claude-opus-4\.5/.test(l)));
  assert.ok(!b.env.executed.some((e) => /chat\.(open|new)/i.test(e.id)), 'no chat session opened');
});

test('verify: /verify typed in the chat is detected (Local and Copilot harness) and deduplicated with the tool', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'copilot-home-'));
  const prev = process.env.COPILOT_HOME;
  process.env.COPILOT_HOME = home;
  t.after(() => {
    process.env.COPILOT_HOME = prev;
    if (prev === undefined) {
      delete process.env.COPILOT_HOME;
    }
    fs.rmSync(home, { recursive: true, force: true });
  });
  const b = await boot(t, { models: ['claude-sonnet-4.5', 'gpt-5.1'], config: { 'contingentWatcher.verify.models': ['gpt-5', 'claude-opus'] } });
  // Local harness: a new /verify in the session file.
  writeSession(b, 'main.json', { requests: [...WORK.requests, mainReq('/verify')] });
  fireSession(b, 'main.json');
  const panel = await readyPanel(b);
  await waitFor(() => lastCard(panel)?.status === 'done');
  assert.equal(lastCard(panel).kind, 'verify');
  assert.equal(lastCard(panel).question, 'Fix the login bug', 'the answer before /verify');
  assert.equal(lastLm(b).model, 'gpt-5.1', 'first available from the verify list');
  assert.ok(b.env.logs.some((l) => /detected \/verify in session main\.json/.test(l)));
  // The same /verify via the tool right after: deduplicated.
  const n = b.env.lmRequests.length;
  await b.env.tools.get('contingent_verify').invoke({ input: {} }, {});
  await sleep(50);
  assert.equal(b.env.lmRequests.length, n, 'no second verification');
  assert.ok(b.env.logs.some((l) => /verify: deduped \(tool\)/.test(l)));

  // Copilot harness: /verify with a focus in events.jsonl.
  const file = path.join(home, 'session-state', 's-1', 'events.jsonl');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const ev = (type: string, data: object) => JSON.stringify({ type, data, id: Math.random().toString(36), parentId: null, timestamp: new Date().toISOString() });
  const text =
    [
      ev('session.start', { sessionId: 's-1', selectedModel: 'claude-sonnet-4.5' }),
      ev('user.message', { content: 'Add a cache' }),
      ev('assistant.message', { content: 'Added an LRU cache in cache.ts.' }),
      ev('user.message', { content: '/verify eviction order' }),
    ].join('\n') + '\n';
  fs.writeFileSync(file, text);
  b.env.files.set(file, { data: text, mtime: Date.now() + 1000 });
  for (const w of b.env.fsWatchers) {
    w.change.fire(b.env.vscode.Uri.file(file));
  }
  await waitFor(() => lastCard(panel)?.focus === 'eviction order' && lastCard(panel)?.status === 'done');
  assert.equal(lastCard(panel).question, 'Add a cache');
  assert.match(lastCard(panel).checked, /LRU cache/);
  assert.ok(b.env.logs.some((l) => /detected \/verify in session s-1\/events\.jsonl/.test(l)));
});

test('verify: no strong model → the chat model checks and the card says so; nothing at all → explained error', async (t) => {
  const b = await boot(t, { models: ['gpt-5-mini', 'claude-sonnet-4'], config: { 'contingentWatcher.verify.models': ['claude-opus'] } });
  writeSession(b, 'main.json', { requests: [mainReq('Fix the login bug', { modelId: 'copilot/claude-sonnet-4' })] }, Date.now() - 60_000);
  // Confirmation says the chat's model is used.
  const prep = await b.env.tools.get('contingent_verify').prepareInvocation({ input: {} }, {});
  assert.match(prep.confirmationMessages.message.value, /chat's model/);
  await b.env.commands.get('contingentWatcher.verify')!();
  const panel = await readyPanel(b);
  await waitFor(() => lastCard(panel)?.status === 'done');
  assert.equal(lastCard(panel).model, 'claude-sonnet-4');
  assert.match(lastCard(panel).note, /chat's model checked this answer/);
  assert.equal(lastLm(b).model, 'claude-sonnet-4');

  // No strong model and the chat's model is unknown: error with a way to the verify list.
  writeSession(b, 'main.json', { requests: [mainReq('Fix the login bug', { modelId: 'copilot/o9' })] });
  const n = b.env.lmRequests.length;
  await b.env.commands.get('contingentWatcher.verify')!();
  await waitFor(() => lastCard(panel)?.status === 'error');
  assert.equal(b.env.lmRequests.length, n, 'nothing sent');
  assert.equal(lastCard(panel).fix, 'verifyModels');
  assert.match(lastCard(panel).error, /None of the models in your verify list is available.*Available model families: claude-sonnet-4, gpt-5-mini/);
  // "Open settings" in that card leads to the verify list in the dashboard.
  const dash = b.dashboard();
  panel.webview.send({ type: 'openSettings' });
  await waitFor(() => dash.view.webview.posted.some((m: any) => m.type === 'show'));
  assert.ok(b.env.executed.some((e) => e.id === 'contingentWatcher.dashboard.focus'));
  assert.deepEqual(dash.view.webview.posted.find((m: any) => m.type === 'show'), { type: 'show', tab: 'settings', section: 'verify' });

  // No chat answer to verify.
  b.env.files.delete(`${SESSIONS}/main.json`);
  await b.env.commands.get('contingentWatcher.verify')!();
  await waitFor(() => lastCard(panel)?.status === 'error' && /No answer to verify/.test(lastCard(panel).error));
  assert.equal(lastCard(panel).kind, 'verify');
});

test('verify: no Copilot models at all → error card, never stuck', async (t) => {
  const b = await boot(t);
  writeSession(b, 'main.json', WORK, Date.now() - 60_000);
  await b.env.commands.get('contingentWatcher.verify')!();
  const panel = await readyPanel(b);
  await waitFor(() => lastCard(panel)?.status === 'error');
  assert.match(lastCard(panel).error, /No Copilot chat models are available/);
  assert.equal(b.env.lmRequests.length, 0);
});

test('btw window: "Verify" on a finished answer checks that question and answer with the strong model', async (t) => {
  const b = await boot(t, { models: ['gpt-5-mini', 'claude-opus-4.5'], config: { 'contingentWatcher.btw.model': 'auto' } });
  await b.env.commands.get('contingentWatcher.btw')!();
  await windowAsk(b, 'what does parse() return?');
  const panel = b.env.webviewPanels[0];
  await waitFor(() => lastCard(panel)?.status === 'done');
  const answered = lastCard(panel);
  assert.equal(answered.model, 'gpt-5-mini');
  assert.equal(answered.kind, undefined, 'a normal answer');
  // Verify it.
  panel.webview.send({ type: 'verify' });
  await waitFor(() => lastCard(panel)?.kind === 'verify' && lastCard(panel)?.status === 'done');
  const v = lastCard(panel);
  assert.notEqual(v.id, answered.id);
  assert.equal(v.question, 'what does parse() return?');
  assert.equal(v.checked, 'ok', 'the btw answer is the checked answer');
  assert.equal(v.model, 'claude-opus-4.5');
  assert.equal(lastLm(b).model, 'claude-opus-4.5');
  assert.match(lmText(lastLm(b)), /<btw_verify_question>\nwhat does parse\(\) return\?/);
  // A verification itself can't be verified again (no-op).
  const n = b.env.lmRequests.length;
  panel.webview.send({ type: 'verify' });
  await sleep(50);
  assert.equal(b.env.lmRequests.length, n);
  // Window strings for the action.
  const init = panel.webview.posted.find((m: any) => m.type === 'init');
  assert.equal(init.strings.verify, 'Verify');
  assert.match(init.strings.verifyHint, /AI credits/);
});

test('btw window: "Models for Auto…" switches to Auto and opens the list in the dashboard (no checklist quick pick)', async (t) => {
  const b = await boot(t, { models: ['gpt-5-mini'] });
  const dash = b.dashboard();
  await b.env.commands.get('contingentWatcher.btw')!();
  const panel = await readyPanel(b);
  let picks = 0;
  b.env.quickPickAnswer = (items: any[], opts: any) => {
    picks++;
    assert.notEqual(opts?.canPickMany, true, 'no multi-select');
    return items.find((i: any) => i.action === 'cheap');
  };
  panel.webview.send({ type: 'chooseModel' });
  await waitFor(() => dash.view.webview.posted.some((m: any) => m.type === 'show'));
  assert.equal(picks, 1);
  assert.deepEqual(dash.view.webview.posted.find((m: any) => m.type === 'show'), { type: 'show', tab: 'settings', section: 'btw' });
  // The list is used (and shown) in Auto mode only: choosing it switches btw to Auto.
  assert.equal(cfg(b, 'btw.model'), 'auto');
});

test('verify: /verify skill is contributed, named like its folder and only runs on /verify', () => {
  const text = fs.readFileSync(path.join(ROOT, 'skills', 'verify', 'SKILL.md'), 'utf8');
  const front = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? '';
  assert.match(front, /^name: verify$/m, 'name matches the folder');
  assert.match(front, /^description: .{20,1024}$/m);
  assert.match(front, /^disable-model-invocation: true$/m);
  assert.doesNotMatch(front, /^(context|model|tools):/m);
  assert.match(text, /contingent_verify/);
  assert.match(text, /focus/);
  assert.match(text, /continue/i);
  const cmd = PKG.contributes.commands.find((c: any) => c.command === 'contingentWatcher.verify');
  assert.ok(cmd);
  assert.ok(!PKG.contributes.keybindings.some((k: any) => k.command === 'contingentWatcher.verify'), 'no keybinding');
  assert.deepEqual(PKG.contributes.configuration.properties['contingentWatcher.verify.models'].default, ['claude-opus', 'gpt-5', 'claude-sonnet', 'gemini-pro']);
});

test('btw: /btw skill is contributed and shipped (Copilot and Local harness)', () => {
  assert.equal(PKG.contributes.chatPromptFiles, undefined, 'prompt files only run in the deprecated Local harness');
  assert.deepEqual(PKG.contributes.chatSkills, [{ path: './skills/btw/SKILL.md' }, { path: './skills/verify/SKILL.md' }]);
  const text = fs.readFileSync(path.join(ROOT, 'skills', 'btw', 'SKILL.md'), 'utf8');
  const front = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? '';
  assert.match(front, /^name: btw$/m, 'name matches the folder');
  assert.match(front, /^description: .{20,1024}$/m);
  assert.match(front, /^disable-model-invocation: true$/m, 'only on /btw');
  assert.doesNotMatch(front, /^(context|model|tools):/m, 'runs inline in the current session');
  assert.match(text, /contingent_btw/);
  assert.match(text, /continue/i);
  const ignore = fs.readFileSync(path.join(ROOT, '.vscodeignore'), 'utf8').split('\n');
  assert.ok(!ignore.some((l) => /^skills|^\*\*\/\*\.md$/.test(l.trim())), 'skills/ is packaged');
  assert.equal(PKG.contributes.chatParticipants, undefined);
});

test('commands: guided sign-in for github.com and GHE.com', async (t) => {
  const b = await boot(t, { noSession: true });
  b.env.quickPickAnswer = (items) => items.find((i: any) => i.kind2 === 'github');
  b.env.notificationAnswer = () => undefined;
  b.env.session = { accessToken: 'gho_new', account: { label: 'me', id: '2' }, id: 's2', scopes: ['user:email'] };
  await b.env.commands.get('contingentWatcher.signIn')!();
  assert.equal(cfg(b, 'auth.provider'), 'github');
  assert.equal(b.item().text, '$(contingent-level-2) 120');

  const b2 = await boot(t, { noSession: true });
  b2.env.quickPickAnswer = (items) => items.find((i: any) => i.kind2 === 'ghe');
  b2.env.inputBoxAnswer = () => 'acme.ghe.com/';
  b2.env.notificationAnswer = () => undefined;
  await b2.env.commands.get('contingentWatcher.signIn')!();
  assert.equal(b2.env.config.get('github-enterprise.uri'), 'https://acme.ghe.com');
  assert.equal(cfg(b2, 'auth.provider'), 'github-enterprise');
  // Still no session → explains and offers the log.
  assert.match(b2.env.notifications.at(-1)!.message, /Sign-in did not work/);
  assert.ok(b2.env.sessionRequests.some((r) => r.provider === 'github-enterprise' && r.opts?.createIfNone));

  // Invalid address → cancelled, nothing written.
  const b3 = await boot(t, { noSession: true });
  b3.env.quickPickAnswer = (items) => items.find((i: any) => i.kind2 === 'ghes');
  b3.env.inputBoxAnswer = () => '   ';
  await b3.env.commands.get('contingentWatcher.signIn')!();
  assert.equal(cfg(b3, 'auth.provider'), undefined);
});

test('commands: billing token flow stores the secret and loads per-model usage', async (t) => {
  const b = await boot(t, {
    handler: (u) => {
      if (u.endsWith('/user')) {
        return json({ login: 'octocat' });
      }
      if (u.includes('/settings/billing/premium_request/usage')) {
        return json({
          usageItems: [
            { model: 'Claude Sonnet 4.5', grossQuantity: 30, grossAmount: 1.2 },
            { model: 'GPT-5', grossQuantity: 10, grossAmount: 0.4 },
          ],
        });
      }
      return json(BODIES.requests(120));
    },
  });
  b.env.notificationAnswer = (n) => (n.items.includes('Enter token') ? 'Enter token' : undefined);
  b.env.inputBoxAnswer = () => ' github_pat_abc ';
  await b.env.commands.get('contingentWatcher.configureBillingToken')!();
  assert.equal(b.env.secrets.get('contingentWatcher.billingToken'), 'github_pat_abc');
  const usage = b.fetchCalls.find((c) => c.url.includes('premium_request/usage'))!;
  assert.match(usage.url, /\/users\/octocat\/settings\/billing\/premium_request\/usage\?year=2026&month=11$/);
  assert.equal(usage.init.headers.Authorization, 'Bearer github_pat_abc');
  const m = b.dashboard().model();
  assert.equal(m.models.state, 'ok');
  assert.equal(m.models.showCredits, true);
  assert.deepEqual(
    m.models.items.map((i: any) => [i.model, i.credits, Math.round(i.share * 100)]),
    [
      ['Claude Sonnet 4.5', 120, 75],
      ['GPT-5', 40, 25],
    ],
  );
  assert.equal(m.models.periodLabel, 'November 2026');
  assert.equal(m.settings.billingTokenSet, true);
  await b.dashboard().send({ type: 'command', command: 'clearBillingToken' });
  assert.equal(b.env.secrets.has('contingentWatcher.billingToken'), false);
  assert.equal(b.dashboard().model().models.state, 'notConfigured');
});

// ------------------------------------------------------------------ usage report

/** Serves the fake's workspace.fs from a real directory. */
function realFs(b: Boot): void {
  const { FileType } = b.env.vscode;
  b.env.vscode.workspace.fs = {
    readDirectory: async (u: any) =>
      fs.readdirSync(u.fsPath, { withFileTypes: true }).map((e) => [e.name, e.isDirectory() ? FileType.Directory : FileType.File]),
    stat: async (u: any) => {
      const st = fs.statSync(u.fsPath);
      return { mtime: st.mtimeMs, size: st.size, type: st.isDirectory() ? FileType.Directory : FileType.File };
    },
    readFile: async (u: any) => new Uint8Array(fs.readFileSync(u.fsPath)),
  };
}

async function until(cond: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !cond(); i++) {
    await new Promise((r) => setTimeout(r, 2));
  }
}

test('usage report: a quota increase is split across the chat requests since the last refresh (all workspaces)', async (t) => {
  const b = await boot(t); // first refresh: 180 used
  const user = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-usage-'));
  t.after(() => fs.rmSync(user, { recursive: true, force: true }));
  const put = (ws: string, name: string, session: unknown, mtime: number) => {
    const dir = path.join(user, 'workspaceStorage', ws, 'chatSessions');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name), JSON.stringify(session));
    fs.utimesSync(path.join(dir, name), new Date(mtime), new Date(mtime));
  };
  const req = (text: string, time: number, model: string, size: number) => ({
    message: { text },
    response: [{ value: 'r'.repeat(size) }],
    timestamp: time,
    modelId: `copilot/${model}`,
    result: { details: `${model} • 1x` },
  });
  const later = NOW + 10 * 60_000;
  put('ws1', 'a.json', { sessionId: 'A', requests: [req('Fix the login bug PRIVATE-DETAIL', NOW + 60_000, 'Claude Sonnet 4.5', 296)] }, later);
  put('ws2', 'b.json', { sessionId: 'B', requests: [req('Old request', NOW - 60_000, 'GPT-5', 999), req('Write docs', NOW + 120_000, 'GPT-5', 90)] }, later);
  put('ws2', 'stale.json', { sessionId: 'S', requests: [req('Yesterday', NOW - 86_400_000, 'GPT-5', 999)] }, NOW - 86_400_000);
  b.ctx.globalStorageUri = b.env.vscode.Uri.file(path.join(user, 'globalStorage', 'm3-13.copilot-contingent-watcher'));
  realFs(b);
  t.mock.timers.setTime(later);
  b.setBody(() => json(BODIES.requests(112))); // +8 used
  await b.refresh();
  await until(() => (b.ctx.globalState.get('usageRecords') as any[] | undefined)?.length === 2);
  const stored = b.ctx.globalState.get('usageRecords') as any[];
  // Requests plan: one premium request × 1x each (size only matters for credits). The stale file and
  // B's request before the last refresh are not counted.
  assert.deepEqual(
    stored.map((r) => [r.s, r.m, r.u]),
    [
      ['A', 'Claude Sonnet 4.5', 4],
      ['B', 'GPT-5', 4],
    ],
  );
  assert.ok(!JSON.stringify(stored).includes('rrrr'));
  const u = b.dashboard().model().usage;
  assert.equal(u.enabled, true);
  assert.equal(u.periods.today.total, 8);
  assert.deepEqual(
    u.periods.today.sessions.map((s: any) => [s.title, s.models, s.used]),
    [
      // Same amount: most recent first. The title is the session's first prompt.
      ['Old request', ['GPT-5'], 4],
      ['Fix the login bug PRIVATE-DETAIL', ['Claude Sonnet 4.5'], 4],
    ],
  );
  // No chat request since then → outside chat.
  t.mock.timers.setTime(later + 10 * 60_000);
  b.setBody(() => json(BODIES.requests(110)));
  await b.refresh();
  await until(() => b.dashboard().model().usage.periods.today.unattributed > 0);
  assert.equal(b.dashboard().model().usage.periods.today.unattributed, 2);
  // Turned off: nothing is read or recorded.
  await b.dashboard().send({ type: 'setSetting', key: 'usageReport', value: false });
  const before = JSON.stringify(b.ctx.globalState.get('usageRecords'));
  t.mock.timers.setTime(later + 20 * 60_000);
  b.setBody(() => json(BODIES.requests(100)));
  await b.refresh();
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.equal(JSON.stringify(b.ctx.globalState.get('usageRecords')), before);
  assert.equal(b.dashboard().model().usage.enabled, false);
});

// ------------------------------------------------------------------ dashboard model

function workDayHistory(now: number, wd: number[], perDay: number) {
  // One point at 12:00 UTC on each work day so far, used rising by perDay.
  const out: { t: number; used: number }[] = [];
  let used = 0;
  for (let t = Date.UTC(2026, 10, 1, 12); t <= now; t += D) {
    if (wd.includes(new Date(t).getUTCDay())) {
      used += perDay;
    }
    out.push({ t, used });
  }
  return out;
}

test('dashboard model: correct values for work days Mon/Tue/Thu', async (t) => {
  // Values below are hand-computed for UTC days (work days are local days).
  const prevTz = process.env.TZ;
  process.env.TZ = 'UTC';
  t.after(() => (prevTz === undefined ? delete process.env.TZ : (process.env.TZ = prevTz)));
  const wd = [1, 2, 4];
  // Work days so far (to Thu 26 12:00): 2,3,5,9,10,12,16,17,19,23,24,26 → 12 × 15 = 180 used.
  const history = workDayHistory(NOW, wd, 15);
  assert.equal(history.at(-1)!.used, 180);
  const b = await boot(t, {
    config: { 'contingentWatcher.budget.workDays': ['mon', 'tue', 'thu'], 'contingentWatcher.budget.reserve': 20 },
    globalState: { history },
  });
  const m = b.dashboard().model();
  assert.equal(m.state, 'ok');
  assert.deepEqual(m.settings.workDays, [1, 2, 4]);
  assert.equal(m.settings.reserve, 20);
  assert.equal(m.quota.remaining, 120);
  assert.equal(m.quota.used, 180);
  assert.equal(m.quota.unitLabel, 'requests');
  // 13 budget days in Nov; elapsed 11.5 (Thu 26 half); left: Thu ½ + Mon 30.
  const close = (a: number, e: number, what: string) => assert.ok(Math.abs(a - e) < 1e-6, `${what}: ${a} vs ${e}`);
  close(m.forecast.daysLeft, 1.5, 'daysLeft');
  close(m.forecast.dailyBudget, (120 - 20) / 1.5, 'dailyBudget');
  close(m.forecast.cycleElapsed, 11.5 / 13, 'cycleElapsed');
  close(m.metrics.planPerDay, 300 / 13, 'planPerDay');
  close(m.metrics.buffer, 300 * (11.5 / 13) - 180, 'buffer');
  // Recent burn (day-granular since the QA pace fix): the last 7 local days Fri 20 … Thu 26 with
  // today counted fully → 3 budget days (Mon, Tue, Thu), 45 used. Formerly: points 19 Nov 12:00 →
  // 26 Nov 12:00 = Thu ½, Mon, Tue, Thu ½.
  close(m.forecast.burnRate, 45 / 3, 'burnRate');
  // Today's 15 are already in `used`; only the budget days after today (Mon 30) are projected.
  close(m.forecast.projectedUsed, 180 + 15 * 1, 'projectedUsed');
  assert.equal(m.forecast.status, 'onTrack');
  assert.equal(m.forecast.exhaustionDate, undefined);
  // Daily buckets: sum = used, off days by local weekday.
  const daily = m.metrics.daily as any[];
  close(
    daily.reduce((a, d) => a + d.used, 0),
    180,
    'sum daily',
  );
  for (const d of daily) {
    const [y, mo, da] = d.date.split('-').map(Number);
    assert.equal(d.offDay, !wd.includes(new Date(y, mo - 1, da).getDay()), `offDay ${d.date}`);
  }
  assert.equal(daily.at(-1).offDay, !wd.includes(new Date(NOW).getDay()), 'today');
  // Review: current cycle first.
  assert.equal(m.review.cycles[0].current, true);
  assert.ok(m.tips.length >= 3 && m.tips.length <= 5);
  assert.equal(m.locale, 'en');
  assert.equal(m.strings.tabOverview, 'Overview');
  fs.mkdirSync(path.join(ROOT, 'out', 'test', 'qa-fixtures'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'out', 'test', 'qa-fixtures', 'model-mtt.json'), JSON.stringify(m));
});

test('dashboard model: German locale and credits fixtures render translated', async (t) => {
  const b = await boot(t, { locale: 'de', handler: () => json(BODIES.credits(1300)) });
  const m = b.dashboard().model();
  assert.equal(m.locale, 'de');
  assert.equal(m.quota.unitLabel, 'Credits');
  assert.equal(m.strings.tabOverview, 'Übersicht');
  assert.equal(m.forecast.statusLabel, 'Im Plan');
  // German number format, like the dashboard (was "1,300 / 3,900", which encoded the fmt() locale bug).
  assert.match(b.item().tooltip.value, /Verbleibend: \*\*1\.300\*\* \/ 3\.900 Credits/);
  fs.mkdirSync(path.join(ROOT, 'out', 'test', 'qa-fixtures'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'out', 'test', 'qa-fixtures', 'model-de-credits.json'), JSON.stringify(m));
  const b2 = await boot(t, { handler: () => json(BODIES.credits(1300)) });
  fs.writeFileSync(path.join(ROOT, 'out', 'test', 'qa-fixtures', 'model-en-credits.json'), JSON.stringify(b2.dashboard().model()));
});

// ------------------------------------------------------------------ dashboard settings / commands

test('dashboard: every setSetting key writes the right configuration key and value', async (t) => {
  const b = await boot(t);
  const dash = b.dashboard();
  const cases: [string, unknown, string, unknown][] = [
    ['display', 'used', 'contingentWatcher.statusBar.display', 'used'],
    ['workDays', [4, 1, 2, 2], 'contingentWatcher.budget.workDays', ['mon', 'tue', 'thu']],
    ['workDays', [0, 6], 'contingentWatcher.budget.workDays', ['sun', 'sat']],
    ['reserve', '25', 'contingentWatcher.budget.reserve', 25],
    ['reserve', -5, 'contingentWatcher.budget.reserve', 0],
    ['thresholds', [90, 50, 50, 150, 0, '75'], 'contingentWatcher.warnings.thresholds', [50, 75, 90]],
    ['warningsEnabled', false, 'contingentWatcher.warnings.enabled', false],
    ['paceWarning', false, 'contingentWatcher.warnings.paceWarning', false],
    ['tipsEnabled', false, 'contingentWatcher.tips.enabled', false],
    ['authProvider', 'github-enterprise', 'contingentWatcher.auth.provider', 'github-enterprise'],
    ['accent', 'violet', 'contingentWatcher.appearance.accentColor', 'violet'],
    ['statusBarIcon', 'ring', 'contingentWatcher.statusBar.icon', 'ring'],
    ['statusBarColor', '#ff8800', 'contingentWatcher.statusBar.color', '#ff8800'],
    ['surplusHint', false, 'contingentWatcher.warnings.surplusHint', false],
    ['activityTracking', false, 'contingentWatcher.activity.enabled', false],
    ['usageReport', false, 'contingentWatcher.usageReport.enabled', false],
    ['activityPaused', true, 'contingentWatcher.activity.paused', true],
    ['activityPaused', 'yes', 'contingentWatcher.activity.paused', false],
    ['holidays', 'none', 'contingentWatcher.budget.holidays', 'none'],
    ['holidays', 'DE', 'contingentWatcher.budget.holidays', 'none'],
    ['holidays', 'AT', 'contingentWatcher.budget.holidays', 'AT'],
    ['refreshIntervalMinutes', 500, 'contingentWatcher.refreshIntervalMinutes', 120],
    ['refreshIntervalMinutes', 1, 'contingentWatcher.refreshIntervalMinutes', 2],
    ['refreshIntervalMinutes', 15, 'contingentWatcher.refreshIntervalMinutes', 15],
    ['alignment', 'left', 'contingentWatcher.statusBar.alignment', 'left'],
    ['alignment', 'middle', 'contingentWatcher.statusBar.alignment', 'right'],
    ['apiUrl', '  https://api.example.com  ', 'contingentWatcher.auth.apiUrl', 'https://api.example.com'],
    ['unit', 'credits', 'contingentWatcher.unit', 'credits'],
    ['unit', 'bogus', 'contingentWatcher.unit', 'auto'],
    ['btwModel', 'auto', 'contingentWatcher.btw.model', 'auto'],
    ['btwModel', 'premium', 'contingentWatcher.btw.model', 'chat'],
    ['btwCheapModels', [' gpt-4.1 ', 'gpt-4.1', '', 'gpt-5-mini'], 'contingentWatcher.btw.cheapModels', ['gpt-4.1', 'gpt-5-mini']],
    ['btwOpenIn', 'window', 'contingentWatcher.btw.openIn', 'window'],
    ['btwOpenIn', 'tab', 'contingentWatcher.btw.openIn', 'side'],
    ['btwIncludeChat', false, 'contingentWatcher.btw.includeChat', false],
    ['verifyModels', ['claude-opus', ' gpt-5 ', 'claude-opus', 3], 'contingentWatcher.verify.models', ['claude-opus', 'gpt-5']],
    ['verifyModels', 'claude-opus', 'contingentWatcher.verify.models', []],
    ['copilotCompletions', false, 'github.copilot.enable', { '*': false }],
    ['copilotNextEdit', false, 'github.copilot.nextEditSuggestions.enabled', false],
  ];
  for (const [key, value, cfgKey, expected] of cases) {
    const before = b.env.configWrites.length;
    await dash.send({ type: 'setSetting', key, value });
    const w = b.env.configWrites.slice(before);
    assert.equal(w.length, 1, `${key}=${JSON.stringify(value)} writes once`);
    assert.equal(w[0].key, cfgKey, key);
    assert.deepEqual(w[0].value, expected, `${key}=${JSON.stringify(value)}`);
    assert.equal(w[0].target, 1, 'global');
  }
  // Rejected: empty / invalid work days, unknown key.
  for (const [key, value] of [
    ['workDays', []],
    ['workDays', [7, -1, 'x']],
    ['workDays', 'mon'],
    ['askSparsam', true],
    ['__proto__', 1],
    ['copilotLanguage', true], // no active editor
    ['copilotEagerness', 'high'], // Copilot not installed
  ] as [string, unknown][]) {
    const before = b.env.configWrites.length;
    await dash.send({ type: 'setSetting', key, value });
    assert.equal(b.env.configWrites.length, before, `${key}=${JSON.stringify(value)} is ignored`);
  }
  // Re-rendered with the new values.
  const m = dash.model();
  assert.deepEqual(m.settings.workDays, [0, 6]);
  assert.equal(m.settings.display, 'used');
  assert.equal(b.item().text.endsWith('180/300'), true, 'status bar follows display=used');
  assert.equal(b.item().alignment, 2);
  // Every DashboardSettingKey was exercised.
  const src = fs.readFileSync(path.join(ROOT, 'src', 'core', 'dashboardModel.ts'), 'utf8');
  const keys = [...src.split('export type DashboardSettingKey')[1].split(';')[0].matchAll(/'(\w+)'/g)].map((x) => x[1]);
  const tested = new Set([...cases.map((c) => c[0]), 'copilotLanguage', 'copilotEagerness']);
  assert.deepEqual(keys.filter((k) => !tested.has(k)), []);
});

test('dashboard: Copilot options (eagerness, language toggle) with Copilot installed', async (t) => {
  const b = await boot(t, {
    extensions: {
      'GitHub.copilot': {
        id: 'GitHub.copilot',
        packageJSON: {
          contributes: {
            configuration: [{ properties: { 'github.copilot.nextEditSuggestions.eagerness': { type: 'string', enum: ['low', 'medium', 'high'] } } }],
          },
        },
      },
    },
    activeEditor: { document: { uri: { scheme: 'file', path: '/x.ts' }, languageId: 'typescript' }, selection: { isEmpty: true } },
  });
  const dash = b.dashboard();
  const m0 = dash.model();
  assert.equal(m0.settings.copilotCompletions, true);
  assert.equal(m0.settings.copilotNextEdit, true);
  assert.deepEqual(m0.settings.copilotLanguage, { id: 'typescript', label: 'typescript', enabled: true });
  assert.deepEqual(m0.settings.copilotEagerness, { value: 'low', options: ['low', 'medium', 'high'] });
  assert.equal(m0.settings.copilotSnoozeAvailable, true);
  let before = b.env.configWrites.length;
  await dash.send({ type: 'setSetting', key: 'copilotLanguage', value: false });
  assert.deepEqual(b.env.configWrites.slice(before).map((w) => [w.key, w.value]), [['github.copilot.enable', { typescript: false }]]);
  before = b.env.configWrites.length;
  await dash.send({ type: 'setSetting', key: 'copilotEagerness', value: 'high' });
  await dash.send({ type: 'setSetting', key: 'copilotEagerness', value: 'turbo' });
  assert.deepEqual(b.env.configWrites.slice(before).map((w) => [w.key, w.value]), [['github.copilot.nextEditSuggestions.eagerness', 'high']]);
  await dash.send({ type: 'command', command: 'snoozeCompletions' });
  assert.ok(b.env.executed.some((e) => e.id === 'github.copilot.completions.snooze'));
  fs.mkdirSync(path.join(ROOT, 'out', 'test', 'qa-fixtures'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'out', 'test', 'qa-fixtures', 'model-copilot.json'), JSON.stringify(dash.model()));
});

test('dashboard: every DashboardCommand is handled', async (t) => {
  const b = await boot(t);
  const dash = b.dashboard();
  b.env.quickPickAnswer = () => undefined;
  b.env.notificationAnswer = (n) => (n.message.includes('Clear the recorded activity') ? 'Clear' : undefined);
  const src = fs.readFileSync(path.join(ROOT, 'src', 'core', 'dashboardModel.ts'), 'utf8');
  const commands = [...src.split('export type DashboardCommand')[1].split(';')[0].matchAll(/'(\w+)'/g)].map((x) => x[1]);
  assert.equal(commands.length, 16);
  const expectations: Record<string, () => void> = {
    refresh: () => assert.ok(b.fetchCalls.length >= 2),
    signIn: () => undefined,
    showLog: () => assert.ok(b.env.logs.includes('[show]')),
    openSettings: () => assert.ok(b.env.executed.some((e) => e.id === 'workbench.action.openSettings')),
    openBilling: () => assert.ok(b.env.externalUrls.includes('https://github.com/settings/billing')),
    manageCopilot: () => assert.ok(b.env.externalUrls.includes('https://github.com/settings/copilot')),
    openChat: () => assert.ok(b.env.executed.some((e) => e.id === 'workbench.action.chat.open')),
    snooze: () => assert.ok(dash.model().settings.snoozedUntil > NOW),
    unsnooze: () => assert.equal(dash.model().settings.snoozedUntil, undefined),
    openWalkthrough: () =>
      assert.deepEqual(b.env.executed.find((e) => e.id === 'workbench.action.openWalkthrough')?.args, [
        'm3-13.copilot-contingent-watcher#contingentWatcher.gettingStarted',
        false,
      ]),
    configureBillingToken: () => assert.ok(b.env.notifications.some((n) => /fine-grained GitHub token/.test(n.message))),
    clearBillingToken: () => assert.equal(dash.model().models.state, 'notConfigured'),
    clearActivity: () => assert.ok(b.env.notifications.some((n) => /Clear the recorded activity/.test(n.message))),
    btw: () => assert.ok(b.env.webviewPanels.some((p: any) => p.viewType === 'contingentWatcher.btw')),
    verify: () => assert.ok(b.env.executed.some((e) => e.id === 'contingentWatcher.verify')),
    snoozeCompletions: () => undefined,
  };
  for (const c of commands) {
    await dash.send({ type: 'command', command: c });
    assert.ok(expectations[c], `expectation for ${c}`);
    expectations[c]();
  }
  // The walkthrough id exists in the manifest.
  assert.ok(PKG.contributes.walkthroughs.some((w: any) => w.id === 'contingentWatcher.gettingStarted'));
  // Unknown commands from the webview are ignored.
  const n = b.env.executed.length;
  await dash.send({ type: 'command', command: 'askSparsam' });
  await dash.send({ type: 'command', command: 'constructor' });
  assert.equal(b.env.executed.length, n);
  // No error notifications from any of it.
  assert.deepEqual(b.env.notifications.filter((x) => x.level === 'error'), []);
});

test('dashboard: enterprise users get links to their own host', async (t) => {
  const b = await boot(t, { config: { 'github-enterprise.uri': 'https://acme.ghe.com/', 'contingentWatcher.auth.provider': 'github-enterprise' } });
  await b.dashboard().send({ type: 'command', command: 'openBilling' });
  assert.deepEqual(b.env.externalUrls, ['https://acme.ghe.com/settings/billing']);
});

test('config: every contingentWatcher.* key read by the code exists in package.json', async (t) => {
  const b = await boot(t);
  const dash = b.dashboard();
  await dash.send({ type: 'command', command: 'btw' });
  assert.deepEqual([...b.env.unknownConfigReads], []);
});

// ------------------------------------------------------------------ refresh behaviour

test('manual refresh: spinner in status bar and model.refreshing for >= 600 ms, then cleared', async (t) => {
  const b = await boot(t);
  assert.equal(b.dashboard().model().refreshing, false);
  const p = b.env.commands.get('contingentWatcher.refresh')!();
  await tick();
  assert.match(b.item().text, /\$\(sync~spin\)$/, 'spinner while refreshing');
  assert.equal(b.dashboard().model().refreshing, true);
  const started = performance.now();
  await p;
  assert.ok(performance.now() - started >= 550, 'spinner visible at least ~600 ms');
  assert.equal(b.item().text, '$(contingent-level-2) 120');
  assert.equal(b.dashboard().model().refreshing, false);
  // Dashboard refresh button goes the same way.
  const dash = b.dashboard();
  const before = b.fetchCalls.length;
  await dash.send({ type: 'command', command: 'refresh' });
  assert.ok(dash.view.webview.posted.some((m: any) => m.type === 'model' && m.model.refreshing === true));
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(dash.model().refreshing, false);
  assert.equal(b.fetchCalls.length, before + 1);
  // A failing manual refresh also clears the spinner.
  b.setBody(() => {
    throw new TypeError('fetch failed');
  });
  await b.env.commands.get('contingentWatcher.refresh')!();
  assert.equal(b.item().text, '$(contingent-level-2) 120 $(history)');
  assert.equal(b.dashboard().model().refreshing, false);
});

test('interval: refreshes once refreshIntervalMinutes elapsed, also without window focus', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval'], now: NOW });
  mocked.add(t);
  const b = await boot(t, { config: { 'contingentWatcher.refreshIntervalMinutes': 5 } });
  assert.equal(b.fetchCalls.length, 1);
  b.env.windowState.focused = false;
  for (let m = 1; m <= 4; m++) {
    t.mock.timers.tick(60_000);
    await settle(b.env);
  }
  assert.equal(b.fetchCalls.length, 1, 'not before 5 minutes');
  t.mock.timers.tick(60_000);
  await settle(b.env);
  assert.equal(b.fetchCalls.length, 2, 'after 5 minutes, unfocused');
  // Changing the interval reschedules; 2 min later it refreshes again.
  await b.env.vscode.workspace.getConfiguration('contingentWatcher').update('refreshIntervalMinutes', 2, 1);
  t.mock.timers.tick(60_000);
  await settle(b.env);
  assert.equal(b.fetchCalls.length, 2);
  t.mock.timers.tick(60_000);
  await settle(b.env);
  assert.equal(b.fetchCalls.length, 3);
});

test(
  'i18n: status bar numbers follow the VS Code display language like the dashboard does',
  async (t) => {
    const b = await boot(t, { locale: 'de', handler: () => json(BODIES.credits(1300)) });
    assert.equal(b.item().text, '$(contingent-level-2) 1.300');
  },
);

test(
  'TZ: month review labels the November cycle "November 2026" also west of UTC',
  async (t) => {
    const prev = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';
    t.after(() => (prev === undefined ? delete process.env.TZ : (process.env.TZ = prev)));
    const b = await boot(t);
    assert.equal(b.dashboard().model().review.cycles[0].label, 'November 2026');
  },
);

test('month review label is "November 2026" in UTC/Europe', async (t) => {
  const b = await boot(t);
  if (new Date(Date.UTC(2026, 10, 1)).getDate() === 1) {
    assert.equal(b.dashboard().model().review.cycles[0].label, 'November 2026');
  }
});

// ------------------------------------------------------------------ activity (buckets per repo/branch/day, latest commits)

/** A fake built-in git extension with one repository. */
function fakeGit(head: { name?: string; commit?: string }, email = 'me@example.com') {
  const listeners: (() => void)[] = [];
  const commits = new Map<string, any>();
  const repo = {
    rootUri: { fsPath: '/work/app', scheme: 'file', path: '/work/app' },
    state: { HEAD: head, onDidChange: (l: () => void) => (listeners.push(l), { dispose: () => undefined }) },
    getCommit: async (h: string) => {
      if (!commits.has(h)) {
        throw new Error(`unknown ${h}`);
      }
      return commits.get(h);
    },
    getConfig: async (k: string) => (k === 'user.email' ? email : ''),
  };
  const api = { repositories: [repo], getRepository: () => repo };
  return {
    ext: { id: 'vscode.git', isActive: true, exports: { getAPI: () => api } },
    /** Moves HEAD (commit, checkout, pull) and notifies like the git extension does. */
    move(next: { name?: string; commit: string }, c?: { message: string; parents: string[]; authorEmail?: string; commitDate?: Date }) {
      if (c) {
        commits.set(next.commit, { hash: next.commit, authorEmail: 'me@example.com', commitDate: new Date(Date.now()), ...c });
      }
      repo.state.HEAD = next;
      listeners.forEach((l) => l());
    },
  };
}

test('activity: usage per branch and day, latest own commits per branch; pulls and checkouts add no commits', async (t) => {
  const git = fakeGit({ name: 'main', commit: 'a' });
  const b = await boot(t, { extensions: { 'vscode.git': git.ext } });
  const dash = b.dashboard();
  const used = async (remaining: number) => {
    b.setBody(() => json(BODIES.requests(remaining)));
    await b.refresh();
    await settle(b.env);
  };
  await used(110); // +10 on main (recent editor activity at start-up)
  let a = dash.model().activity;
  assert.deepEqual([a.enabled, a.paused], [true, false]);
  assert.deepEqual(a.today, { activeMinutes: 0, used: 10 });
  assert.equal(a.days.length, 7);
  assert.equal(a.days.at(-1).used, 10);
  assert.deepEqual(a.week.map((w: any) => [w.repo, w.label, w.branch, w.used]), [['app', 'main · Thu', 'main', 10]]);

  git.move({ name: 'main', commit: 'b' }, { message: 'Fix login redirect\n\nbody', parents: ['a'] });
  await settle(b.env);
  assert.deepEqual(dash.model().activity.week[0].lastCommits, ['Fix login redirect']);
  // A colleague's commit arrives by fast-forward pull: not noted.
  git.move({ name: 'main', commit: 'c' }, { message: 'Colleague work', parents: ['b'], authorEmail: 'colleague@example.com' });
  // Checkout of a feature branch at an old commit: not noted.
  git.move({ name: 'feature/validation', commit: 'z' }, { message: 'base', parents: ['q'], commitDate: new Date(Date.now() - 5 * D) });
  await settle(b.env);
  assert.deepEqual(dash.model().activity.week[0].lastCommits, ['Fix login redirect']);

  // Usage now goes to the feature branch (the bucket last active is main, but it had no editor time).
  await used(105);
  git.move({ name: 'feature/validation', commit: 'y' }, { message: 'Add validation', parents: ['z'] });
  await settle(b.env);
  a = dash.model().activity;
  assert.deepEqual(
    a.week.map((w: any) => [w.label, w.used, w.lastCommits]),
    [
      ['main · Thu', 10, ['Fix login redirect']],
      ['feature/validation', 5, ['Add validation']],
    ],
  );
  assert.deepEqual(a.today, { activeMinutes: 0, used: 15 });
  // Stored locally in the new format, HEAD remembered for the next start.
  const stored = b.ctx.globalState.get<any>('activity');
  assert.equal(stored.version, 3);
  assert.equal(stored.heads['/work/app'], 'y');
  // German weekday labels follow the display language.
  const de = await boot(t, { locale: 'de', globalState: { activity: stored } });
  assert.match(de.dashboard().model().activity.week[0].label, /^main · Do\.?$/);
});

test('activity: paused tracking records nothing; the toggle command flips the setting', async (t) => {
  const git = fakeGit({ name: 'main', commit: 'a' });
  const b = await boot(t, { extensions: { 'vscode.git': git.ext }, config: { 'contingentWatcher.activity.paused': true } });
  const dash = b.dashboard();
  assert.equal(dash.model().activity.paused, true);
  b.setBody(() => json(BODIES.requests(110)));
  await b.refresh();
  await settle(b.env);
  git.move({ name: 'main', commit: 'b' }, { message: 'While paused', parents: ['a'] });
  await settle(b.env);
  assert.deepEqual(dash.model().activity.week, []);
  await b.env.commands.get('contingentWatcher.toggleTrackingPause')!();
  await settle(b.env);
  assert.equal(cfg(b, 'activity.paused'), false);
  assert.equal(dash.model().activity.paused, false);
  b.setBody(() => json(BODIES.requests(100)));
  await b.refresh();
  await settle(b.env);
  assert.equal(dash.model().activity.today.used, 10);
  await b.env.commands.get('contingentWatcher.toggleTrackingPause')!();
  assert.equal(cfg(b, 'activity.paused'), true);
});

test('activity: old stored data (v1 items, v2 units/open/manual) is migrated into buckets', async (t) => {
  const v1 = [
    { id: 'app::feature/x', repo: 'app', branch: 'feature/x', detail: 'Add x', start: NOW - 3 * D, end: NOW - 2 * D, activeMs: 25 * 60_000, used: 4 },
    { id: 'app::main::2026-11-20', repo: 'app', branch: 'main', day: '2026-11-20', start: NOW - 6 * D, end: NOW - 6 * D + 1000, activeMs: 60_000, used: 0 },
  ];
  const b1 = await boot(t, { globalState: { activity: v1 } });
  const w1 = b1.dashboard().model().activity.week;
  assert.deepEqual(
    w1.map((i: any) => [i.label.split(' · ')[0], i.activeMinutes, i.used, i.lastCommits]),
    [
      ['feature/x', 25, 4, ['Add x']],
      ['main', 1, 0, []],
    ],
  );
  const v2 = {
    version: 2,
    units: [{ id: 'commit:b', kind: 'commit', repo: 'app', branch: 'main', message: 'Fix', hash: 'b', start: NOW - D - 3600_000, end: NOW - D, activeMs: 30 * 60_000, used: 2, commits: 1 }],
    open: [{ repo: 'app', branch: 'feature/y', start: NOW - 3600_000, end: NOW - 60_000, activeMs: 20 * 60_000, used: 1 }],
    manual: { name: 'PROJ-1', start: NOW - 7200_000, end: NOW - 3600_000, activeMs: 10 * 60_000, used: 0 },
    heads: { '/work/app': 'b' },
  };
  const b2 = await boot(t, { globalState: { activity: v2 } });
  const a2 = b2.dashboard().model().activity;
  assert.equal(a2.today.activeMinutes, 30);
  assert.deepEqual(
    a2.week.map((i: any) => [i.branch ?? '', i.activeMinutes]),
    [
      ['main', 30],
      ['feature/y', 20],
      ['', 10],
    ],
  );
  // Garbage never breaks the start.
  const b3 = await boot(t, { globalState: { activity: { version: 2, units: [null, 5], open: 'x' } } });
  assert.deepEqual(b3.dashboard().model().activity.week, []);
});

// ------------------------------------------------------------------ holidays, streak across months

test('holidays: Austrian holidays are days off by default (chart marks them, German names)', async (t) => {
  // Mon 7 Dec 2026, December cycle: Tue 8 Dec and Fri 25 Dec are holidays.
  const now = Date.UTC(2026, 11, 9, 12);
  const body = () => json(BODIES.requests(250, 300, '2027-01-01'));
  const b = await boot(t, { now, handler: body, locale: 'de' });
  const m = b.dashboard().model();
  assert.equal(m.settings.holidays, 'AT');
  const d8 = m.metrics.daily.find((d: any) => d.date === '2026-12-08');
  assert.deepEqual([d8.offDay, d8.holiday], [true, 'Mariä Empfängnis']);
  assert.equal(m.metrics.daily.find((d: any) => d.date === '2026-12-09').holiday, undefined);
  const close = (a: number, e: number, what: string) => assert.ok(Math.abs(a - e) < 1e-6, `${what}: ${a} vs ${e}`);
  if (new Date(Date.UTC(2026, 11, 1)).getHours() === 0) {
    close(m.metrics.planPerDay, 300 / 21, 'planPerDay with holidays');
  }
  const off = await boot(t, { now, handler: body, config: { 'contingentWatcher.budget.holidays': 'none' } });
  const m2 = off.dashboard().model();
  assert.equal(m2.metrics.daily.find((d: any) => d.date === '2026-12-08').offDay, false);
  if (new Date(Date.UTC(2026, 11, 1)).getHours() === 0) {
    close(m2.metrics.planPerDay, 300 / 23, 'planPerDay without holidays');
  }
  assert.ok(m.forecast.daysLeft < m2.forecast.daysLeft);
});

test('streak: continues from the archived October cycle into November; best is stored', async (t) => {
  const H = 3_600_000;
  // October 2026, Mon–Fri without Mon 26 Oct (Nationalfeiertag): 10 per work day, at 12–13 UTC.
  const history: { t: number; used: number }[] = [{ t: Date.UTC(2026, 9, 1) + 60_000, used: 0 }];
  let used = 0;
  for (let d = Date.UTC(2026, 9, 1); d < Date.UTC(2026, 10, 1); d += D) {
    history.push({ t: d + 12 * H, used });
    const wd = new Date(d).getUTCDay();
    if (wd >= 1 && wd <= 5 && d !== Date.UTC(2026, 9, 26)) {
      used += 10;
    }
    history.push({ t: d + 13 * H, used });
  }
  const last = {
    entitlement: 300,
    used,
    remaining: 300 - used,
    unlimited: false,
    overagePermitted: false,
    overageCount: 0,
    resetDate: '2026-11-01T00:00:00.000Z',
    unit: 'requests',
    quotaId: 'premium_interactions',
    plan: 'individual',
    fetchedAt: Date.UTC(2026, 9, 31, 13),
  };
  // Tue 3 Nov, nothing used yet in November: Sun 1 Nov (Allerheiligen) is skipped, Mon 2 Nov counts.
  const b = await boot(t, { now: Date.UTC(2026, 10, 3, 12), handler: () => json(BODIES.requests(300)), globalState: { lastSnapshot: last, history } });
  const m = b.dashboard().model();
  const october = new Date(Date.UTC(2026, 9, 1)).getDate() === 1 ? 21 : 22; // LA: the Wed 30 Sep 17:00 sliver
  assert.deepEqual(b.ctx.globalState.get('streak'), { resetDate: '2026-11-01T00:00:00.000Z', days: october, unbroken: true });
  assert.equal(m.metrics.streakDays, october + 1);
  assert.equal(m.metrics.streakBest, october + 1);
  assert.equal(m.metrics.streakTier, 4);
  await settle(b.env);
  assert.equal(b.ctx.globalState.get('streakBest'), october + 1);
  assert.equal(m.review.cycles.length, 2, 'October archived');
});

test('refresh never stalls on an open notification (regression: 2 min interval, last update 2 h ago)', async (t) => {
  // Wed 18 Nov: start at 10 % used (no notification yet).
  const b = await boot(t, { handler: () => json(BODIES.requests(270)), now: Date.UTC(2026, 10, 18, 12) });
  // From now on the user never dismisses a notification.
  b.env.notificationAnswer = (() => new Promise(() => undefined)) as any;
  // 60 % used → the 50 % notification is shown and stays open.
  b.setBody(() => json(BODIES.requests(120)));
  const within = (p: Promise<unknown>, ms: number) =>
    Promise.race([p.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), ms))]);
  assert.ok(await within(b.refresh(), 3000), 'refresh with open notification returned');
  assert.equal(b.env.notifications.length, 1);
  const before = b.fetchCalls.length;
  assert.ok(await within(b.refresh(), 3000), 'next refresh not blocked');
  assert.ok(b.fetchCalls.length > before, `fetched again (${before} → ${b.fetchCalls.length})`);
});
