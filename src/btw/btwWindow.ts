/**
 * The btw window: a narrow panel beside the editor for ONE quick side question
 * about the current Copilot session. It reads the session (chat storage), git
 * changes and the editor, answers right away (independent of a busy agent) and
 * never creates or switches chat sessions. A new question replaces the answer;
 * Esc or ✕ closes the window and returns to the chat input.
 */
import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { readSessionHeader } from './context';
import { BtwModelSource, btwMode, chooseBtwModel, findBtwModel, setBtwMode } from './model';
import { BtwOutcome, runBtwQuestion } from './run';
import { openInOf } from './settings';
import { runVerify, VerifyRequest } from './verifyRun';

type CardStatus = 'thinking' | 'streaming' | 'done' | 'cancelled' | 'error';

/** The single question and its answer, as rendered by media/btw/btw.js. */
export interface BtwCard {
  id: string;
  question: string;
  /** Markdown. */
  answer: string;
  status: CardStatus;
  /** e.g. "session (6 turns) · diff (4 files) · 3 files · editor". */
  context?: string;
  model?: string;
  /** The model is an included (0x) model: doesn't use the allowance. */
  free?: boolean;
  error?: string;
  /** How to fix a problem shown in the card: btw settings or the verify model list. */
  fix?: 'openSettings' | 'verifyModels';
  /** "verify": a verification of an answer by a stronger model. */
  kind?: 'answer' | 'verify';
  /** verify: the answer that is checked (Markdown). */
  checked?: string;
  /** verify: what the user especially wants checked. */
  focus?: string;
  /** A hint above the answer, e.g. that the chat's model was used instead of a stronger one. */
  note?: string;
}

interface Header {
  /** Session title (first prompt), if a working session was found. */
  title?: string;
  model?: string;
  /** Why this model (localised), shown as tooltip. */
  modelNote?: string;
}

type ToWebview =
  | { type: 'init'; strings: Record<string, string>; header: Header; card?: BtwCard; focus?: { prefill?: string } }
  | { type: 'header'; header: Header }
  | { type: 'card'; card: BtwCard }
  /** `at`: offset in the answer where `text` starts. */
  | { type: 'delta'; id: string; text: string; at: number }
  | { type: 'focus'; prefill?: string };

type FromWebview =
  | { type: 'ready' }
  | { type: 'ask'; question: string }
  | { type: 'stop' }
  | { type: 'copy'; text: string }
  | { type: 'close' }
  | { type: 'chooseModel' }
  | { type: 'openSettings' }
  | { type: 'verify' };

const MAX_QUESTION = 4000;
const DELTA_FLUSH_MS = 40;
/** The verified chat request is shown shortened as the card's heading. */
const MAX_HEADING = 300;

/** Opens the dashboard's settings at the btw or the verify model list. */
export type ShowModelSettings = (section: 'btw' | 'verify') => void | Promise<unknown>;

interface StreamHandle {
  onText(fragment: string): void;
  publish(): void;
}

export class BtwWindow implements vscode.Disposable {
  static readonly viewType = 'contingentWatcher.btw';

  private panel?: vscode.WebviewPanel;
  private ready = false;
  private pendingFocus?: { prefill?: string };
  private header: Header = {};
  private card?: BtwCard;
  private running?: vscode.CancellationTokenSource;
  /** Model picked in the window; used until the window is closed. */
  private overrideModelId?: string;
  private sessionModelId?: string;
  private seq = 0;
  private readonly mediaRoot: vscode.Uri;

  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly ext: vscode.ExtensionContext,
    private readonly log: vscode.LogOutputChannel,
    private readonly showModelSettings: ShowModelSettings = () => undefined,
  ) {
    this.mediaRoot = vscode.Uri.joinPath(ext.extensionUri, 'media');
    this.disposables.push(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('contingentWatcher.btw.model')) {
          // A mode change applies at once; a model picked in the window no longer applies.
          this.overrideModelId = undefined;
        }
        if (this.panel && (e.affectsConfiguration('contingentWatcher.btw.model') || e.affectsConfiguration('contingentWatcher.btw.cheapModels'))) {
          void this.refreshHeader();
        }
      }),
    );
  }

  /**
   * Opens (or reveals) the window and focuses its input. Placement follows
   * `contingentWatcher.btw.openIn`: beside the editor, or its own floating window.
   * With `preserveFocus` (questions sent from the chat) the focus stays where it is.
   */
  async open(prefill?: string, preserveFocus = false): Promise<void> {
    const focus = preserveFocus ? undefined : { prefill };
    if (this.panel) {
      this.panel.reveal(undefined, preserveFocus);
      if (focus) {
        this.focusInput(focus);
      }
      void this.refreshHeader();
      return;
    }
    const ownWindow = openInOf(vscode.workspace.getConfiguration('contingentWatcher').get('btw.openIn')) === 'window';
    const singleGroup = vscode.window.tabGroups.all.length === 1;
    const panel = vscode.window.createWebviewPanel(
      BtwWindow.viewType,
      vscode.l10n.t('btw'),
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: preserveFocus && !ownWindow },
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [this.mediaRoot] },
    );
    this.panel = panel;
    this.ready = false;
    this.pendingFocus = focus;
    this.card = undefined;
    panel.iconPath = vscode.Uri.joinPath(this.mediaRoot, 'activitybar.svg');
    panel.webview.html = this.html(panel.webview);
    panel.webview.onDidReceiveMessage((msg: FromWebview) => void this.onMessage(msg));
    panel.onDidDispose(() => {
      if (this.panel === panel) {
        this.running?.cancel();
        this.panel = undefined;
        this.ready = false;
        this.card = undefined;
        this.overrideModelId = undefined;
      }
    });
    if (ownWindow) {
      // Own floating window: move the new editor out of this window.
      try {
        await vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow');
        this.log.info('btw: window moved to its own window');
      } catch (err) {
        this.log.warn(`btw: could not move the window (${err instanceof Error ? err.message : String(err)})`);
      }
      if (preserveFocus) {
        await focusChat();
      }
    } else if (singleGroup) {
      // Keep the window narrow next to the editor (best effort).
      try {
        await vscode.commands.executeCommand('vscode.setEditorLayout', { orientation: 0, groups: [{ size: 0.68 }, { size: 0.32 }] });
      } catch {
        // ignore
      }
    }
    void this.refreshHeader();
  }

  /**
   * Asks a question that came from the chat (/btw via the language model tool):
   * shows the window without taking focus and starts answering. Returns once the
   * answer has started, not when it is finished.
   */
  async askFromChat(question: string): Promise<void> {
    await this.open(undefined, true);
    void this.ask(question.trim().slice(0, MAX_QUESTION));
  }

  /**
   * /verify from the chat (tool, session watcher or command): verifies the last
   * answer of the working chat session with a stronger model. Shows the window
   * without taking focus; returns once the verification has started.
   */
  async verifyFromChat(focus = ''): Promise<void> {
    await this.open(undefined, true);
    void this.verify({ focus: focus.trim() || undefined });
  }

  /** Closes the window and returns focus to the chat input. */
  async close(): Promise<void> {
    this.running?.cancel();
    this.panel?.dispose();
    await focusChat();
  }

  private async refreshHeader(): Promise<void> {
    const head = await readSessionHeader(this.ext, (m) => this.log.info(m));
    this.sessionModelId = head.modelId;
    const found = await findBtwModel(this.ext, head.modelId, this.overrideModelId);
    this.header = {
      title: head.title,
      model: found ? chipLabel(found.source, found.model.name) : btwMode() === 'auto' ? vscode.l10n.t('Auto') : undefined,
      modelNote: found ? sourceLabel(found.source) : undefined,
    };
    this.post({ type: 'header', header: this.header });
  }

  private focusInput(focus: { prefill?: string }): void {
    if (this.panel && this.ready) {
      this.post({ type: 'focus', prefill: focus.prefill });
    } else {
      this.pendingFocus = focus;
    }
  }

  private post(msg: ToWebview): void {
    if (this.panel && this.ready) {
      void this.panel.webview.postMessage(msg);
    }
  }

  private async onMessage(msg: FromWebview): Promise<void> {
    try {
      switch (msg?.type) {
        case 'ready':
          this.ready = true;
          this.post({ type: 'init', strings: webviewStrings(), header: this.header, card: this.card, focus: this.pendingFocus });
          this.pendingFocus = undefined;
          return;
        case 'ask':
          if (typeof msg.question === 'string' && msg.question.trim()) {
            await this.ask(msg.question.trim().slice(0, MAX_QUESTION));
          }
          return;
        case 'stop':
          this.running?.cancel();
          return;
        case 'copy':
          if (typeof msg.text === 'string') {
            await vscode.env.clipboard.writeText(msg.text);
          }
          return;
        case 'close':
          await this.close();
          return;
        case 'chooseModel':
          await this.chooseModel();
          return;
        case 'openSettings':
          if (this.card?.fix === 'verifyModels') {
            await this.showModelSettings('verify');
          } else {
            await vscode.commands.executeCommand('workbench.action.openSettings', 'contingentWatcher.btw');
          }
          return;
        case 'verify':
          await this.verifyCard();
          return;
      }
    } catch (err) {
      this.log.error(`btw: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Model menu: same as chat / auto (cheapest) / pick a specific model for this window. */
  private async chooseModel(): Promise<void> {
    type Item = vscode.QuickPickItem & { action?: 'chat' | 'auto' | 'pick' | 'cheap' };
    const mode = btwMode();
    const items: Item[] = [
      {
        label: vscode.l10n.t('Same as chat'),
        description: mode === 'chat' && !this.overrideModelId ? vscode.l10n.t('current') : undefined,
        detail: vscode.l10n.t('The model of your current chat session'),
        action: 'chat',
      },
      {
        label: vscode.l10n.t('Auto (cheapest)'),
        description: mode === 'auto' && !this.overrideModelId ? vscode.l10n.t('current') : undefined,
        detail: vscode.l10n.t('The first available model from contingentWatcher.btw.cheapModels'),
        action: 'auto',
      },
      {
        label: vscode.l10n.t('Models for Auto…'),
        detail:
          mode === 'auto'
            ? vscode.l10n.t('Add, remove and order them in the dashboard')
            : vscode.l10n.t('Switches btw to Auto and opens the list in the dashboard'),
        action: 'cheap',
      },
    ];
    if (mode === 'chat') {
      // A one-off model only makes sense in "Same as chat"; in Auto the cheap list decides.
      items.push(
        { label: '', kind: vscode.QuickPickItemKind.Separator },
        { label: vscode.l10n.t('Pick a model…'), detail: vscode.l10n.t('Only for this btw window'), action: 'pick' },
      );
    }
    const pick = await vscode.window.showQuickPick(items, { title: vscode.l10n.t('Model for btw') });
    if (!pick?.action) {
      return;
    }
    if (pick.action === 'cheap') {
      // The list is only used (and shown in the dashboard) in Auto mode.
      if (mode !== 'auto') {
        this.overrideModelId = undefined;
        await setBtwMode('auto');
      }
      await this.showModelSettings('btw');
      return;
    }
    if (pick.action === 'pick') {
      const m = await chooseBtwModel(this.ext, undefined, this.overrideModelId);
      if (!m) {
        return;
      }
      this.overrideModelId = m.id;
    } else {
      this.overrideModelId = undefined;
      await setBtwMode(pick.action);
    }
    await this.refreshHeader();
  }

  /** Answers one question; replaces the previous card. */
  private async ask(question: string): Promise<void> {
    const card = this.newCard({ question });
    await this.stream(card, async (h, token) => {
      const res = await runBtwQuestion(
        this.ext,
        this.log,
        question,
        {
          onStart: (st) => {
            card.context = st.context;
            card.model = st.model.name;
            card.free = st.free;
            card.status = 'streaming';
            this.header = {
              ...this.header,
              title: st.sessionTitle ?? this.header.title,
              model: chipLabel(st.source, st.model.name),
              modelNote: sourceLabel(st.source),
            };
            this.post({ type: 'header', header: this.header });
            h.publish();
          },
          onText: h.onText,
        },
        token,
        { overrideModelId: this.overrideModelId, sessionModelId: this.sessionModelId },
      );
      this.sessionModelId = res.sessionModelId ?? this.sessionModelId;
      return res;
    });
  }

  /** "Verify" on a finished answer: checks that question and answer with a stronger model. */
  private async verifyCard(): Promise<void> {
    const c = this.card;
    if (!c || c.kind === 'verify' || c.status !== 'done' || !c.answer.trim()) {
      return;
    }
    await this.verify({ subject: { question: c.question, answer: c.answer } });
  }

  /** Verifies an answer (or the last chat answer) with a stronger model; replaces the previous card. */
  private async verify(req: VerifyRequest): Promise<void> {
    const card = this.newCard({
      kind: 'verify',
      question: req.subject ? req.subject.question : vscode.l10n.t('Last chat answer'),
      checked: req.subject?.answer,
      focus: req.focus,
    });
    await this.stream(card, async (h, token) => {
      const res = await runVerify(
        this.ext,
        this.log,
        { ...req, sessionModelId: this.sessionModelId },
        {
          onSubject: (subject) => {
            card.question = heading(subject.question) || card.question;
            card.checked = subject.answer;
            h.publish();
          },
          onStart: (st) => {
            card.context = st.context;
            card.model = st.model.name;
            card.free = st.free;
            card.note = st.fallback ? vscode.l10n.t("No model from your verify list is available, so the chat's model checked this answer.") : undefined;
            card.status = 'streaming';
            h.publish();
          },
          onText: h.onText,
        },
        token,
      );
      return res;
    });
  }

  private newCard(init: Partial<BtwCard> & { question: string }): BtwCard {
    return { id: `${Date.now().toString(36)}-${++this.seq}`, answer: '', status: 'thinking', ...init };
  }

  /**
   * Shows `card` (replacing the previous one), runs `run` with a cancellation
   * token and streams its text into the card. The card never stays "thinking".
   */
  private async stream(
    card: BtwCard,
    run: (h: StreamHandle, token: vscode.CancellationToken) => Promise<BtwOutcome>,
  ): Promise<void> {
    this.running?.cancel();
    const cts = new vscode.CancellationTokenSource();
    this.running = cts;
    this.card = card;
    const publish = () => {
      if (this.card === card) {
        this.post({ type: 'card', card });
      }
    };
    publish();

    let pending = '';
    let timer: NodeJS.Timeout | undefined;
    const flush = () => {
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (pending && this.card === card) {
        this.post({ type: 'delta', id: card.id, text: pending, at: card.answer.length - pending.length });
      }
      pending = '';
    };

    try {
      const res = await run(
        {
          publish,
          onText: (fragment) => {
            card.answer += fragment;
            pending += fragment;
            timer ??= setTimeout(flush, DELTA_FLUSH_MS);
          },
        },
        cts.token,
      );
      flush();
      if (res.kind === 'error') {
        card.status = 'error';
        card.error = res.message;
        card.fix = res.fix;
      } else {
        card.status = res.kind === 'cancelled' ? 'cancelled' : 'done';
      }
    } catch (err) {
      card.status = 'error';
      card.error = err instanceof Error ? err.message : String(err);
    } finally {
      flush();
      cts.dispose();
      if (this.running === cts) {
        this.running = undefined;
      }
      publish();
    }
  }

  private html(webview: vscode.Webview): string {
    const nonce = crypto.randomBytes(16).toString('base64');
    const css = webview.asWebviewUri(vscode.Uri.joinPath(this.mediaRoot, 'btw', 'btw.css'));
    const js = webview.asWebviewUri(vscode.Uri.joinPath(this.mediaRoot, 'btw', 'btw.js'));
    const csp = [
      "default-src 'none'",
      `style-src ${webview.cspSource}`,
      `script-src 'nonce-${nonce}'`,
      `img-src ${webview.cspSource} data:`,
      `font-src ${webview.cspSource}`,
    ].join('; ');
    return `<!DOCTYPE html>
<html lang="${vscode.env.language}">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${css}">
<title>${vscode.l10n.t('btw')}</title>
</head>
<body>
<div id="app" aria-busy="true"></div>
<script nonce="${nonce}" src="${js}"></script>
</body>
</html>`;
  }

  dispose(): void {
    this.running?.cancel();
    this.panel?.dispose();
    this.panel = undefined;
    this.disposables.forEach((d) => d.dispose());
  }
}

/** Focus back to the chat input (best effort). */
async function focusChat(): Promise<void> {
  try {
    const commands = await vscode.commands.getCommands(true);
    const target = ['workbench.action.chat.focusInput', 'workbench.panel.chat.view.copilot.focus'].find((c) => commands.includes(c));
    if (target) {
      await vscode.commands.executeCommand(target);
    }
  } catch {
    // best effort
  }
}

function sourceLabel(source: BtwModelSource): string {
  switch (source) {
    case 'session':
      return vscode.l10n.t('Same model as your session');
    case 'auto':
      return vscode.l10n.t('Cheapest available model from your list');
    default:
      return vscode.l10n.t('Chosen by you');
  }
}

/** A chat request as the heading of a verification card: one line, shortened. */
function heading(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length <= MAX_HEADING ? t : `${t.slice(0, MAX_HEADING - 1)}…`;
}

/** Model chip text, e.g. "Same as chat · Claude Sonnet 4.5" or "Auto · GPT-5 mini". */
function chipLabel(source: BtwModelSource, name: string): string {
  const mode = source === 'session' ? vscode.l10n.t('Same as chat') : source === 'auto' ? vscode.l10n.t('Auto') : vscode.l10n.t('Chosen');
  return `${mode} · ${name}`;
}



/** UI strings for the webview (keys are referenced by media/btw/btw.js). */
function webviewStrings(): Record<string, string> {
  return {
    close: vscode.l10n.t('Close (Esc)'),
    noSession: vscode.l10n.t('No active chat session found'),
    chooseModel: vscode.l10n.t('Choose model'),
    modelTitle: vscode.l10n.t('Model for this side question. Click to change.'),
    placeholder: vscode.l10n.t('Ask a side question about this session…'),
    inputLabel: vscode.l10n.t('Side question'),
    hint: vscode.l10n.t('Enter to send · Shift+Enter for a new line · Esc to close'),
    send: vscode.l10n.t('Send'),
    stop: vscode.l10n.t('Stop'),
    copy: vscode.l10n.t('Copy'),
    copyAnswer: vscode.l10n.t('Copy answer'),
    copyCode: vscode.l10n.t('Copy code'),
    copied: vscode.l10n.t('Copied'),
    thinking: vscode.l10n.t('Reading the session…'),
    stopped: vscode.l10n.t('Stopped.'),
    context: vscode.l10n.t('Context: {0}'),
    answerReady: vscode.l10n.t('Answer ready'),
    free: vscode.l10n.t("doesn't use your allowance"),
    openSettings: vscode.l10n.t('Open settings'),
    verify: vscode.l10n.t('Verify'),
    verifyHint: vscode.l10n.t('Check this answer with a stronger model (uses more AI credits)'),
    verification: vscode.l10n.t('Verification'),
    checkedAnswer: vscode.l10n.t('Checked answer'),
    verifying: vscode.l10n.t('Checking with a stronger model…'),
    focus: vscode.l10n.t('Focus: {0}'),
    verifyReady: vscode.l10n.t('Verification ready'),
    emptyTitle: vscode.l10n.t('Ask anything about the current session.'),
    emptyBody: vscode.l10n.t(
      "Answered right away from the chat, the agent's changes and your editor. The agent keeps working, and nothing is added to the chat.",
    ),
  };
}
