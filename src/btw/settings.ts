/**
 * Pure btw settings logic: model mode, cheap-model matching, open-in target,
 * migration of old settings and the list of included (0x) model families.
 * No vscode import (unit-testable).
 */
import { LmInfo } from './modelMatch';

/** "chat": the working session's model. "auto": the cheapest available model from the cheap list. */
export type BtwMode = 'chat' | 'auto';
export type BtwOpenIn = 'side' | 'window' | 'inline';

/** Default for `contingentWatcher.btw.cheapModels`, cheapest first. */
export const DEFAULT_CHEAP_MODELS: readonly string[] = ['gpt-5-mini', 'gpt-4.1', 'gpt-4o-mini', 'gpt-4o', 'claude-haiku', 'gemini-flash'];

/**
 * Model families that are included in paid Copilot plans (multiplier 0x), so they
 * don't use the premium allowance. Prefix match: "gpt-4o" also covers "gpt-4o-mini".
 */
export const INCLUDED_FAMILIES: readonly string[] = ['gpt-5-mini', 'gpt-4.1', 'gpt-4o'];

/** Setting value → mode; the old value "included" means "auto". */
export function btwModeOf(value: unknown): BtwMode {
  const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return v === 'auto' || v === 'included' ? 'auto' : 'chat';
}

export function openInOf(value: unknown): BtwOpenIn {
  return value === 'window' || value === 'inline' ? value : 'side';
}

/** Trimmed, unique, non-empty strings; undefined if `value` is not a list. */
export function cleanModelList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  return [...new Set(value.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean))];
}

/** The cheap list to use: the setting if it has entries, else the defaults. */
export function cheapModelsOf(value: unknown): string[] {
  const list = cleanModelList(value);
  return list && list.length ? list : [...DEFAULT_CHEAP_MODELS];
}

const tokens = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/^.*\//, '')
    .split(/[-_\s]+/)
    .filter(Boolean);

/**
 * Does a model family match a cheap-list entry? The entry's parts must appear in
 * order, starting with the first: "claude-haiku" matches "claude-haiku-4.5",
 * "gemini-flash" matches "gemini-2.5-flash", but "gpt-5-mini" does not match "gpt-5".
 */
export function matchesCheap(family: string, entry: string): boolean {
  const f = tokens(family);
  const e = tokens(entry);
  if (!e.length || !f.length || f[0] !== e[0]) {
    return false;
  }
  let i = 1;
  for (let j = 1; j < f.length && i < e.length; j++) {
    if (f[j] === e[i]) {
      i++;
    }
  }
  return i === e.length;
}

/**
 * The first available model for the cheap list, in list order (exact family or id
 * first, then the closest match). Undefined if none: never a premium fallback.
 */
export function chooseCheapModel<T extends LmInfo>(models: readonly T[], list: readonly string[]): T | undefined {
  const lc = (s: string | undefined) => (s ?? '').trim().toLowerCase();
  for (const entry of list) {
    const e = lc(entry);
    const exact = models.find((m) => lc(m.family) === e || lc(m.id) === e);
    if (exact) {
      return exact;
    }
    const hits = models.filter((m) => matchesCheap(m.family, entry) || matchesCheap(m.id, entry));
    if (hits.length) {
      return [...hits].sort((a, b) => a.family.length - b.family.length)[0];
    }
  }
  return undefined;
}

/** True if the model is an included (0x) model, i.e. it doesn't use the premium allowance. */
export function isIncludedModel(m: Pick<LmInfo, 'family' | 'id'>): boolean {
  const ok = (s: string) => {
    const v = s.trim().toLowerCase().replace(/^.*\//, '');
    return INCLUDED_FAMILIES.some((p) => v === p || v.startsWith(p + '-'));
  };
  return ok(m.family) || ok(m.id);
}

export interface ScopeValues<T> {
  globalValue?: T;
  workspaceValue?: T;
}

/**
 * Migration of `contingentWatcher.chat.preferredModels` (old "free models" list)
 * to `contingentWatcher.btw.cheapModels`: per scope, copy the old list if the new
 * one isn't set there. Returns the writes to do (and the old keys to remove).
 */
export function planCheapModelsMigration(
  oldValues: ScopeValues<unknown>,
  newValues: ScopeValues<unknown>,
): { scope: 'global' | 'workspace'; value?: string[] }[] {
  const out: { scope: 'global' | 'workspace'; value?: string[] }[] = [];
  for (const scope of ['global', 'workspace'] as const) {
    const old = cleanModelList(scope === 'global' ? oldValues.globalValue : oldValues.workspaceValue);
    if (!old) {
      continue;
    }
    const cur = scope === 'global' ? newValues.globalValue : newValues.workspaceValue;
    out.push({ scope, value: cur === undefined && old.length ? old : undefined });
  }
  return out;
}
