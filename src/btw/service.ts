/**
 * Entry point for btw: routes the shortcut, the inline command, the #btw tool
 * and /btw detected in the chat session to the btw window or the inline popup
 * (per `contingentWatcher.btw.openIn`), and de-duplicates /btw that arrives
 * through both the tool and the session watcher.
 */
import * as vscode from 'vscode';
import { BtwWindow } from './btwWindow';
import { BtwDeduper } from './detect';
import { BtwInline } from './inline';
import { BtwSessionWatcher } from './sessionWatch';
import { openInOf } from './settings';

export class BtwService implements vscode.Disposable {
  readonly window: BtwWindow;
  readonly inline: BtwInline;
  readonly watcher: BtwSessionWatcher;
  private readonly dedupe = new BtwDeduper();

  constructor(
    ext: vscode.ExtensionContext,
    private readonly log: vscode.LogOutputChannel,
  ) {
    this.window = new BtwWindow(ext, log);
    this.inline = new BtwInline(ext, log);
    this.watcher = new BtwSessionWatcher(ext, log, (q) => void this.askFromChat(q, 'session'));
  }

  private openIn() {
    return openInOf(vscode.workspace.getConfiguration('contingentWatcher').get('btw.openIn'));
  }

  /** Shortcut / dashboard "Ask btw": the window (focused input) or the inline popup. */
  async openShortcut(): Promise<void> {
    if (this.openIn() === 'inline' && this.inline.open()) {
      return;
    }
    const ed = vscode.window.activeTextEditor;
    await this.window.open(ed && !ed.selection.isEmpty ? vscode.l10n.t('About the selection: ') : undefined);
  }

  /** "btw: Ask inline": always the inline popup (falls back to the window without an editor). */
  async openInline(): Promise<void> {
    if (!this.inline.open()) {
      await this.window.open();
    }
  }

  /** A /btw question from the chat (tool or session watcher). Returns false if deduplicated. */
  async askFromChat(question: string, source: 'tool' | 'session'): Promise<boolean> {
    if (!this.dedupe.shouldRun(question, Date.now())) {
      this.log.info(`btw: deduped (${source})`);
      return false;
    }
    if (this.openIn() === 'inline' && this.inline.ask(question)) {
      return true;
    }
    await this.window.askFromChat(question);
    return true;
  }

  dispose(): void {
    this.watcher.dispose();
    this.inline.dispose();
    this.window.dispose();
  }
}
