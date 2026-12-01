/**
 * QA: renders media/dashboard with a REAL model produced by the extension
 * (fake vscode, see qa-vscode-mock.ts) in headless Chromium via Playwright and
 * checks what the user sees. Skipped when Playwright/Chromium is not
 * available (it is not a dependency of this project).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { test, TestContext } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';
import { BODIES, createFakeVscode, fakeContext, fakeWebviewView, json, loadExtension, ROOT, stubFetch } from './qa-vscode-mock';

const NOW = Date.UTC(2026, 10, 26, 12); // Thu 26 Nov 2026
const D = 86_400_000;

function loadPlaywright(): any {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('playwright');
  } catch {
    try {
      const root = execSync('npm root -g', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return require(path.join(root, 'playwright'));
    } catch {
      return undefined;
    }
  }
}

async function makeModel(
  t: TestContext,
  tz: string,
  locale: string,
  body: unknown,
  wd = ['mon', 'tue', 'thu'],
  perDay = 15,
  globalState: Record<string, unknown> = {},
): Promise<any> {
  const prevTz = process.env.TZ;
  process.env.TZ = tz;
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const env = createFakeVscode(locale);
  env.config.set('contingentWatcher.budget.workDays', wd);
  env.config.set('contingentWatcher.budget.reserve', 20);
  const stub = stubFetch(() => json(body));
  const ext = loadExtension(env);
  const ctx = fakeContext(env);
  const ids = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const days = wd.map((d) => ids.indexOf(d));
  const history: { t: number; used: number }[] = [];
  let used = 0;
  for (let x = Date.UTC(2026, 10, 1, 12); x <= NOW; x += D) {
    if (days.includes(new Date(x).getUTCDay())) {
      used = Math.min(300, used + perDay);
    }
    history.push({ t: x, used });
  }
  await ctx.globalState.update('history', history);
  for (const [k, v] of Object.entries(globalState)) {
    await ctx.globalState.update(k, v);
  }
  ext.activate(ctx);
  for (let i = 0; i < 50; i++) {
    await new Promise((r) => setImmediate(r));
  }
  const view = fakeWebviewView();
  env.viewProviders.get('contingentWatcher.dashboard').resolveWebviewView(view, {}, {});
  view.webview.send({ type: 'ready' });
  const model = view.webview.posted.filter((m: any) => m.type === 'model').at(-1).model;
  ctx.subscriptions.forEach((d) => d.dispose());
  stub.restore();
  t.mock.timers.reset();
  if (prevTz === undefined) {
    delete process.env.TZ;
  } else {
    process.env.TZ = prevTz;
  }
  return model;
}

const pw = loadPlaywright();
let browser: any;
async function getBrowser(): Promise<any> {
  if (!browser) {
    browser = await pw.chromium.launch();
  }
  return browser;
}
test.after(async () => browser?.close());

async function render(model: any, tz = 'UTC', locale = 'en-US', reducedMotion: 'reduce' | 'no-preference' = 'no-preference') {
  const b = await getBrowser();
  const ctx = await b.newContext({ timezoneId: tz, locale, viewport: { width: 420, height: 1400 }, reducedMotion });
  const p = await ctx.newPage();
  p.setDefaultTimeout(5000);
  const errors: string[] = [];
  p.on('pageerror', (e: Error) => errors.push(String(e)));
  await p.clock.install({ time: new Date(NOW) });
  const css = fs.readFileSync(path.join(ROOT, 'media/dashboard/dashboard.css'), 'utf8');
  const js = fs.readFileSync(path.join(ROOT, 'media/dashboard/dashboard.js'), 'utf8');
  await p.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body data-icon-font="">
    <main id="app"></main><script>window.__posted=[];window.acquireVsCodeApi=()=>({postMessage:(m)=>window.__posted.push(JSON.parse(JSON.stringify(m))),getState:()=>undefined,setState:()=>undefined});</script>
    <script>${js}</script></body></html>`);
  await p.evaluate((m: any) => (globalThis as any).postMessage({ type: 'model', model: m }, '*'), model);
  await p.waitForTimeout(30);
  return {
    p,
    errors,
    close: () => ctx.close(),
    posted: () => p.evaluate(() => (globalThis as any).__posted.splice(0)),
    text: (sel: string) => p.locator(sel).first().innerText(),
    tiles: async (): Promise<Record<string, { value: string; sub: string }>> =>
      Object.fromEntries(
        await p.$$eval('.tile', (els: any[]) =>
          els.map((e) => [
            (e.querySelector('.tile-label') as any).innerText.trim(),
            { value: (e.querySelector('.tile-value') as any).innerText.trim(), sub: (e as any).innerText },
          ]),
        ),
      ),
    chartCols: (): Promise<string[]> => p.$$eval('.c-hit title', (els: any[]) => els.map((e) => e.textContent ?? '')),
  };
}

const skip = pw ? false : 'Playwright not installed';

test('webview: overview shows the extension values for Mon/Tue/Thu (UTC)', { skip }, async (t) => {
  const model = await makeModel(t, 'UTC', 'en', BODIES.requests(120));
  const v = await render(model);
  t.after(() => v.close());
  assert.equal(await v.text('.gauge-value'), '120');
  assert.equal(await v.text('.gauge-unit'), 'left of 300 requests');
  const tiles = await v.tiles();
  // (120 − 20 reserve) / 1.5 days left (Thu ½ + Mon 30): no own tile, shown under "Today".
  assert.equal(tiles['Daily budget'], undefined);
  assert.match(tiles['Today'].sub, /of 66\.7 budget/);
  assert.equal(tiles['Today'].value, String(Math.round(model.metrics.today * 10) / 10));
  assert.equal(Object.keys(tiles).length, 5);
  // Reset line: calendar days, work days left (today counts), date.
  assert.match(await v.text('.reset'), /^Resets in 5 days · 2 work days left · Dec 1$/);
  // Chart: 26 days so far + 4 until reset, off days = not Mon/Tue/Thu.
  const cols = await v.chartCols();
  assert.equal(cols.length, 30);
  const off = await v.p.$$eval('rect.c-off', (e: any[]) => e.length);
  assert.equal(off, 30 - 13);
  assert.match(cols[25], /Thu, Nov 26: .*Today/);
  assert.deepEqual(v.errors, []);
});

test('webview: work-day chips reflect and post the setting; last day cannot be removed', { skip }, async (t) => {
  const model = await makeModel(t, 'UTC', 'en', BODIES.requests(120));
  const v = await render(model);
  t.after(() => v.close());
  await v.posted();
  await v.p.click('[data-k="tab-settings"]');
  const pressed = await v.p.$$eval('.daychip[aria-pressed="true"]', (e: any[]) => e.map((x) => x.getAttribute('data-value')));
  assert.deepEqual(pressed, ['1', '2', '4']);
  assert.equal(await v.p.inputValue('#reserve'), '20');
  await v.p.click('[data-k="day-3"]');
  assert.deepEqual(await v.posted(), [{ type: 'setSetting', key: 'workDays', value: [1, 2, 3, 4] }]);
  for (const d of [1, 2, 3]) {
    await v.p.click(`[data-k="day-${d}"]`);
  }
  await v.posted();
  await v.p.click('[data-k="day-4"]', { force: true });
  assert.deepEqual(await v.posted(), [], 'at least one work day stays');
  // Every switch posts its toggled value.
  for (const [k, key, on] of await v.p.$$eval('[role="switch"]', (els: any[]) =>
    els.map((e) => [e.getAttribute('data-k'), e.getAttribute('data-set'), e.getAttribute('aria-checked')]),
  )) {
    await v.p.click(`[data-k="${k}"]`);
    // The holidays switch stores a region code instead of a boolean.
    const value = key === 'holidays' ? (on !== 'true' ? 'AT' : 'none') : on !== 'true';
    assert.deepEqual(await v.posted(), [{ type: 'setSetting', key, value }], String(k));
  }
  assert.deepEqual(v.errors, []);
});

test('webview: German credits account renders German labels and the credits unit', { skip }, async (t) => {
  const model = await makeModel(t, 'UTC', 'de', BODIES.credits(1300));
  const v = await render(model, 'UTC', 'de-DE');
  t.after(() => v.close());
  assert.equal(await v.text('.gauge-value'), '1.300');
  assert.match(await v.text('.gauge-unit'), /von 3\.900 Credits/);
  const body = await v.text('#app');
  for (const english of ['Daily budget', 'Today', 'Buffer', 'left of', 'requests']) {
    assert.ok(!body.includes(english), `"${english}" on the German overview`);
  }
  assert.match(body, /Tagesbudget/);
  assert.match(await v.text('.reset'), / · noch \d+ Arbeitstage? · /);
  assert.deepEqual(v.errors, []);
});

test('webview: streak symbol animates per tier; reduced motion keeps it static', { skip }, async (t) => {
  const base = await makeModel(t, 'UTC', 'en', BODIES.requests(120));
  const expected = ['', 'anim-breathe', 'anim-twinkle', 'anim-pulse', 'anim-radiance', 'anim-gem'];
  for (const [tier, cls] of expected.entries()) {
    const model = { ...base, metrics: { ...base.metrics, streakTier: tier } };
    const v = await render(model);
    const big = await v.p.getAttribute('.tile-badge .streak-sym', 'class');
    assert.match(big, new RegExp(`tier-${tier}`));
    for (const other of expected.filter((c) => c && c !== cls)) {
      assert.ok(!big.includes(other), `tier ${tier}: unexpected ${other}`);
    }
    if (cls) {
      assert.ok(big.includes(cls), `tier ${tier}: ${big}`);
      // Only parts of the SVG animate, never text.
      const targets = await v.p.evaluate(() =>
        (globalThis as any).document.getAnimations().map((a: any) => (a.effect.target.closest('.streak-sym') ? 'svg' : a.effect.target.tagName)),
      );
      assert.ok(targets.includes('svg'), `tier ${tier}: no running animation`);
    } else {
      const n = await v.p.evaluate(() => (globalThis as any).document.getAnimations().filter((a: any) => a.effect.target.closest('.streak-sym')).length);
      assert.equal(n, 0, 'tier 0 is static');
    }
    const small = await v.p.getAttribute('.tile-label .streak-sym', 'class');
    assert.equal(small.includes('anim-slow'), tier >= 4, `small icon tier ${tier}: ${small}`);
    assert.deepEqual(v.errors, []);
    await v.close();
  }
  const reduced = await render({ ...base, metrics: { ...base.metrics, streakTier: 5 } }, 'UTC', 'en-US', 'reduce');
  t.after(() => reduced.close());
  assert.doesNotMatch(await reduced.p.getAttribute('.tile-badge .streak-sym', 'class'), /anim-/);
  const running = await reduced.p.evaluate(() => (globalThis as any).document.getAnimations().filter((a: any) => a.effect.target.closest('.streak-sym')).length);
  assert.equal(running, 0, 'reduced motion: static');
});

test(
  'webview: chart in Los Angeles shows the last cycle day (Mon 30 Nov, until 16:00 PST)',
  { skip },
  async (t) => {
    const model = await makeModel(t, 'America/Los_Angeles', 'en', BODIES.requests(120));
    const v = await render(model, 'America/Los_Angeles');
    t.after(() => v.close());
    const cols = await v.chartCols();
    assert.match(cols[cols.length - 1], /Nov 30/);
  },
);

test(
  'webview: allowance used up today → remaining days are shown as empty',
  { skip },
  async (t) => {
    const model = await makeModel(t, 'UTC', 'en', BODIES.requests(0), ['mon', 'tue', 'thu'], 25);
    assert.equal(model.forecast.status, 'exhausted');
    const v = await render(model);
    t.after(() => v.close());
    const cols = await v.chartCols();
    assert.match(cols[cols.length - 1], /empty/i, cols[cols.length - 1]);
  },
);

// ------------------------------------------------------------------ usage report

const H = 3_600_000;
/** Usage records as the extension stores them (local dates for UTC, NOW = Thu 26 Nov 12:00). */
function usageRecords(): unknown[] {
  const r = (d: string, s: string, t: string, m: string, u: number, a: number) => ({ d, s, t, m, u, n: 'requests', a });
  return [
    r('2026-11-26', 'a', 'Usage report like /usage for Copilot sessions', 'Claude Sonnet 4.5', 9, NOW - H),
    r('2026-11-26', 'b', 'Fix flaky webview test in CI', 'GPT-5', 4, NOW - 2 * H),
    r('2026-11-26', 'b', 'Fix flaky webview test in CI', 'Claude Sonnet 4.5', 1, NOW - 2 * H),
    r('2026-11-26', 'c', 'Austrian public holidays as days off', 'Gemini 2.5 Pro', 3, NOW - 3 * H),
    r('2026-11-26', '', '', '', 2, NOW - 30 * 60_000),
    r('2026-11-25', 'd', 'Streak symbol with five tiers', 'Claude Sonnet 4.5', 12, NOW - 26 * H),
    r('2026-11-24', 'e', 'Dark theme screenshots', 'GPT-5', 6, NOW - 50 * H),
    r('2026-11-23', 'f', 'README in German', 'GPT-5', 3, NOW - 74 * H),
    r('2026-11-23', 'g', 'Explain the billing API', 'o4-mini', 1, NOW - 75 * H),
    r('2026-11-20', 'h', 'Cycle archive refactor', 'Claude Sonnet 4.5', 2, NOW - 6 * 24 * H),
    r('2026-11-05', 'i', 'Initial dashboard tabs', 'Claude Sonnet 4.5', 20, NOW - 21 * 24 * H),
  ];
}

test('webview: History usage card switches Today / 7 days / Month locally, top 5 sessions, show all', { skip }, async (t) => {
  const model = await makeModel(t, 'UTC', 'en', BODIES.requests(120), undefined, undefined, { usageRecords: usageRecords() });
  assert.equal(model.usage.periods.today.total, 19);
  const v = await render(model);
  t.after(() => v.close());
  await v.posted();
  await v.p.click('[data-k="tab-history"]');
  const card = v.p.locator('.use-card');
  assert.equal(await card.locator('.use-total').innerText(), '19 requests');
  assert.equal(await card.locator('[aria-checked="true"]').innerText(), 'Today');
  assert.deepEqual(await card.locator('.use-title').allInnerTexts(), [
    'Usage report like /usage for Copilot sessions',
    'Fix flaky webview test in CI',
    'Austrian public holidays as days off',
  ]);
  assert.deepEqual(await card.locator('.use-model').allInnerTexts(), ['Claude Sonnet 4.5', 'GPT-5 +1', 'Gemini 2.5 Pro']);
  // By model incl. the outside-chat bucket, estimated note (no billing token).
  assert.deepEqual(await card.locator('.mod-name').allInnerTexts(), ['Claude Sonnet 4.5', 'GPT-5', 'Gemini 2.5 Pro', 'Outside chat']);
  assert.match(await card.locator('.use-note').innerText(), /Estimated from your local chat history/);

  await v.p.click('[data-k="use-week"]');
  assert.equal(await v.p.locator('.use-total').innerText(), '43 requests');
  assert.equal(await v.p.locator('.use-title').count(), 5);
  await v.p.click('[data-k="use-all"]');
  assert.equal(await v.p.locator('.use-title').count(), 8);
  assert.equal(await v.p.locator('.use-title').first().innerText(), 'Streak symbol with five tiers');

  await v.p.click('[data-k="use-month"]');
  assert.equal(await v.p.locator('.use-total').innerText(), '63 requests');
  assert.equal(await v.p.locator('.use-title').count(), 5, '"show all" resets with the period');
  // Switching periods is local: nothing is posted to the extension.
  assert.deepEqual(await v.posted(), []);
  assert.deepEqual(v.errors, []);
});

test('webview: usage card shows GitHub billing per model for the month, German labels, off state', { skip }, async (t) => {
  const model = await makeModel(t, 'UTC', 'de', BODIES.requests(120), undefined, undefined, { usageRecords: usageRecords() });
  model.models = {
    state: 'ok',
    items: [
      { model: 'Claude Sonnet 4.5', quantity: 30, share: 0.75 },
      { model: 'GPT-5', quantity: 10, share: 0.25 },
    ],
    periodLabel: 'November 2026',
  };
  const v = await render(model, 'UTC', 'de-DE');
  t.after(() => v.close());
  await v.p.click('[data-k="tab-history"]');
  assert.match(await v.text('#use-title'), /Verbrauch/i);
  assert.deepEqual(await v.p.locator('.use-seg [role="radio"]').allInnerTexts(), ['Heute', '7 Tage', 'Monat']);
  assert.match(await v.text('.use-card'), /Außerhalb des Chats/);
  await v.p.click('[data-k="use-month"]');
  assert.deepEqual(await v.p.locator('.use-card .mod-name').allInnerTexts(), ['Claude Sonnet 4.5', 'GPT-5']);
  assert.equal(await v.text('.use-note'), 'GitHub-Abrechnung · November 2026');
  // Turned off: one button that turns it on.
  model.usage.enabled = false;
  await v.p.evaluate((m: any) => (globalThis as any).postMessage({ type: 'model', model: m }, '*'), model);
  await v.posted();
  await v.p.click('[data-k="use-on"]');
  assert.deepEqual(await v.posted(), [{ type: 'setSetting', key: 'usageReport', value: true }]);
  assert.deepEqual(v.errors, []);
});

// ------------------------------------------------------------------ preview screenshots

/** VS Code "Dark Modern" theme colours for the preview screenshots. */
const DARK = `html{--vscode-font-family:Inter,system-ui,sans-serif;--vscode-font-size:13px;--vscode-foreground:#cccccc;--vscode-descriptionForeground:#9d9d9d;
--vscode-sideBar-background:#181818;--vscode-editor-background:#1f1f1f;--vscode-widget-border:#313131;--vscode-focusBorder:#0078d4;
--vscode-button-background:#0078d4;--vscode-button-foreground:#ffffff;--vscode-button-hoverBackground:#026ec1;--vscode-button-secondaryBackground:#313131;
--vscode-button-secondaryForeground:#cccccc;--vscode-button-secondaryHoverBackground:#3c3c3c;--vscode-input-background:#313131;--vscode-input-foreground:#cccccc;
--vscode-input-border:#3c3c3c;--vscode-textLink-foreground:#4daafc;--vscode-charts-blue:#3794ff;--vscode-charts-green:#89d185;--vscode-charts-yellow:#cca700;
--vscode-charts-red:#f14c4c;--vscode-charts-orange:#d18616;--vscode-charts-purple:#b180d7;--vscode-panelTitle-activeBorder:#0078d4;
--vscode-toolbar-hoverBackground:#5a5d5e50}body{background:#181818}`;

/** Regenerates media/dashboard/preview-*.png (run with QA_SCREENSHOTS=1; dark, 320 px, 2x). */
test('webview: btw settings group: model mode, model checklist only in auto, open in (incl. inline), ask', { skip }, async (t) => {
  const model = await makeModel(t, 'UTC', 'en', BODIES.requests(120));
  assert.equal(model.settings.btwModel, 'chat');
  assert.ok(Array.isArray(model.settings.availableModels));
  const v = await render(model);
  t.after(() => v.close());
  await v.posted();
  await v.p.click('[data-k="tab-settings"]');
  assert.equal(await v.p.$$eval('.mlist', (e: any[]) => e.length), 0, 'no model list in "same as chat"');
  await v.p.click('[data-k="seg-btwModel-auto"]');
  assert.deepEqual(await v.posted(), [{ type: 'setSetting', key: 'btwModel', value: 'auto' }]);
  for (const where of ['window', 'inline']) {
    await v.p.click(`[data-k="seg-btwOpenIn-${where}"]`);
    assert.deepEqual(await v.posted(), [{ type: 'setSetting', key: 'btwOpenIn', value: where }]);
  }
  await v.p.click('[data-k="set-btw"]');
  assert.deepEqual(await v.posted(), [{ type: 'command', command: 'btw' }]);

  // Auto: a checklist of the AVAILABLE models (no free text); chosen ones first, in priority order.
  const auto = {
    ...model,
    settings: {
      ...model.settings,
      btwModel: 'auto',
      btwCheapModels: ['gpt-5-mini', 'claude-haiku', 'gemini-flash'],
      availableModels: [
        { family: 'claude-haiku-4.5', name: 'Claude Haiku 4.5', free: false },
        { family: 'claude-sonnet-4.5', name: 'Claude Sonnet 4.5', free: false },
        { family: 'gpt-4.1', name: 'GPT-4.1', free: true },
        { family: 'gpt-5-mini', name: 'GPT-5 mini', free: true },
      ],
    },
  };
  await v.p.evaluate((m: any) => (globalThis as any).postMessage({ type: 'model', model: m }, '*'), auto);
  await v.p.waitForTimeout(30);
  assert.equal(await v.p.$$eval('#model-new, .tchip-text', (e: any[]) => e.length), 0, 'no text input');
  const rows = await v.p.$$eval('.mrow', (els: any[]) =>
    els.map((e) => [e.querySelector('.mname').textContent, e.querySelector('input').checked, !!e.querySelector('.badge'), e.classList.contains('missing')]),
  );
  assert.deepEqual(rows, [
    ['GPT-5 mini', true, true, false],
    ['Claude Haiku 4.5', true, false, false],
    ['gemini-flash', true, false, true],
    ['Claude Sonnet 4.5', false, false, false],
    ['GPT-4.1', false, true, false],
  ]);
  if (process.env.BTW_SHOT) {
    await v.p.addStyleTag({ content: DARK });
    await v.p.evaluate(() => (globalThis as any).document.body.classList.add('vscode-dark'));
    await v.p.locator('.card.group', { hasText: 'Cheap models' }).screenshot({ path: process.env.BTW_SHOT });
  }
  // Check an available model → appended by family; uncheck an entry → removed.
  await v.p.click('[data-k="pm-gpt-4.1"]');
  assert.deepEqual(await v.posted(), [{ type: 'setSetting', key: 'btwCheapModels', value: ['gpt-5-mini', 'claude-haiku', 'gemini-flash', 'gpt-4.1'] }]);
  await v.p.click('[data-k="pm-gemini-flash"]');
  assert.deepEqual(await v.posted(), [{ type: 'setSetting', key: 'btwCheapModels', value: ['gpt-5-mini', 'claude-haiku', 'gpt-4.1'] }]);
  // Reorder with the arrows; the first row can't move up.
  assert.equal(await v.p.$eval('[data-k="pm-up-gpt-5-mini"]', (e: any) => e.disabled), true);
  await v.p.click('[data-k="pm-up-claude-haiku"]');
  assert.deepEqual(await v.posted(), [{ type: 'setSetting', key: 'btwCheapModels', value: ['claude-haiku', 'gpt-5-mini', 'gpt-4.1'] }]);
  // No models known: a hint.
  await v.p.evaluate((m: any) => (globalThis as any).postMessage({ type: 'model', model: m }, '*'), {
    ...auto,
    settings: { ...auto.settings, availableModels: [] },
  });
  await v.p.waitForTimeout(30);
  assert.match(await v.p.locator('.card.group', { hasText: 'Cheap models' }).innerText(), /No Copilot models are available/);
  assert.deepEqual(v.errors, []);
});

test('preview screenshots', { skip: pw && process.env.QA_SCREENSHOTS ? false : 'set QA_SCREENSHOTS=1' }, async (t) => {
  const shoot = async (model: any, tab: string, file: string) => {
    const b = await getBrowser();
    const ctx = await b.newContext({ timezoneId: 'UTC', locale: 'en-US', viewport: { width: 320, height: 800 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
    const p = await ctx.newPage();
    await p.clock.install({ time: new Date(NOW) });
    const css = fs.readFileSync(path.join(ROOT, 'media/dashboard/dashboard.css'), 'utf8');
    const js = fs.readFileSync(path.join(ROOT, 'media/dashboard/dashboard.js'), 'utf8');
    await p.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>${css}${DARK}</style></head><body class="vscode-dark" data-icon-font="">
      <main id="app"></main><script>window.acquireVsCodeApi=()=>({postMessage:()=>{},getState:()=>({tab:'${tab}',introDone:true}),setState:()=>{}});</script>
      <script>${js}</script></body></html>`);
    await p.evaluate((m: any) => (globalThis as any).postMessage({ type: 'model', model: m }, '*'), model);
    await p.waitForTimeout(700);
    await p.screenshot({ path: path.join(ROOT, 'media/dashboard', file), fullPage: true });
    await ctx.close();
  };
  const day = (n: number) => new Date(NOW - n * D).toISOString().slice(0, 10);
  const bucket = (n: number, branch: string, min: number, used: number) => ({ repo: 'contingent-watcher', branch, day: day(n), activeMs: min * 60_000, used, lastActive: NOW - n * D - H });
  const activity = {
    version: 3,
    buckets: [
      bucket(0, 'feature/usage-report', 134, 19),
      bucket(1, 'feature/usage-report', 170, 12),
      bucket(2, 'fix/holiday-calendar', 140, 6),
      bucket(3, 'main', 70, 4),
      bucket(6, 'docs/readme', 60, 2),
    ],
    commits: [],
    heads: {},
  };
  const model = await makeModel(t, 'UTC', 'en', BODIES.requests(110), ['mon', 'tue', 'wed', 'thu', 'fri'], 10, { usageRecords: usageRecords(), activity });
  model.quota.fetchedAt = NOW - 4 * 60_000;
  await shoot(model, 'history', 'preview-history.png');
  for (const style of ['gauge', 'battery', 'ring', 'bars']) {
    await shoot({ ...model, settings: { ...model.settings, statusBarIcon: style } }, 'overview', `preview-overview-${style}.png`);
  }
});
