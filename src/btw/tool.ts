/**
 * Language model tool `contingent_btw` (#btw): when the user types /btw in the
 * Copilot chat, the prompt file asks the agent to call this tool with the side
 * question. The question is answered in OUR btw window (with the usual session,
 * git and editor context and the btw model mode), not by the chat; the tool
 * returns right after the answer has started so the agent can continue.
 */
import * as vscode from 'vscode';
import { copilotModels } from './model';
import { BtwService } from './service';
import { BTW_TOOL_NAME, parseBtwToolInput } from './toolInput';
import { chooseStrongModel, parseVerifyToolInput, VERIFY_TOOL_NAME } from './verify';
import { verifyModels } from './verifyRun';

interface BtwToolInput {
  question: string;
}

export function registerBtwTool(btw: BtwService, log: vscode.LogOutputChannel): vscode.Disposable {
  if (typeof vscode.lm?.registerTool !== 'function') {
    return new vscode.Disposable(() => undefined);
  }
  const tool: vscode.LanguageModelTool<BtwToolInput> = {
    // VS Code always asks before an extension tool runs; say clearly what happens
    // so "Always allow" is an easy choice.
    prepareInvocation: (options) => {
      const q = parseBtwToolInput(options.input) ?? '';
      return {
        invocationMessage: vscode.l10n.t('btw: answering in the side window'),
        confirmationMessages: {
          title: vscode.l10n.t('Answer side question in the btw window?'),
          message: new vscode.MarkdownString(
            vscode.l10n.t('Shows "{0}" with its answer in the btw window. Nothing in your workspace is changed.', q.length > 120 ? `${q.slice(0, 117)}…` : q),
          ),
        },
      };
    },
    invoke: async (options) => {
      const question = parseBtwToolInput(options.input);
      if (!question) {
        return result(vscode.l10n.t('No side question was given. Continue your previous task.'));
      }
      log.info('btw: tool invoked');
      await btw.askFromChat(question, 'tool');
      return result(
        'The side question is being answered in the user\'s btw window (outside this chat). Do not answer it here. Continue your previous task exactly where you left off.',
      );
    },
  };
  return vscode.lm.registerTool(BTW_TOOL_NAME, tool);
}

interface VerifyToolInput {
  focus?: string;
}

/**
 * Language model tool `contingent_verify` (#verify): /verify in the Copilot
 * chat (skills/verify/SKILL.md) asks the agent to call it. The last answer of
 * the chat is verified by a stronger model in OUR btw window; the tool returns
 * right after the verification has started.
 */
export function registerVerifyTool(btw: BtwService, log: vscode.LogOutputChannel): vscode.Disposable {
  if (typeof vscode.lm?.registerTool !== 'function') {
    return new vscode.Disposable(() => undefined);
  }
  const tool: vscode.LanguageModelTool<VerifyToolInput> = {
    prepareInvocation: async (options) => {
      const focus = parseVerifyToolInput(options.input);
      // Name the model up front: stronger models use more AI credits.
      let model: string | undefined;
      try {
        model = chooseStrongModel(await copilotModels(), verifyModels())?.name;
      } catch {
        // shown without a model name
      }
      const what = model
        ? vscode.l10n.t('Checks the last answer of this chat with {0} and shows the result in the btw window.', model)
        : vscode.l10n.t("Checks the last answer of this chat with the chat's model (no model from your verify list is available) and shows the result in the btw window.");
      const parts = [what];
      if (focus) {
        parts.push(vscode.l10n.t('Focus: {0}', focus.length > 120 ? `${focus.slice(0, 117)}…` : focus));
      }
      parts.push(vscode.l10n.t('Stronger models use more AI credits. Nothing in your workspace is changed.'));
      return {
        invocationMessage: vscode.l10n.t('Verifying the last answer with a stronger model'),
        confirmationMessages: {
          title: vscode.l10n.t('Verify the last answer with a stronger model?'),
          message: new vscode.MarkdownString(parts.join('\n\n')),
        },
      };
    },
    invoke: async (options) => {
      const focus = parseVerifyToolInput(options.input);
      log.info('verify: tool invoked');
      await btw.verifyFromChat(focus, 'tool');
      return result(
        'The last answer is being verified by a stronger model in the user\'s btw window (outside this chat). Do not verify it yourself and do not repeat it. If a task was in progress, continue it exactly where you left off; otherwise stop with one short line saying the result is in the btw window.',
      );
    },
  };
  return vscode.lm.registerTool(VERIFY_TOOL_NAME, tool);
}

function result(text: string): vscode.LanguageModelToolResult {
  return new vscode.LanguageModelToolResult([new vscode.LanguageModelTextPart(text)]);
}
