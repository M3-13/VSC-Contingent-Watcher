/**
 * Renders the README images in docs/images/ (dark, 2x):
 *   overview.png, history.png, tips.png, settings.png, widget-styles.png, hero.png, banner.png
 *
 * The dashboard screenshots use a REAL model produced by the compiled extension
 * (fake vscode from out/test/qa-vscode-mock.js), like the QA webview tests.
 *
 *   npm run compile && node docs/images/src/screens.js
 *
 * Needs Playwright with Chromium (global or local install).
 */
/* eslint-disable */
'use strict';
process.env.TZ = 'UTC';
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const OUT = path.resolve(__dirname, '..');
const NOW = Date.UTC(2026, 10, 26, 12); // Thu 26 Nov 2026, 12:00
const D = 86_400_000;
const H = 3_600_000;
/** A usage-based (token_based_billing) account: AI credits per month. */
/** Sidebar width of the screenshots (wide enough for five-digit credit numbers). */
const W = 340;
const ENTITLEMENT = 21_900;
const PER_DAY = 640;
const USED = 19 * PER_DAY; // Mon–Fri, 2–26 Nov
const CREDITS_BODY = {
  login: 'octocat',
  copilot_plan: 'pro',
  quota_reset_date_utc: '2026-12-01T00:00:00.000Z',
  quota_snapshots: {
    chat: { unlimited: true, entitlement: 0, remaining: 0 },
    completions: { unlimited: true, entitlement: 0, remaining: 0 },
    premium_interactions: {
      entitlement: ENTITLEMENT,
      remaining: ENTITLEMENT - USED,
      credits_used: USED,
      token_based_billing: true,
      unlimited: false,
      overage_count: 0,
      overage_permitted: true,
    },
  },
};

function loadPlaywright() {
  try {
    return require('playwright');
  } catch {
    const root = execSync('npm root -g', { encoding: 'utf8' }).trim();
    return require(path.join(root, 'playwright'));
  }
}

/** Freezes Date at NOW while the extension computes its model. */
function withFixedDate(fn) {
  const Real = Date;
  class Fixed extends Real {
    constructor(...a) {
      super(...(a.length ? a : [NOW]));
    }
    static now() {
      return NOW;
    }
  }
  global.Date = Fixed;
  return Promise.resolve(fn()).finally(() => (global.Date = Real));
}

async function makeModel(locale, body, globalState) {
  const mock = require(path.join(ROOT, 'out', 'test', 'qa-vscode-mock.js'));
  return withFixedDate(async () => {
    const env = mock.createFakeVscode(locale);
    env.config.set('contingentWatcher.budget.workDays', ['mon', 'tue', 'wed', 'thu', 'fri']);
    env.config.set('contingentWatcher.budget.reserve', 500);
    const stub = mock.stubFetch(() => mock.json(body));
    const ext = mock.loadExtension(env);
    const ctx = mock.fakeContext(env);
    const history = [];
    let used = 0;
    for (let x = Date.UTC(2026, 10, 1, 12); x <= NOW; x += D) {
      const wd = new Date(x).getUTCDay();
      if (wd > 0 && wd < 6) {
        used = Math.min(ENTITLEMENT, used + PER_DAY); // 19 work days → 12,160 credits used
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
    const view = mock.fakeWebviewView();
    env.viewProviders.get('contingentWatcher.dashboard').resolveWebviewView(view, {}, {});
    view.webview.send({ type: 'ready' });
    const model = view.webview.posted.filter((m) => m.type === 'model').at(-1).model;
    ctx.subscriptions.forEach((d) => d.dispose());
    stub.restore();
    return model;
  });
}

const day = (n) => new Date(NOW - n * D).toISOString().slice(0, 10);

function usageRecords() {
  const r = (d, s, t, m, u, a) => ({ d, s, t, m, u, n: 'credits', a });
  return [
    r(day(0), 'a', 'Verbrauchsbericht wie /usage', 'Claude Sonnet 4.5', 522, NOW - H),
    r(day(0), 'b', 'Flaky Webview-Test in der CI', 'GPT-5', 232, NOW - 2 * H),
    r(day(0), 'b', 'Flaky Webview-Test in der CI', 'Claude Sonnet 4.5', 58, NOW - 2 * H),
    r(day(0), 'c', 'Feiertage als freie Tage', 'Gemini 2.5 Pro', 174, NOW - 3 * H),
    r(day(0), '', '', '', 116, NOW - 30 * 60_000),
    r(day(1), 'd', 'Streak-Symbol in fünf Stufen', 'Claude Sonnet 4.5', 696, NOW - 26 * H),
    r(day(2), 'e', 'Screenshots im Dark Theme', 'GPT-5', 348, NOW - 50 * H),
    r(day(3), 'f', 'README auf Deutsch', 'GPT-5', 174, NOW - 74 * H),
    r(day(6), 'h', 'Zyklus-Archiv umbauen', 'Claude Sonnet 4.5', 116, NOW - 6 * 24 * H),
  ];
}

function activity() {
  const bucket = (n, branch, min, used) => ({ repo: 'contingent-watcher', branch, day: day(n), activeMs: min * 60_000, used, lastActive: NOW - n * D - H });
  return {
    version: 3,
    buckets: [
      bucket(0, 'feature/usage-report', 134, 646),
      bucket(1, 'feature/usage-report', 170, 408),
      bucket(2, 'fix/holiday-calendar', 140, 204),
      bucket(3, 'main', 70, 136),
      bucket(6, 'docs/readme', 60, 68),
    ],
    commits: [],
    heads: {},
  };
}

/** VS Code "Dark Modern" colours used by the dashboard. */
const DARK = `html{--vscode-font-family:Inter,"Segoe UI",system-ui,sans-serif;--vscode-font-size:13px;--vscode-foreground:#cccccc;--vscode-descriptionForeground:#9d9d9d;
--vscode-sideBar-background:#181818;--vscode-editor-background:#1f1f1f;--vscode-widget-border:#313131;--vscode-focusBorder:#0078d4;
--vscode-button-background:#0078d4;--vscode-button-foreground:#ffffff;--vscode-button-hoverBackground:#026ec1;--vscode-button-secondaryBackground:#313131;
--vscode-button-secondaryForeground:#cccccc;--vscode-button-secondaryHoverBackground:#3c3c3c;--vscode-input-background:#313131;--vscode-input-foreground:#cccccc;
--vscode-input-border:#3c3c3c;--vscode-textLink-foreground:#4daafc;--vscode-charts-blue:#3794ff;--vscode-charts-green:#89d185;--vscode-charts-yellow:#cca700;
--vscode-charts-red:#f14c4c;--vscode-charts-orange:#d18616;--vscode-charts-purple:#b180d7;--vscode-panelTitle-activeBorder:#0078d4;
--vscode-toolbar-hoverBackground:#5a5d5e50}body{background:#181818;margin:0}`;

async function dashboard(browser, model, tab, file, { height, clip, selector } = {}) {
  const ctx = await browser.newContext({ timezoneId: 'UTC', locale: 'de-DE', viewport: { width: W, height: clip || height || 800 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  const p = await ctx.newPage();
  await p.clock.install({ time: new Date(NOW) });
  const css = fs.readFileSync(path.join(ROOT, 'media/dashboard/dashboard.css'), 'utf8');
  const js = fs.readFileSync(path.join(ROOT, 'media/dashboard/dashboard.js'), 'utf8');
  const font = fs.readFileSync(path.join(ROOT, 'media/contingent-icons.woff')).toString('base64');
  await p.setContent(`<!doctype html><html lang="de"><head><meta charset="utf-8"><style>${css}${DARK}</style></head>
    <body class="vscode-dark" data-icon-font="data:font/woff;base64,${font}"><main id="app"></main>
    <script>window.acquireVsCodeApi=()=>({postMessage:()=>{},getState:()=>({tab:'${tab}',introDone:true}),setState:()=>{}});</script>
    <script>${js}</script></body></html>`);
  await p.evaluate((m) => globalThis.postMessage({ type: 'model', model: m }, '*'), model);
  await p.waitForTimeout(700);
  const target = path.join(OUT, file);
  if (selector) {
    await p.locator(selector).first().screenshot({ path: target });
  } else if (clip) {
    await p.screenshot({ path: target, clip: { x: 0, y: 0, width: W, height: clip } });
  } else {
    await p.screenshot({ path: target, fullPage: true });
  }
  await ctx.close();
  return target;
}

/** Renders an HTML file from src/ to a PNG (transparent background where the page has none). */
async function htmlShot(browser, src, file, width, height, vars = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  let html = fs.readFileSync(path.join(__dirname, src), 'utf8');
  for (const [k, v] of Object.entries(vars)) {
    html = html.split(`{{${k}}}`).join(v);
  }
  await p.setContent(html);
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(200);
  await p.locator('body > *').first().screenshot({ path: path.join(OUT, file), omitBackground: true });
  await ctx.close();
}

const dataUri = (f, type = 'image/png') => `data:${type};base64,${fs.readFileSync(f).toString('base64')}`;

(async () => {
  const pw = loadPlaywright();
  const browser = await pw.chromium.launch();
  const body = CREDITS_BODY;
  const model = await makeModel('de', body, { usageRecords: usageRecords(), activity: activity() });
  model.quota.fetchedAt = NOW - 4 * 60_000;

  await dashboard(browser, model, 'overview', 'overview.png', { clip: 1000 });
  // The hero shows the plain overview (without the end-of-month hint).
  const heroSide = await dashboard(browser, { ...model, surplus: undefined }, 'overview', '.hero-side.png', { clip: 1000 });
  await dashboard(browser, model, 'history', 'history.png', { clip: 1000 });
  await dashboard(browser, model, 'tips', 'tips.png', { clip: 1000 });
  await dashboard(browser, model, 'settings', 'settings.png', { clip: 1000 });

  // The four widget styles side by side (hero card only).
  const styles = [];
  for (const style of ['gauge', 'battery', 'ring', 'bars']) {
    const m = { ...model, surplus: undefined, settings: { ...model.settings, statusBarIcon: style } };
    styles.push(await dashboard(browser, m, 'overview', `.style-${style}.png`, { selector: '.hero' }));
  }
  await htmlShot(browser, 'styles.html', 'widget-styles.png', 1200, 800, Object.fromEntries(styles.map((f, i) => [`s${i}`, dataUri(f)])));
  styles.forEach((f) => fs.unlinkSync(f));

  // Hero: VS Code-like window with the dashboard in the sidebar and the status bar item.
  const font = dataUri(path.join(ROOT, 'media/contingent-icons.woff'), 'font/woff');
  const q = model.quota;
  const level = Math.max(0, Math.min(4, Math.ceil((q.remaining / q.entitlement) * 4)));
  const nf = (n) => new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 }).format(n);
  await htmlShot(browser, 'hero.html', 'hero.png', 1200, 720, {
    overview: dataUri(heroSide),
    font,
    icon: dataUri(path.join(ROOT, 'media/icon.png')),
    glyph: `&#x${(0xe001 + 4 - level).toString(16)};`,
    remaining: nf(q.remaining),
    entitlement: nf(q.entitlement),
    budget: nf(model.forecast.dailyBudget),
    status: model.forecast.statusLabel,
    streak: String(model.metrics.streakDays),
    usedPct: String(Math.round(q.usedPercent)),
    monthPct: String(Math.round(model.forecast.cycleElapsed * 100)),
    pace: nf(model.forecast.burnRate),
    unit: q.unitLabel,
    reserve: nf(model.settings.reserve),
  });

  fs.unlinkSync(heroSide);

  // Banner.
  await htmlShot(browser, 'banner.html', 'banner.png', 1280, 320, { icon: fs.readFileSync(path.join(ROOT, 'media/icon-source/icon.svg'), 'utf8') });

  await browser.close();
  console.log('done:', fs.readdirSync(OUT).filter((f) => f.endsWith('.png')).join(', '));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
