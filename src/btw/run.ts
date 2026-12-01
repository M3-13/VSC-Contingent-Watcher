/**
 * Answers one btw side question: gathers the context, picks the model by the
 * configured mode and streams the answer into a sink (the btw window or the
 * inline popup). Never throws.
 */
import * as vscode from 'vscode';
import { streamBtwAnswer } from './answer';
import { gatherBtwContext } from './context';
import { BtwModelSource, resolveBtwModel } from './model';
import { SummaryLabels, buildBtwPrompt, describeSummary } from './prompt';
import { isIncludedModel } from './settings';

export interface BtwStart {
  /** e.g. "session (6 turns) · diff (3 files) · 3 files · editor". */
  context: string;
  model: vscode.LanguageModelChat;
  source: BtwModelSource;
  /** Included (0x) model: doesn't use the allowance. */
  free: boolean;
  sessionTitle?: string;
}

export type BtwOutcome =
  | { kind: 'done' }
  | { kind: 'cancelled' }
  | { kind: 'error'; message: string; /** btw settings, or the verify model list in the dashboard. */ fix?: 'openSettings' | 'verifyModels' };

export interface BtwSink {
  onStart(start: BtwStart): void;
  onText(fragment: string): void;
}

export interface BtwRunOptions {
  /** Model picked once in the btw window (only used in "chat" mode). */
  overrideModelId?: string;
  /** Fallback when the session's model can't be read now. */
  sessionModelId?: string;
}

export async function runBtwQuestion(
  ext: vscode.ExtensionContext,
  log: vscode.LogOutputChannel,
  question: string,
  sink: BtwSink,
  token: vscode.CancellationToken,
  opts: BtwRunOptions = {},
): Promise<BtwOutcome & { sessionModelId?: string }> {
  try {
    const { ctx, modelId } = await gatherBtwContext(ext, { log: (m) => log.info(m) });
    const sessionModelId = modelId ?? opts.sessionModelId;
    if (token.isCancellationRequested) {
      return { kind: 'cancelled', sessionModelId };
    }
    const pick = await resolveBtwModel(ext, sessionModelId, opts.overrideModelId, (m) => log.info(m));
    if (pick.kind === 'noCheap') {
      return {
        kind: 'error',
        fix: 'openSettings',
        sessionModelId,
        message:
          vscode.l10n.t('None of your cheap models is available, so btw did not answer (it never falls back to a premium model).') +
          ' ' +
          vscode.l10n.t('Available model families: {0}', pick.families.join(', ') || '–'),
      };
    }
    if (pick.kind !== 'ok') {
      return {
        kind: 'error',
        sessionModelId,
        message: pick.kind === 'error' ? pick.message : vscode.l10n.t('No model chosen, so btw did not answer. Choose a model and try again.'),
      };
    }
    const prompt = buildBtwPrompt(question, ctx);
    const context = describeSummary(prompt.summary, summaryLabels());
    sink.onStart({ context, model: pick.model, source: pick.source, free: isIncludedModel(pick.model), sessionTitle: ctx.session?.title });
    log.info(`btw: asking ${pick.model.name} (${pick.source}) · context: ${context}`);
    const res = await streamBtwAnswer(pick.model, prompt, (f) => sink.onText(f), token);
    if (res.kind === 'error') {
      log.warn(`btw: ${res.message}`);
    }
    return { ...res, sessionModelId };
  } catch (err) {
    return { kind: 'error', message: err instanceof Error ? err.message : String(err) };
  }
}

export function summaryLabels(): SummaryLabels {
  return {
    sessionOne: vscode.l10n.t('session (1 turn)'),
    sessionMany: vscode.l10n.t('session ({0} turns)', '{0}'),
    diffOne: vscode.l10n.t('diff (1 file)'),
    diffMany: vscode.l10n.t('diff ({0} files)', '{0}'),
    fileOne: vscode.l10n.t('1 file'),
    fileMany: vscode.l10n.t('{0} files', '{0}'),
    editor: vscode.l10n.t('editor'),
    none: vscode.l10n.t('none'),
  };
}
