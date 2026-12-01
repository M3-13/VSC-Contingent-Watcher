/**
 * Pure helpers for routing /btw from the chat into the btw window: spotting NEW
 * /btw requests in session files and de-duplicating the two triggers (the
 * #btw tool and the session watcher). No vscode import (unit-testable).
 */
import type { BtwRequest } from './chatSessionParse';

/** A /btw request older than this (by its timestamp) is not acted upon. */
export const MAX_REQUEST_AGE_MS = 2 * 60 * 1000;

/**
 * Remembers which /btw requests were already seen per session file. Requests
 * that existed before the extension started are never acted upon: a file that
 * was last written before the start is "primed" on first sight.
 */
export class BtwRequestTracker {
  private readonly seen = new Map<string, Set<string>>();

  constructor(
    private readonly startedAt: number,
    private readonly maxAgeMs = MAX_REQUEST_AGE_MS,
  ) {}

  /** Returns the requests of `file` that are new since the last scan. */
  scan(file: string, fileMtime: number, requests: readonly BtwRequest[], now: number): BtwRequest[] {
    let known = this.seen.get(file);
    const firstSight = !known;
    if (!known) {
      known = new Set();
      this.seen.set(file, known);
    }
    const out: BtwRequest[] = [];
    for (const r of requests) {
      const id = `${r.key}\u0000${r.question}`;
      if (known.has(id)) {
        continue;
      }
      known.add(id);
      if (r.timestamp !== undefined) {
        if (r.timestamp >= this.startedAt - 1000 && now - r.timestamp <= this.maxAgeMs) {
          out.push(r);
        }
      } else if (!(firstSight && fileMtime < this.startedAt)) {
        out.push(r);
      }
    }
    return out;
  }
}

/** Normalised form of a side question for de-duplication. */
export function normalizeQuestion(q: string): string {
  return q
    .replace(/^\s*(?:[/#]btw\b|btw\s*:)\s*/i, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[\s?!.…]+$/u, '')
    .trim();
}

/** The same question within `windowMs` runs only once. */
export class BtwDeduper {
  private readonly last = new Map<string, number>();

  constructor(private readonly windowMs = 60_000) {}

  shouldRun(question: string, now: number): boolean {
    const key = normalizeQuestion(question);
    for (const [k, t] of this.last) {
      if (now - t > this.windowMs) {
        this.last.delete(k);
      }
    }
    const t = this.last.get(key);
    if (t !== undefined && now - t <= this.windowMs) {
      return false;
    }
    this.last.set(key, now);
    return true;
  }
}

export type InlineTarget = 'inline' | 'window';

/** Inline popups need a normal text editor; otherwise the side window is used. */
export function inlineTarget(editor: { scheme: string } | undefined): InlineTarget {
  if (!editor) {
    return 'window';
  }
  return ['file', 'untitled', 'vscode-remote', 'vscode-vfs', 'vscode-userdata'].includes(editor.scheme) ? 'inline' : 'window';
}
