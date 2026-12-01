import * as vscode from 'vscode';
import { Config, readConfig, SECTION, WEEKDAY_IDS } from './config';
import { DashboardCommand, DashboardModel, DashboardSettingKey } from './core/dashboardModel';
import { computeForecast } from './core/forecast';
import { computeMetrics } from './core/metrics';
import { summarizeCycle } from './core/cycles';
import { relevantTips, situationsFor } from './core/tips';
import { Forecast, QuotaSnapshot } from './core/types';
import { dashboardStrings } from './dashboardStrings';
import { DashboardViewProvider } from './dashboardView';
import { surplusMessage, statusLabel, unitLabel } from './format';
import { maybeNotify } from './notifier';
import { QuotaService } from './quotaService';
import { State } from './state';
import { StatusBar, ViewState } from './statusBar';
import { ProviderId } from './auth';
import { ActivityTracker } from './activityTracker';
import { buildActivity } from './core/activity';
import { HolidayId, holidayRegion } from './core/holidays';
import { guidedSignIn } from './signIn';
import { CopilotOptions } from './copilotOptions';
import { BillingService } from './billingService';
import { resolveColor } from './core/appearance';
import { expectedSurplus } from './core/surplus';
import { BtwService } from './btw/service';
import { btwModeOf, cheapModelsOf, cleanModelList, isIncludedModel, openInOf } from './btw/settings';
import { migrateBtwSettings } from './btw/migrate';
import { registerBtwTool, registerVerifyTool } from './btw/tool';
import { verifyModelsOf } from './btw/verify';
import { UsageReport } from './usageReport';
import { usageDelta } from './core/usage';

const BILLING_URL = 'https://github.com/settings/billing';
const COPILOT_SETTINGS_URL = 'https://github.com/settings/copilot';
const WALKTHROUGH = 'contingentWatcher.gettingStarted';

/** Maps dashboard setting keys to our configuration keys. */
const SETTING_KEYS: Partial<Record<DashboardSettingKey, string>> = {
  display: 'statusBar.display',
  workDays: 'budget.workDays',
  holidays: 'budget.holidays',
  activityPaused: 'activity.paused',
  reserve: 'budget.reserve',
  thresholds: 'warnings.thresholds',
  warningsEnabled: 'warnings.enabled',
  paceWarning: 'warnings.paceWarning',
  tipsEnabled: 'tips.enabled',
  authProvider: 'auth.provider',
  accent: 'appearance.accentColor',
  statusBarIcon: 'statusBar.icon',
  statusBarColor: 'statusBar.color',
  surplusHint: 'warnings.surplusHint',
  activityTracking: 'activity.enabled',
  usageReport: 'usageReport.enabled',
  refreshIntervalMinutes: 'refreshIntervalMinutes',
  alignment: 'statusBar.alignment',
  apiUrl: 'auth.apiUrl',
  unit: 'unit',
  btwModel: 'btw.model',
  btwCheapModels: 'btw.cheapModels',
  btwOpenIn: 'btw.openIn',
  btwIncludeChat: 'btw.includeChat',
  verifyModels: 'verify.models',
};


class Controller implements vscode.Disposable {
  private cfg: Config = readConfig();
  private readonly service: QuotaService;
  private readonly bar: StatusBar;
  readonly dashboard: DashboardViewProvider;
  private timer: NodeJS.Timeout | undefined;
  private view: ViewState = { kind: 'loading' };
  private provider: ProviderId | undefined;
  private inFlight: Promise<void> | undefined;
  /** Start of the last refresh attempt (epoch ms), for the interval check. */
  private lastAttempt = 0;
  /** A manual refresh is running (spinner in status bar and dashboard). */
  private manualRefreshing = false;
  readonly activity: ActivityTracker;
  readonly billing: BillingService;
  readonly usage: UsageReport;
  readonly copilot = new CopilotOptions();

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly state: State,
    private readonly log: vscode.LogOutputChannel,
  ) {
    this.service = new QuotaService(log);
    this.activity = new ActivityTracker(context.globalState, this.cfg.activityTracking, this.cfg.activityPaused);
    this.billing = new BillingService(context.secrets, log);
    this.usage = new UsageReport(context, context.globalState, log, this.cfg.usageReport);
    // Re-render the dashboard when background data changes.
    this.activity.onDidChange(() => this.dashboard?.visible && this.dashboard.update(this.model()));
    this.billing.onDidChange(() => this.dashboard?.update(this.model()));
    this.usage.onDidChange(() => this.dashboard?.visible && this.dashboard.update(this.model()));
    // Copilot models for the btw "Auto" list (refreshed when Copilot's models change).
    void this.refreshModels();
    if (typeof vscode.lm?.onDidChangeChatModels === 'function') {
      this.disposables.push(vscode.lm.onDidChangeChatModels(() => void this.refreshModels()));
    }
    this.bar = new StatusBar(this.cfg);
    this.dashboard = new DashboardViewProvider(context.extensionUri, {
      getModel: () => this.model(),
      onCommand: (c) => this.onDashboardCommand(c),
      onSetting: (k, v) => this.onDashboardSetting(k, v),
    });
    const last = state.last;
    if (last) {
      // Show cached value immediately, so the status bar never looks empty on startup.
      this.view = { kind: 'ok', snap: last, forecast: this.forecast(last) };
    }
    this.render();
  }

  private availableModels: DashboardModel['settings']['availableModels'] = [];
  private readonly disposables: vscode.Disposable[] = [];

  private async refreshModels(): Promise<void> {
    try {
      const models = await vscode.lm.selectChatModels({ vendor: 'copilot' });
      const byFamily = new Map<string, { family: string; name: string; free: boolean }>();
      for (const m of models) {
        if (!byFamily.has(m.family)) {
          byFamily.set(m.family, { family: m.family, name: m.name, free: isIncludedModel(m) });
        }
      }
      this.availableModels = [...byFamily.values()].sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      this.availableModels = [];
    }
    this.dashboard?.update(this.model());
  }

  private get forecastOpts() {
    return { workDays: this.cfg.workDays, reserve: this.cfg.reserve, holidays: this.cfg.holidays };
  }

  private forecast(snap: QuotaSnapshot): Forecast {
    return computeForecast(snap, this.state.history, this.forecastOpts);
  }

  /** Pushes the current state to the status bar and the dashboard. */
  render(): void {
    this.bar.render(this.view, this.cfg, this.manualRefreshing);
    this.dashboard.update(this.model());
  }

  start(): void {
    void this.refresh();
    this.schedule();
  }

  schedule(): void {
    if (this.timer) {
      clearInterval(this.timer);
    }
    // Check every minute whether the interval is due. Unlike a plain interval
    // timer this stays correct after sleep/standby and while VS Code is in the
    // background or another window has focus.
    this.timer = setInterval(() => {
      if (Date.now() - this.lastAttempt >= this.cfg.refreshIntervalMinutes * 60_000) {
        void this.refresh();
      }
    }, 60_000);
    // Never keep a process alive just for this check (matters for tests).
    this.timer.unref?.();
  }

  onConfigChanged(): void {
    this.cfg = readConfig();
    this.activity.setEnabled(this.cfg.activityTracking, this.cfg.activityPaused);
    this.usage.setEnabled(this.cfg.usageReport);
    this.schedule();
    if (this.view.kind === 'ok') {
      this.view = { ...this.view, forecast: this.forecast(this.view.snap) };
    }
    this.render();
  }

  onFocus(): void {
    const last = this.state.last;
    // Refresh on focus if data is older than 2 minutes.
    if (!last || Date.now() - last.fetchedAt > 120_000) {
      void this.refresh();
    }
  }

  refresh(interactive = false): Promise<void> {
    // A refresh must never block later ones: give up waiting after 45 s (the
    // HTTP request itself times out after 15 s; this guards everything else).
    // Interactive sign-in may legitimately take longer.
    if (!this.inFlight) {
      const run = this.doRefresh(interactive);
      const guarded = interactive
        ? run
        : Promise.race([
            run,
            new Promise<void>((resolve) =>
              setTimeout(() => {
                this.log.warn('refresh: still pending after 45 s, allowing new refreshes');
                resolve();
              }, 45_000).unref?.(),
            ),
          ]);
      this.inFlight = guarded.finally(() => (this.inFlight = undefined));
    }
    return this.inFlight;
  }

  /** User-triggered refresh: shows a spinner until done (at least briefly, so it's noticeable). */
  async manualRefresh(): Promise<void> {
    this.manualRefreshing = true;
    this.render();
    const started = Date.now();
    try {
      await this.refresh();
    } finally {
      const rest = 600 - (Date.now() - started);
      if (rest > 0) {
        await new Promise((r) => setTimeout(r, rest));
      }
      this.manualRefreshing = false;
      this.render();
    }
  }

  private async doRefresh(interactive: boolean): Promise<void> {
    this.lastAttempt = Date.now();
    const res = await this.service.fetch(interactive);
    this.provider = res.target.provider;
    switch (res.kind) {
      case 'ok': {
        const prev = this.state.last;
        await this.state.record(res.snapshot, this.forecastOpts);
        if (prev && prev.resetDate === res.snapshot.resetDate && res.snapshot.used > prev.used) {
          await this.activity.recordUsage(res.snapshot.used - prev.used);
        }
        // Not awaited: reading chat session files must not delay the status bar.
        void this.usage
          .record(usageDelta(prev, res.snapshot), prev?.fetchedAt ?? 0, res.snapshot.fetchedAt, res.snapshot.unit)
          .catch((e) => this.log.warn(`usage report: ${String(e)}`));
        void this.billing.refresh();
        const forecast = this.forecast(res.snapshot);
        this.view = { kind: 'ok', snap: res.snapshot, forecast };
        this.render();
        // Not awaited: the promise of a notification only settles when the user
        // dismisses it, which would otherwise block every following refresh.
        void maybeNotify(res.snapshot, forecast, this.cfg, this.state).catch((e) => this.log.warn(`notify: ${String(e)}`));
        return;
      }
      case 'error': {
        const last = this.state.last;
        this.view = { kind: 'error', message: res.message, stale: last ? { snap: last, forecast: this.forecast(last) } : undefined };
        break;
      }
      case 'signedOut':
        this.view = { kind: 'signedOut', provider: res.target.provider };
        break;
      case 'noCopilot':
        this.view = { kind: 'noCopilot', provider: res.target.provider, status: res.status };
        break;
    }
    this.render();
  }

  /** Guided sign-in (account type, enterprise address), then interactive refresh. */
  async signIn(): Promise<void> {
    if (!(await guidedSignIn())) {
      return;
    }
    this.cfg = readConfig();
    await this.refresh(true);
    if (this.view.kind === 'signedOut' || this.view.kind === 'error' || this.view.kind === 'noCopilot') {
      const log = vscode.l10n.t('Show log');
      const retry = vscode.l10n.t('Try again');
      const choice = await vscode.window.showWarningMessage(
        vscode.l10n.t('Sign-in did not work. The log shows which address was tried and what GitHub answered.'),
        log,
        retry,
      );
      if (choice === log) {
        await vscode.commands.executeCommand('contingentWatcher.showLog');
      } else if (choice === retry) {
        await this.signIn();
      }
    }
  }

  /** Builds the dashboard model from the current view state. */
  model(): DashboardModel {
    const v = this.view;
    const data = v.kind === 'ok' ? v : v.kind === 'error' ? v.stale : undefined;
    const copilot = this.copilot;
    const installed = copilot.installed;
    const own = vscode.workspace.getConfiguration(SECTION);

    const model: DashboardModel = {
      state: data ? 'ok' : v.kind,
      stale: v.kind === 'error' && !!v.stale,
      refreshing: this.manualRefreshing,
      errorMessage: v.kind === 'error' ? v.message : undefined,
      provider: this.provider,
      locale: vscode.env.language,
      strings: dashboardStrings(),
      appearance: { accentColor: resolveColor(this.cfg.accent) },
      models: this.modelsSection(data?.snap),
      review: this.reviewSection(data?.snap),
      activity: this.activitySection(),
      usage: {
        enabled: this.cfg.usageReport,
        periods: this.usage.report(Date.now(), data?.snap.unit ?? 'requests'),
      },
      tips: data
        ? relevantTips(
            situationsFor({
              status: data.forecast.status,
              cycleElapsed: data.forecast.cycleElapsed,
              surplus: expectedSurplus(data.snap, data.forecast) !== undefined,
            }),
            new Date().getDate(),
          ).map((t) => ({ id: t.id, text: vscode.l10n.t(t.text), relevant: true }))
        : [],
      settings: {
        display: this.cfg.display,
        workDays: this.cfg.workDays,
        holidays: this.cfg.holidays,
        reserve: this.cfg.reserve,
        thresholds: this.cfg.thresholds,
        warningsEnabled: this.cfg.warningsEnabled,
        paceWarning: this.cfg.paceWarning,
        tipsEnabled: this.cfg.tipsEnabled,
        authProvider: vscode.workspace.getConfiguration(SECTION).get('auth.provider', 'auto'),
        snoozedUntil: this.state.snoozedUntil,
        copilotCompletions: installed ? copilot.completionsEnabled : undefined,
        copilotNextEdit: installed ? copilot.nextEditEnabled : undefined,
        copilotEagerness: installed ? copilot.eagerness : undefined,
        copilotLanguage: installed ? copilot.language : undefined,
        copilotSnoozeAvailable: installed && copilot.snoozeAvailable,
        refreshIntervalMinutes: this.cfg.refreshIntervalMinutes,
        alignment: this.cfg.alignment,
        apiUrl: own.get<string>('auth.apiUrl', ''),
        btwModel: btwModeOf(own.get<string>('btw.model')),
        btwCheapModels: cheapModelsOf(own.get<unknown>('btw.cheapModels')),
        btwOpenIn: openInOf(own.get<string>('btw.openIn')),
        btwIncludeChat: own.get<boolean>('btw.includeChat', true) !== false,
        verifyModels: verifyModelsOf(own.get<unknown>('verify.models')),
        availableModels: this.availableModels,
        unit: (['credits', 'requests'] as const).find((u) => u === own.get<string>('unit')) ?? 'auto',
        accent: this.cfg.accent,
        statusBarIcon: this.cfg.statusBarIcon,
        statusBarColor: this.cfg.statusBarColor,
        surplusHint: this.cfg.surplusHint,
        activityTracking: this.cfg.activityTracking,
        usageReport: this.cfg.usageReport,
        billingTokenSet: this.billing.tokenSet,
      },
    };

    if (data) {
      const { snap, forecast: f } = data;
      const m = computeMetrics(snap, this.state.history, this.forecastOpts, Date.now(), this.state.streak);
      if (m.streakDays > (this.state.streak.best ?? 0)) {
        void this.state.noteStreak(m.streakDays).catch(() => undefined);
      }
      model.quota = {
        unitLabel: unitLabel(snap),
        entitlement: snap.entitlement,
        used: snap.used,
        remaining: snap.remaining,
        usedPercent: f.usedPercent,
        unlimited: snap.unlimited,
        overagePermitted: snap.overagePermitted,
        overageCount: snap.overageCount,
        resetDate: snap.resetDate,
        plan: snap.plan,
        fetchedAt: snap.fetchedAt,
      };
      model.forecast = {
        status: f.status,
        statusLabel: statusLabel(f),
        cycleElapsed: f.cycleElapsed,
        paceRatio: Number.isFinite(f.paceRatio) ? f.paceRatio : 99,
        daysLeft: f.daysLeft,
        dailyBudget: f.dailyBudget,
        burnRate: f.burnRate,
        projectedUsed: f.projectedUsed,
        exhaustionDate: f.exhaustionDate?.toISOString(),
      };
      model.metrics = { ...m, daily: m.daily.map((d) => (d.holiday ? { ...d, holiday: holidayName(d.holiday) } : d)) };
      const unused = this.cfg.surplusHint ? expectedSurplus(snap, f) : undefined;
      if (unused !== undefined) {
        model.surplus = { expectedUnused: unused, message: surplusMessage(snap, unused) };
      }
    }
    return model;
  }

  private monthLabel(d: Date, timeZone?: string): string {
    return d.toLocaleDateString(vscode.env.language, { month: 'long', year: 'numeric', timeZone });
  }

  private modelsSection(snap: QuotaSnapshot | undefined): DashboardModel['models'] {
    const b = this.billing.state;
    // Company seats are billed to the organization; the personal billing
    // report then has no per-model data (only org admins can see it).
    if (snap?.plan && /business|enterprise/i.test(snap.plan) && b.state !== 'ok') {
      return {
        state: 'error',
        errorMessage: vscode.l10n.t(
          'Your Copilot seat is billed to your organization, so GitHub most likely shows per-model usage only to its admins.',
        ),
        items: [],
      };
    }
    switch (b.state) {
      case 'ok':
        return {
          state: 'ok',
          items: b.items,
          periodLabel: this.monthLabel(b.period),
          showCredits: b.items.length > 0 && b.items.every((i) => i.credits !== undefined),
        };
      case 'error':
        return { state: 'error', errorMessage: b.message, items: [] };
      default:
        return { state: b.state, items: [] };
    }
  }

  private reviewSection(current: QuotaSnapshot | undefined): DashboardModel['review'] {
    // A cycle is labelled by the month it covered (the month before its reset).
    const label = (resetDate: string) => {
      const r = new Date(resetDate);
      // The date is built in UTC, so format it in UTC too (in local time west
      // of UTC, 1 Nov 00:00Z would still be October).
      return this.monthLabel(new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() - 1, Math.max(1, r.getUTCDate()))), 'UTC');
    };
    const cycles: DashboardModel['review']['cycles'] = [];
    if (current) {
      const s = summarizeCycle(current, this.state.history, this.forecastOpts, Date.now());
      cycles.push({ ...s, label: label(s.resetDate), current: true });
    }
    for (const c of this.state.cycles) {
      if (!current || c.resetDate.slice(0, 10) !== current.resetDate.slice(0, 10)) {
        cycles.push({ ...c, label: label(c.resetDate), current: false });
      }
    }
    return { cycles: cycles.slice(0, 6) };
  }

  private activitySection(): DashboardModel['activity'] {
    const locale = vscode.env.language;
    const weekday = (date: string) => {
      const [y, m, d] = date.split('-').map(Number);
      return new Date(y, m - 1, d, 12).toLocaleDateString(locale, { weekday: 'short' });
    };
    return {
      enabled: this.cfg.activityTracking,
      paused: this.cfg.activityPaused,
      ...buildActivity(this.activity.snapshot(), Date.now(), weekday),
    };
  }

  /** Pauses or resumes activity tracking (setting contingentWatcher.activity.paused). */
  async toggleTrackingPause(): Promise<void> {
    const paused = !this.cfg.activityPaused;
    await vscode.workspace.getConfiguration(SECTION).update('activity.paused', paused, vscode.ConfigurationTarget.Global);
    vscode.window.setStatusBarMessage(paused ? vscode.l10n.t('Activity tracking paused') : vscode.l10n.t('Activity tracking resumed'), 3000);
  }

  private githubUrl(url: string): string {
    // Point enterprise users to their own host.
    const host = vscode.workspace.getConfiguration('github-enterprise').get<string>('uri');
    if (this.provider === 'github-enterprise' && host) {
      return url.replace('https://github.com', host.replace(/\/+$/, ''));
    }
    return url;
  }

  async onDashboardCommand(c: DashboardCommand): Promise<unknown> {
    switch (c) {
      case 'refresh':
        return this.manualRefresh();
      case 'signIn':
        return this.signIn();
      case 'showLog':
        return vscode.commands.executeCommand('contingentWatcher.showLog');
      case 'openSettings':
        return vscode.commands.executeCommand('contingentWatcher.openSettings');
      case 'openBilling':
        return vscode.env.openExternal(vscode.Uri.parse(this.githubUrl(BILLING_URL)));
      case 'manageCopilot':
        return vscode.env.openExternal(vscode.Uri.parse(this.githubUrl(COPILOT_SETTINGS_URL)));
      case 'openChat':
        return vscode.commands.executeCommand('workbench.action.chat.open');
      case 'snooze':
        await this.state.snooze(24);
        return this.render();
      case 'unsnooze':
        await this.state.unsnooze();
        return this.render();
      case 'configureBillingToken':
        return this.billing.configure();
      case 'clearBillingToken':
        return this.billing.clear();
      case 'clearActivity': {
        const yes = vscode.l10n.t('Clear');
        const ok = await vscode.window.showWarningMessage(vscode.l10n.t('Clear the recorded activity history?'), { modal: true }, yes);
        return ok === yes ? this.activity.clear() : undefined;
      }
      case 'snoozeCompletions':
        return this.copilot.snooze();
      case 'btw':
        return vscode.commands.executeCommand('contingentWatcher.btw');
      case 'verify':
        return vscode.commands.executeCommand('contingentWatcher.verify');
      case 'openWalkthrough':
        return vscode.commands.executeCommand('workbench.action.openWalkthrough', `${this.context.extension.id}#${WALKTHROUGH}`, false);
    }
  }

  async onDashboardSetting(key: DashboardSettingKey, value: unknown): Promise<void> {
    const target = vscode.ConfigurationTarget.Global;
    switch (key) {
      case 'copilotCompletions':
        return this.copilot.setCompletions(value === true);
      case 'copilotNextEdit':
        return this.copilot.setNextEdit(value === true);
      case 'copilotLanguage':
        return this.copilot.setLanguage(value === true);
      case 'copilotEagerness':
        return this.copilot.setEagerness(value);
    }
    const cfgKey = SETTING_KEYS[key];
    if (!cfgKey) {
      return;
    }
    let v = value;
    if (key === 'reserve') {
      v = Math.max(0, Number(value) || 0);
    } else if (key === 'refreshIntervalMinutes') {
      v = Math.min(120, Math.max(2, Number(value) || 10));
    } else if (key === 'alignment') {
      v = value === 'left' ? 'left' : 'right';
    } else if (key === 'apiUrl') {
      v = typeof value === 'string' ? value.trim() : '';
    } else if (key === 'holidays') {
      v = holidayRegion(value);
    } else if (key === 'activityPaused' || key === 'activityTracking' || key === 'usageReport') {
      v = value === true;
    } else if (key === 'workDays') {
      const days = Array.isArray(value) ? [...new Set(value.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b) : [];
      if (days.length === 0) {
        return; // at least one work day
      }
      v = days.map((d) => WEEKDAY_IDS[d]);
    } else if (key === 'unit') {
      v = value === 'credits' || value === 'requests' ? value : 'auto';
    } else if (key === 'btwModel') {
      v = btwModeOf(value);
    } else if (key === 'btwOpenIn') {
      v = openInOf(value);
    } else if (key === 'btwIncludeChat') {
      v = value === true;
    } else if (key === 'btwCheapModels' || key === 'verifyModels') {
      v = cleanModelList(value) ?? [];
    } else if (key === 'thresholds') {
      v = Array.isArray(value)
        ? [...new Set(value.map(Number).filter((n) => Number.isFinite(n) && n > 0 && n <= 100))].sort((a, b) => a - b)
        : undefined;
    }
    // Configuration change event re-renders.
    await vscode.workspace.getConfiguration(SECTION).update(cfgKey, v, target);
  }

  dispose(): void {
    if (this.timer) {
      clearInterval(this.timer);
    }
    this.bar.dispose();
    this.activity.dispose();
    this.usage.dispose();
    this.billing.dispose();
    this.disposables.forEach((d) => d.dispose());
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const state = new State(context.globalState);
  const log = vscode.window.createOutputChannel('Copilot Contingent', { log: true });
  const ctl = new Controller(context, state, log);
  const openDashboard = () => vscode.commands.executeCommand(`${DashboardViewProvider.viewId}.focus`);
  const btw = new BtwService(context, log, (section) => ctl.dashboard.show('settings', section));
  void migrateBtwSettings(log);

  context.subscriptions.push(
    ctl,
    log,
    // Keep the webview alive while hidden: switching views must not rebuild it (flicker).
    vscode.window.registerWebviewViewProvider(DashboardViewProvider.viewId, ctl.dashboard, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    // btw: a side question about the current chat session, answered in our own window
    // or an inline popup. /btw typed in the chat reaches it two ways: the #btw tool
    // (skills/btw/SKILL.md) and the session watcher (Local and Copilot harness sessions).
    btw,
    registerBtwTool(btw, log),
    // Verify: the last chat answer (or a btw answer) checked by a stronger model,
    // shown in the btw window. /verify reaches it like /btw: tool + session watcher.
    registerVerifyTool(btw, log),
    vscode.commands.registerCommand('contingentWatcher.verify', () => btw.verifyFromChat('', 'command')),
    vscode.commands.registerCommand('contingentWatcher.btw', () => btw.openShortcut()),
    vscode.commands.registerCommand('contingentWatcher.btwInline', () => btw.openInline()),
    vscode.commands.registerCommand('contingentWatcher.btwInlineAsk', (reply?: vscode.CommentReply) => btw.inline.reply(reply)),
    vscode.commands.registerCommand('contingentWatcher.btwInlineClose', (thread?: vscode.CommentThread) => btw.inline.close(thread)),
    vscode.commands.registerCommand('contingentWatcher.configureBillingToken', () => ctl.onDashboardCommand('configureBillingToken')),
    vscode.commands.registerCommand('contingentWatcher.showLog', () => log.show()),
    vscode.commands.registerCommand('contingentWatcher.refresh', () => ctl.manualRefresh()),
    vscode.commands.registerCommand('contingentWatcher.signIn', () => ctl.signIn()),
    vscode.commands.registerCommand('contingentWatcher.showDetails', openDashboard),
    vscode.commands.registerCommand('contingentWatcher.showTips', openDashboard),
    vscode.commands.registerCommand('contingentWatcher.openSettings', () =>
      vscode.commands.executeCommand('workbench.action.openSettings', `@ext:${context.extension.id}`),
    ),
    vscode.commands.registerCommand('contingentWatcher.toggleTrackingPause', () => ctl.toggleTrackingPause()),
    vscode.commands.registerCommand('contingentWatcher.snooze', async () => {
      await ctl.onDashboardCommand('snooze');
      vscode.window.setStatusBarMessage(vscode.l10n.t('Copilot quota warnings snoozed for 24h'), 3000);
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration(SECTION)) {
        ctl.onConfigChanged();
      } else if (e.affectsConfiguration('github.copilot') || e.affectsConfiguration('github-enterprise') || e.affectsConfiguration('editor.inlineSuggest')) {
        ctl.render();
      }
    }),
    vscode.window.onDidChangeWindowState((s) => s.focused && ctl.onFocus()),
    // The language toggle follows the active editor.
    vscode.window.onDidChangeActiveTextEditor(() => ctl.dashboard.visible && ctl.render()),
    vscode.extensions.onDidChange(() => {
      ctl.copilot.discover();
      ctl.render();
    }),
    vscode.authentication.onDidChangeSessions((e) => e.provider.id.startsWith('github') && void ctl.refresh()),
  );
  ctl.start();
}

export function deactivate(): void {
  // Disposables are cleaned up via context.subscriptions.
}

/** Translated name of a public holiday. */
export function holidayName(id: HolidayId): string {
  switch (id) {
    case 'newYear':
      return vscode.l10n.t("New Year's Day");
    case 'epiphany':
      return vscode.l10n.t('Epiphany');
    case 'easterMonday':
      return vscode.l10n.t('Easter Monday');
    case 'labourDay':
      return vscode.l10n.t('Labour Day');
    case 'ascension':
      return vscode.l10n.t('Ascension Day');
    case 'whitMonday':
      return vscode.l10n.t('Whit Monday');
    case 'corpusChristi':
      return vscode.l10n.t('Corpus Christi');
    case 'assumption':
      return vscode.l10n.t('Assumption Day');
    case 'nationalDay':
      return vscode.l10n.t('National Day');
    case 'allSaints':
      return vscode.l10n.t("All Saints' Day");
    case 'immaculateConception':
      return vscode.l10n.t('Immaculate Conception');
    case 'christmas':
      return vscode.l10n.t('Christmas Day');
    case 'stStephen':
      return vscode.l10n.t("St. Stephen's Day");
  }
}
