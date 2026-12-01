/**
 * Usage report: attributes each quota increase to the Copilot chat requests
 * made since the previous refresh (read from VS Code's local chat session
 * files of all workspaces) and keeps the result in globalState. Stores no
 * prompt or response text: session id, short title, model, date, amount.
 */
import * as vscode from 'vscode';
import { allSessionDirs, listSessionFiles } from './btw/context';
import { parseSessionUsage } from './btw/chatSessionParse';
import { addRecords, attributeUsage, buildUsageReport, isRecord, UsageRecord, UsageReportData, WindowRequest } from './core/usage';
import { QuotaUnit } from './core/types';

const K_RECORDS = 'usageRecords';
/** Session files larger than this are not read. */
const MAX_FILE_BYTES = 64 * 1024 * 1024;
/** Read at most this many session files per refresh. */
const MAX_FILES = 40;

export class UsageReport implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  /** Serialises writes (two refreshes must not overwrite each other's records). */
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly ext: vscode.ExtensionContext,
    private readonly mem: vscode.Memento,
    private readonly log: vscode.LogOutputChannel,
    private enabled: boolean,
  ) {}

  setEnabled(on: boolean): void {
    this.enabled = on;
  }

  get records(): UsageRecord[] {
    const r = this.mem.get<unknown>(K_RECORDS, []);
    return Array.isArray(r) ? r.filter(isRecord) : [];
  }

  report(now: number, unit: QuotaUnit): UsageReportData {
    return buildUsageReport(this.records, now, unit);
  }

  /** Attributes `delta` (used since the snapshot at `from`) to the chat requests in (from, to]. */
  record(delta: number, from: number, to: number, unit: QuotaUnit): Promise<void> {
    if (!this.enabled || !(delta > 0)) {
      return Promise.resolve();
    }
    const run = this.queue.then(async () => {
      let requests: WindowRequest[] = [];
      try {
        requests = await this.requestsBetween(from, to);
      } catch (err) {
        this.log.warn(`usage report: chat sessions unavailable (${err instanceof Error ? err.message : String(err)})`);
      }
      const added = attributeUsage(delta, requests, from, to, unit);
      const sessions = new Set(added.map((r) => r.s).filter(Boolean)).size;
      this.log.info(`usage report: ${delta} ${unit} → ${sessions ? `${sessions} chat session(s)` : 'outside chat'}`);
      await this.mem.update(K_RECORDS, addRecords(this.records, added, to));
      this.changed.fire();
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async requestsBetween(from: number, to: number): Promise<WindowRequest[]> {
    const dirs = await allSessionDirs(this.ext);
    const files = (await Promise.all(dirs.map(listSessionFiles)))
      .flat()
      // Written after the window started (a running agent request may have started earlier).
      .filter((f) => f.mtime > from && f.size <= MAX_FILE_BYTES)
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, MAX_FILES);
    const out: WindowRequest[] = [];
    for (const f of files) {
      let text: string;
      try {
        text = Buffer.from(await vscode.workspace.fs.readFile(f.uri)).toString('utf8');
      } catch {
        continue;
      }
      const s = parseSessionUsage(text);
      if (!s) {
        continue;
      }
      const id = s.id ?? f.name.replace(/\.jsonl?$/i, '');
      s.requests.forEach((r, i) => {
        // Older formats have no timestamps: the newest request finished when the file was written.
        const time = r.time ?? (i === s.requests.length - 1 ? f.mtime : undefined);
        if (time !== undefined && time > from && time <= to) {
          out.push({ session: id, title: s.title, model: r.model, time, weight: r.weight, multiplier: r.multiplier });
        }
      });
    }
    return out;
  }

  dispose(): void {
    this.changed.dispose();
  }
}
