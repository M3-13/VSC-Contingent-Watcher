/**
 * Verifies an answer with a stronger model: the first available model from
 * `contingentWatcher.verify.models` (falls back to the chat's model and says
 * so), with the usual btw context (session, git, touched files, editor).
 * Read-only: no tools, no edits. Streams into a sink (the btw window). Never throws.
 */
import * as vscode from 'vscode';
import { streamBtwAnswer } from './answer';
import { gatherBtwContext } from './context';
import { copilotModels, errMessage, noModelsMessage } from './model';
import { availableFamilies, matchModel } from './modelMatch';
import { describeSummary } from './prompt';
import { BtwOutcome, summaryLabels } from './run';
import { isIncludedModel } from './settings';
import { buildVerifyPrompt, chooseStrongModel, verifyModelsOf, VerifySubject } from './verify';

/** The last answer is read in full (up to 16k characters), earlier turns as context. */
const VERIFY_LIMITS = { maxTurns: 8, maxChars: 32000, maxCharsPerMessage: 16000 };

export function verifyModels(): string[] {
  return verifyModelsOf(vscode.workspace.getConfiguration('contingentWatcher').get<unknown>('verify.models'));
}

export type VerifyModelResult =
  | { kind: 'ok'; model: vscode.LanguageModelChat; /** Not from the verify list: the chat's model. */ fallback: boolean }
  | { kind: 'error'; message: string; fix?: 'verifyModels' };

/** The strong model, else the chat's model (marked as fallback), else an explanation. */
export async function resolveVerifyModel(sessionModelId: string | undefined, models?: vscode.LanguageModelChat[]): Promise<VerifyModelResult> {
  if (!models) {
    try {
      models = await copilotModels();
    } catch (err) {
      return { kind: 'error', message: errMessage(err) };
    }
  }
  if (models.length === 0) {
    return { kind: 'error', message: noModelsMessage() };
  }
  const strong = chooseStrongModel(models, verifyModels());
  if (strong) {
    return { kind: 'ok', model: strong, fallback: false };
  }
  const chat = matchModel(models, sessionModelId);
  if (chat) {
    return { kind: 'ok', model: chat, fallback: true };
  }
  return {
    kind: 'error',
    fix: 'verifyModels',
    message:
      vscode.l10n.t("None of the models in your verify list is available, and the chat's model could not be determined.") +
      ' ' +
      vscode.l10n.t('Available model families: {0}', availableFamilies(models).join(', ') || '–'),
  };
}

export interface VerifyStart {
  /** e.g. "session (5 turns) · diff (3 files) · editor". */
  context: string;
  model: vscode.LanguageModelChat;
  /** True if no model from the verify list was available and the chat's model is used. */
  fallback: boolean;
  free: boolean;
}

export interface VerifySink {
  /** The question and answer being verified (when they come from the chat). */
  onSubject(subject: VerifySubject): void;
  onStart(start: VerifyStart): void;
  onText(fragment: string): void;
}

export interface VerifyRequest {
  /** What to verify; undefined = the last answer of the working chat session. */
  subject?: VerifySubject;
  /** What the user especially wants checked. */
  focus?: string;
  /** Fallback when the session's model can't be read now. */
  sessionModelId?: string;
}

export async function runVerify(
  ext: vscode.ExtensionContext,
  log: vscode.LogOutputChannel,
  req: VerifyRequest,
  sink: VerifySink,
  token: vscode.CancellationToken,
): Promise<BtwOutcome> {
  try {
    const { ctx, modelId } = await gatherBtwContext(ext, { log: (m) => log.info(m), limits: VERIFY_LIMITS });
    let subject = req.subject;
    if (!subject) {
      const s = ctx.session;
      const last = s?.turns.at(-1);
      if (!s || !last || !last.assistant.trim()) {
        const chatOff = vscode.workspace.getConfiguration('contingentWatcher').get<boolean>('btw.includeChat', true) === false;
        return chatOff
          ? {
              kind: 'error',
              fix: 'openSettings',
              message: vscode.l10n.t('Verifying the last chat answer needs the current chat session. Turn on "Include current chat" in the btw settings.'),
            }
          : { kind: 'error', message: vscode.l10n.t('No answer to verify was found in the current Copilot chat session.') };
      }
      subject = { question: last.user, answer: last.assistant };
      // The verified turn is sent on its own; the earlier turns are its context.
      ctx.session = { ...s, turns: s.turns.slice(0, -1), totalTurns: Math.max(0, s.totalTurns - 1) };
      if (!ctx.session.turns.length) {
        ctx.session.totalTurns = 0;
      }
      sink.onSubject(subject);
    }
    if (token.isCancellationRequested) {
      return { kind: 'cancelled' };
    }
    const pick = await resolveVerifyModel(modelId ?? req.sessionModelId);
    if (pick.kind === 'error') {
      return pick;
    }
    const prompt = buildVerifyPrompt(subject, ctx, { focus: req.focus, language: vscode.env.language });
    const context = describeSummary(prompt.summary, summaryLabels());
    sink.onStart({ context, model: pick.model, fallback: pick.fallback, free: isIncludedModel(pick.model) });
    log.info(`verify: asking ${pick.model.name}${pick.fallback ? ' (chat model, no verify model available)' : ''} · context: ${context}`);
    const res = await streamBtwAnswer(
      pick.model,
      prompt,
      (f) => sink.onText(f),
      token,
      vscode.l10n.t('Verifies an answer from your Copilot session with a stronger model'),
    );
    if (res.kind === 'error') {
      log.warn(`verify: ${res.message}`);
    }
    return res;
  } catch (err) {
    return { kind: 'error', message: errMessage(err) };
  }
}
