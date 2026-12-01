/**
 * Model-independent route for /btw typed in the Copilot chat: watches VS Code's
 * local chat session storage and reports NEW /btw requests (typed or as the
 * btw prompt file). Works in every chat mode, even when the model does not call
 * the #btw tool. Requests that existed before VS Code started are ignored.
 */
import * as vscode from 'vscode';
import { btwRequests, parseSessionObject } from './chatSessionParse';
import { listSessionFiles, sessionDirs } from './context';
import { BtwRequestTracker } from './detect';

const MAX_BYTES = 64 * 1024 * 1024;
const DEBOUNCE_MS = 250;
const FAST_POLL_MS = 2000;
const SLOW_POLL_MS = 10000;
/** Poll fast for this long after a session file changed. */
const FAST_FOR_MS = 60000;
/** Only files written in the last few minutes are scanned by the poll. */
const RECENT_MS = 5 * 60 * 1000;

export class BtwSessionWatcher implements vscode.Disposable {
  private readonly tracker = new BtwRequestTracker(Date.now());
  private readonly mtimes = new Map<string, number>();
  private readonly pending = new Map<string, NodeJS.Timeout>();
  private readonly disposables: vscode.Disposable[] = [];
  private timer?: NodeJS.Timeout;
  private fastUntil = 0;
  private disposed = false;

  constructor(
    private readonly ext: vscode.ExtensionContext,
    private readonly log: vscode.LogOutputChannel,
    private readonly onQuestion: (question: string, session: string) => void,
  ) {
    for (const dir of sessionDirs(ext)) {
      try {
        const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(dir, '*.{json,jsonl}'));
        this.disposables.push(w, w.onDidChange((u) => this.schedule(u)), w.onDidCreate((u) => this.schedule(u)));
      } catch (err) {
        log.warn(`btw: cannot watch chat sessions (${err instanceof Error ? err.message : String(err)})`);
      }
    }
    this.plan(SLOW_POLL_MS);
  }

  private plan(ms: number): void {
    if (this.disposed) {
      return;
    }
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => void this.poll(), ms);
    this.timer.unref?.();
  }

  private schedule(uri: vscode.Uri): void {
    this.fastUntil = Date.now() + FAST_FOR_MS;
    const key = uri.toString();
    const t = this.pending.get(key);
    if (t) {
      clearTimeout(t);
    }
    const nt = setTimeout(() => {
      this.pending.delete(key);
      void this.scan(uri);
    }, DEBOUNCE_MS);
    nt.unref?.();
    this.pending.set(key, nt);
    this.plan(FAST_POLL_MS);
  }

  /** Fallback when file events don't arrive: re-scan recently written session files. */
  private async poll(): Promise<void> {
    try {
      const now = Date.now();
      for (const dir of sessionDirs(this.ext)) {
        for (const f of (await listSessionFiles(dir)).slice(0, 20)) {
          if (now - f.mtime > RECENT_MS) {
            break;
          }
          if (this.mtimes.get(f.uri.toString()) !== f.mtime) {
            this.fastUntil = now + FAST_FOR_MS;
            await this.scan(f.uri, f.mtime, f.size);
          }
        }
      }
    } catch {
      // ignore
    }
    this.plan(Date.now() < this.fastUntil ? FAST_POLL_MS : SLOW_POLL_MS);
  }

  /** Reads one session file and reports its new /btw requests. Exposed for tests. */
  async scan(uri: vscode.Uri, mtime?: number, size?: number): Promise<void> {
    try {
      if (mtime === undefined || size === undefined) {
        const st = await vscode.workspace.fs.stat(uri);
        mtime = st.mtime;
        size = st.size;
      }
      this.mtimes.set(uri.toString(), mtime);
      if (size > MAX_BYTES) {
        return;
      }
      const text = Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');
      const session = parseSessionObject(text);
      if (!session) {
        return;
      }
      const name = uri.path.split('/').pop() ?? uri.path;
      for (const r of this.tracker.scan(uri.toString(), mtime, btwRequests(session), Date.now())) {
        this.log.info(`btw: detected /btw in session ${name}`);
        this.onQuestion(r.question, name);
      }
    } catch {
      // unreadable or partially written: the next change or poll retries
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.pending.forEach((t) => clearTimeout(t));
    this.disposables.forEach((d) => d.dispose());
  }
}
