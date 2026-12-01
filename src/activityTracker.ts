import * as path from 'path';
import * as vscode from 'vscode';
import {
  ActivityKey,
  ActivityState,
  addActiveTime,
  addUsage,
  attributesUsage,
  CommitInfo,
  countsAsActive,
  emptyState,
  isNoteworthyCommit,
  migrate,
  noteCommit,
  setHead,
} from './core/activity';

const K_ITEMS = 'activity';
const TICK_MS = 30_000;

/** Minimal subset of the built-in git extension API (vscode.git, API v1). */
interface GitCommit {
  hash: string;
  message: string;
  parents: string[];
  authorEmail?: string;
  authorDate?: Date;
  commitDate?: Date;
}
interface GitRepository {
  rootUri: vscode.Uri;
  state: { HEAD?: { name?: string; commit?: string }; onDidChange: vscode.Event<void> };
  getCommit(ref: string): Promise<GitCommit>;
  getConfig?(key: string): Promise<string>;
  getGlobalConfig?(key: string): Promise<string>;
}
interface GitApi {
  repositories: GitRepository[];
  getRepository(uri: vscode.Uri): GitRepository | null;
  onDidOpenRepository?: vscode.Event<GitRepository>;
}

/**
 * Records active editor time and allowance usage per repo + branch + local
 * day (WakaTime-style heartbeats): activity is typing, saving, selection
 * changes and editor switches; a 30 s tick counts while the window is
 * focused and the last activity is at most 5 minutes old. New usage goes to
 * the repo/branch active within the last 20 minutes. New HEAD commits are
 * remembered as the branch's latest commit subjects. Everything stays local
 * (globalState).
 */
export class ActivityTracker implements vscode.Disposable {
  private state: ActivityState;
  private lastSignal = Date.now();
  private timer: NodeJS.Timeout | undefined;
  private git: GitApi | undefined;
  /** Serialises HEAD checks per repository root. */
  private readonly checking = new Map<string, Promise<void>>();
  private readonly watched = new Set<string>();
  private readonly disposables: vscode.Disposable[] = [];
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;

  private paused: boolean;

  constructor(
    private readonly mem: vscode.Memento,
    private enabled: boolean,
    paused = false,
  ) {
    this.paused = paused;
    this.state = migrate(mem.get<unknown>(K_ITEMS));
    const signal = () => (this.lastSignal = Date.now());
    this.disposables.push(
      vscode.workspace.onDidChangeTextDocument((e) => e.document.uri.scheme === 'file' && signal()),
      vscode.workspace.onDidSaveTextDocument(signal),
      vscode.window.onDidChangeActiveTextEditor(signal),
      vscode.window.onDidChangeTextEditorSelection(signal),
      this.changed,
    );
    void this.initGit();
    this.setEnabled(enabled, paused);
  }

  /** Recording is on and not paused. */
  private get recording(): boolean {
    return this.enabled && !this.paused;
  }

  private async initGit(): Promise<void> {
    try {
      const ext = vscode.extensions.getExtension<{ getAPI(v: 1): GitApi }>('vscode.git');
      const exports = ext ? (ext.isActive ? ext.exports : await ext.activate()) : undefined;
      this.git = exports?.getAPI(1);
    } catch {
      this.git = undefined;
    }
    if (!this.git) {
      return;
    }
    this.git.repositories.forEach((r) => this.watch(r));
    if (this.git.onDidOpenRepository) {
      this.disposables.push(this.git.onDidOpenRepository((r) => this.watch(r)));
    }
  }

  private watch(repo: GitRepository): void {
    const root = repo.rootUri.fsPath;
    if (this.watched.has(root)) {
      return;
    }
    this.watched.add(root);
    this.disposables.push(repo.state.onDidChange(() => void this.checkHead(repo)));
    void this.checkHead(repo);
  }

  /** Remembers the new HEAD commit's subject for the branch when HEAD moved. */
  private checkHead(repo: GitRepository): Promise<void> {
    const root = repo.rootUri.fsPath;
    const next = (this.checking.get(root) ?? Promise.resolve()).then(() => this.doCheckHead(repo)).catch(() => undefined);
    this.checking.set(root, next);
    return next;
  }

  private async doCheckHead(repo: GitRepository): Promise<void> {
    const root = repo.rootUri.fsPath;
    const head = repo.state.HEAD?.commit;
    const prev = this.state.heads[root];
    if (!head || head === prev) {
      return;
    }
    if (this.recording && prev) {
      const c = await this.commit(repo, head).catch(() => undefined);
      const email = (await repo.getConfig?.('user.email').catch(() => '')) || (await repo.getGlobalConfig?.('user.email').catch(() => ''));
      if (c && isNoteworthyCommit(c, email || undefined, Date.now())) {
        this.state = noteCommit(this.state, this.keyFor(repo), c, Date.now());
      }
    }
    this.state = setHead(this.state, root, head);
    await this.save();
  }

  private async commit(repo: GitRepository, hash: string): Promise<CommitInfo | undefined> {
    const c = await repo.getCommit(hash);
    if (!c) {
      return undefined;
    }
    const date = c.commitDate ?? c.authorDate;
    return { hash: c.hash, message: c.message ?? '', parents: c.parents ?? [], authorEmail: c.authorEmail, time: date ? new Date(date).getTime() : undefined };
  }

  setEnabled(enabled: boolean, paused = this.paused): void {
    this.enabled = enabled;
    this.paused = paused;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    if (this.recording) {
      this.timer = setInterval(() => void this.tick(), TICK_MS);
      this.timer.unref?.();
    }
  }

  private repository(): GitRepository | undefined {
    const uri = vscode.window.activeTextEditor?.document.uri;
    return (uri && this.git?.getRepository(uri)) || this.git?.repositories[0];
  }

  private keyFor(repo: GitRepository): ActivityKey {
    return { repo: path.basename(repo.rootUri.fsPath), branch: repo.state.HEAD?.name ?? 'HEAD' };
  }

  /** The branch/repo currently worked on. */
  currentKey(): ActivityKey | undefined {
    const repo = this.repository();
    if (repo) {
      return this.keyFor(repo);
    }
    const folder = vscode.workspace.workspaceFolders?.[0];
    return folder ? { repo: folder.name } : undefined;
  }

  private async tick(): Promise<void> {
    const now = Date.now();
    if (!this.recording || !countsAsActive(now, this.lastSignal, vscode.window.state.focused)) {
      return;
    }
    const next = addActiveTime(this.state, this.currentKey(), now, TICK_MS);
    if (next !== this.state) {
      this.state = next;
      await this.save();
    }
  }

  /** Attributes newly used allowance to the repo/branch worked on recently. */
  async recordUsage(delta: number): Promise<void> {
    if (!this.recording || !(delta > 0)) {
      return;
    }
    const now = Date.now();
    // Fallback (no tick yet): the current repo/branch, if the user was active recently.
    const next = addUsage(this.state, now, delta, attributesUsage(now, this.lastSignal) ? this.currentKey() : undefined);
    if (next !== this.state) {
      this.state = next;
      await this.save();
    }
  }

  async clear(): Promise<void> {
    // Keep the known HEADs, so the next commit is still detected.
    this.state = { ...emptyState(), heads: this.state.heads };
    await this.save();
  }

  private async save(): Promise<void> {
    await this.mem.update(K_ITEMS, this.state);
    this.changed.fire();
  }

  snapshot(): ActivityState {
    return this.state;
  }

  dispose(): void {
    if (this.timer) {
      clearInterval(this.timer);
    }
    this.disposables.forEach((d) => d.dispose());
  }
}
