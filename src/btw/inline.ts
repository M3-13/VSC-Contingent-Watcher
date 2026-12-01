/**
 * btw as an inline popup in the editor (Comments API): a thread at the cursor
 * with the question and the streamed answer; its reply box asks the next side
 * question. Uses the same context and model logic as the btw window.
 */
import * as vscode from 'vscode';
import { inlineTarget } from './detect';
import { BtwOutcome, BtwStart, runBtwQuestion } from './run';

export const INLINE_CONTROLLER_ID = 'contingentWatcher.btw';
const UPDATE_MS = 120;

class BtwComment implements vscode.Comment {
  mode = vscode.CommentMode.Preview;
  constructor(
    public body: string | vscode.MarkdownString,
    public author: vscode.CommentAuthorInformation,
    public label?: string,
  ) {}
}

export class BtwInline implements vscode.Disposable {
  private readonly controller: vscode.CommentController;
  private thread?: vscode.CommentThread;
  private running?: vscode.CancellationTokenSource;
  private readonly you: vscode.CommentAuthorInformation;
  private readonly btw: vscode.CommentAuthorInformation;

  constructor(
    private readonly ext: vscode.ExtensionContext,
    private readonly log: vscode.LogOutputChannel,
  ) {
    this.controller = vscode.comments.createCommentController(INLINE_CONTROLLER_ID, vscode.l10n.t('btw'));
    this.controller.options = {
      prompt: vscode.l10n.t('Ask a side question…'),
      placeHolder: vscode.l10n.t('Ask a side question about this session…'),
    };
    this.you = { name: vscode.l10n.t('You') };
    this.btw = { name: 'btw', iconPath: vscode.Uri.joinPath(ext.extensionUri, 'media', 'activitybar.svg') };
  }

  /** True if the active editor can show an inline popup. */
  canShow(): boolean {
    const ed = vscode.window.activeTextEditor;
    return inlineTarget(ed ? { scheme: ed.document.uri.scheme } : undefined) === 'inline';
  }

  /** Opens an empty popup at the cursor; its reply box takes the question. False if no suitable editor. */
  open(): boolean {
    return !!this.createThread([]);
  }

  /** Asks `question` in a new popup at the cursor. False if no suitable editor. */
  ask(question: string): boolean {
    const thread = this.createThread([]);
    if (!thread) {
      return false;
    }
    void this.answer(thread, question);
    return true;
  }

  /** A question typed into the popup's reply box (command from the comment widget). */
  async reply(reply: vscode.CommentReply | undefined): Promise<void> {
    const text = reply?.text?.trim();
    if (!reply || !text || reply.thread !== this.thread) {
      return;
    }
    await this.answer(reply.thread, text.slice(0, 4000));
  }

  /** Closes the popup (✕ in its title or Esc). */
  close(thread?: vscode.CommentThread): void {
    if (!thread || thread === this.thread) {
      this.running?.cancel();
      this.thread?.dispose();
      this.thread = undefined;
    }
  }

  private createThread(comments: vscode.Comment[]): vscode.CommentThread | undefined {
    const ed = vscode.window.activeTextEditor;
    if (!ed || !this.canShow()) {
      return undefined;
    }
    this.close();
    const line = ed.selection.isEmpty ? ed.selection.active.line : ed.selection.end.line;
    const thread = this.controller.createCommentThread(ed.document.uri, new vscode.Range(line, 0, line, 0), comments);
    thread.label = vscode.l10n.t('btw');
    thread.contextValue = 'btw';
    thread.canReply = true;
    thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
    this.thread = thread;
    return thread;
  }

  private async answer(thread: vscode.CommentThread, question: string): Promise<void> {
    this.running?.cancel();
    const cts = new vscode.CancellationTokenSource();
    this.running = cts;
    const before = [...thread.comments];
    const q = new BtwComment(question, this.you);
    const a = new BtwComment(new vscode.MarkdownString(`_${vscode.l10n.t('Reading the session…')}_`), this.btw);
    let text = '';
    let start: BtwStart | undefined;
    let timer: NodeJS.Timeout | undefined;
    const render = (outcome?: BtwOutcome) => {
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (this.thread !== thread) {
        return;
      }
      const md = new vscode.MarkdownString(text || (outcome ? '' : `_${vscode.l10n.t('Reading the session…')}_`));
      md.isTrusted = { enabledCommands: ['workbench.action.openSettings'] };
      if (outcome?.kind === 'error') {
        md.appendMarkdown(`${text ? '\n\n' : ''}⚠ `).appendText(outcome.message);
        if (outcome.fix === 'openSettings') {
          md.appendMarkdown(
            ` [${vscode.l10n.t('Open settings')}](command:workbench.action.openSettings?${encodeURIComponent(JSON.stringify(['contingentWatcher.btw']))})`,
          );
        }
      } else if (outcome?.kind === 'cancelled') {
        md.appendMarkdown(`\n\n_${vscode.l10n.t('Stopped.')}_`);
      }
      if (outcome && start) {
        const parts = [vscode.l10n.t('Context: {0}', start.context), start.model.name];
        if (start.free) {
          parts.push(vscode.l10n.t("doesn't use your allowance"));
        }
        md.appendMarkdown('\n\n---\n\n').appendText(parts.join(' · '));
      }
      a.body = md;
      a.label = start ? start.model.name : undefined;
      thread.comments = [...before, q, a];
    };
    render();
    const res = await runBtwQuestion(
      this.ext,
      this.log,
      question,
      {
        onStart: (st) => {
          start = st;
          render();
        },
        onText: (f) => {
          text += f;
          timer ??= setTimeout(() => render(), UPDATE_MS);
        },
      },
      cts.token,
    );
    render(res);
    cts.dispose();
    if (this.running === cts) {
      this.running = undefined;
    }
  }

  dispose(): void {
    this.close();
    this.controller.dispose();
  }
}
