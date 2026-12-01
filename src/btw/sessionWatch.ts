/**
 * Model-independent route for /btw and /verify typed in the Copilot chat:
 * watches the local chat session storage (VS Code's own for the Local harness,
 * the Copilot harness' event logs) and reports NEW /btw and /verify requests
 * (typed, as skill or as the old prompt file). Works in every chat mode, even
 * when the model does not call the #btw / #verify tool. Requests that existed
 * before VS Code started are ignored.
 */
import { promises as fs } from 'fs';
import * as vscode from 'vscode';
import { btwRequests, parseSessionObject, verifyRequests } from './chatSessionParse';
import { copilotSessionRoot, listChatSessionFiles, sessionDirs } from './context';
import { BtwRequestTracker } from './detect';

const MAX_BYTES = 64 * 1024 * 1024;
/** First read of a Copilot harness log reads at most its last bytes. */
const TAIL_BYTES = 4 * 1024 * 1024;

function isEventLog(uri: vscode.Uri): boolean {
  return uri.scheme === 'file' && uri.path.endsWith('/events.jsonl');
}
const DEBOUNCE_MS = 250;
const FAST_POLL_MS = 2000;
const SLOW_POLL_MS = 10000;
/** Poll fast for this long after a session file changed. */
const FAST_FOR_MS = 60000;
/** Only files written in the last few minutes are scanned by the poll. */
const RECENT_MS = 5 * 60 * 1000;

export class BtwSessionWatcher implements vscode.Disposable {
  private readonly tracker = new BtwRequestTracker(Date.now());
  private readonly verifyTracker = new BtwRequestTracker(Date.now());
  private readonly mtimes = new Map<string, number>();
  private readonly offsets = new Map<string, number>();
  private readonly pending = new Map<string, NodeJS.Timeout>();
  private readonly disposables: vscode.Disposable[] = [];
  private timer?: NodeJS.Timeout;
  private fastUntil = 0;
  private disposed = false;

  constructor(
    private readonly ext: vscode.ExtensionContext,
    private readonly log: vscode.LogOutputChannel,
    private readonly onQuestion: (question: string, session: string) => void,
    /** A new /verify request; `focus` is the text after /verify ('' if none). */
    private readonly onVerify: (focus: string, session: string) => void = () => undefined,
  ) {
    for (const dir of sessionDirs(ext)) {
      try {
        const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(dir, '*.{json,jsonl}'));
        this.disposables.push(w, w.onDidChange((u) => this.schedule(u)), w.onDidCreate((u) => this.schedule(u)));
      } catch (err) {
        log.warn(`btw: cannot watch chat sessions (${err instanceof Error ? err.message : String(err)})`);
      }
    }
    // Copilot harness (default in current VS Code): <copilot home>/session-state/<id>/events.jsonl
    const root = copilotSessionRoot();
    try {
      const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, '*/events.jsonl'));
      this.disposables.push(w, w.onDidChange((u) => this.schedule(u)), w.onDidCreate((u) => this.schedule(u)));
    } catch (err) {
      log.warn(`btw: cannot watch Copilot sessions (${err instanceof Error ? err.message : String(err)})`);
    }
    log.info(`btw: watching chat sessions in ${[...sessionDirs(ext), root].map((u) => u.fsPath).join(', ')}`);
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
      for (const f of (await listChatSessionFiles(this.ext)).slice(0, 20)) {
        if (now - f.mtime > RECENT_MS) {
          break;
        }
        if (this.mtimes.get(f.uri.toString()) !== f.mtime) {
          this.fastUntil = now + FAST_FOR_MS;
          await this.scan(f.uri, f.mtime, f.size);
        }
      }
    } catch {
      // ignore
    }
    this.plan(Date.now() < this.fastUntil ? FAST_POLL_MS : SLOW_POLL_MS);
  }

  /** Reads one session file and reports its new /btw and /verify requests. Exposed for tests. */
  async scan(uri: vscode.Uri, mtime?: number, size?: number): Promise<void> {
    try {
      if (mtime === undefined || size === undefined) {
        const st = await vscode.workspace.fs.stat(uri);
        mtime = st.mtime;
        size = st.size;
      }
      this.mtimes.set(uri.toString(), mtime);
      if (size > MAX_BYTES && !isEventLog(uri)) {
        return;
      }
      const text = await this.read(uri, size);
      const session = text === undefined ? undefined : parseSessionObject(text);
      if (!session) {
        return;
      }
      const name = isEventLog(uri) ? uri.path.split('/').slice(-2).join('/') : uri.path.split('/').pop() ?? uri.path;
      for (const r of this.tracker.scan(uri.toString(), mtime, btwRequests(session), Date.now())) {
        this.log.info(`btw: detected /btw in session ${name}`);
        this.onQuestion(r.question, name);
      }
      for (const r of this.verifyTracker.scan(uri.toString(), mtime, verifyRequests(session), Date.now())) {
        this.log.info(`btw: detected /verify in session ${name}`);
        this.onVerify(r.question, name);
      }
    } catch {
      // unreadable or partially written: the next change or poll retries
    }
  }

  /**
   * Copilot harness logs are append-only and can be large: after the first
   * read only the appended lines are read. Other files are read whole.
   */
  private async read(uri: vscode.Uri, size: number): Promise<string | undefined> {
    const key = uri.toString();
    if (!isEventLog(uri)) {
      return Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');
    }
    // First read of a big log: its tail is enough (requests carry timestamps).
    const from = this.offsets.get(key) ?? Math.max(0, size - TAIL_BYTES);
    const start = from <= size ? from : 0;
    if (start === size) {
      return undefined;
    }
    const fh = await fs.open(uri.fsPath, 'r');
    try {
      const buf = Buffer.alloc(size - start);
      const { bytesRead } = await fh.read(buf, 0, buf.length, start);
      const chunk = buf.subarray(0, bytesRead);
      // Only complete lines; a partly written last line is read again next time.
      const end = chunk.lastIndexOf(0x0a) + 1;
      this.offsets.set(key, start + end);
      return end > 0 ? chunk.subarray(0, end).toString('utf8') : undefined;
    } finally {
      await fh.close();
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
