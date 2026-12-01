/**
 * Language model tool `contingent_btw` (#btw): when the user types /btw in the
 * Copilot chat, the prompt file asks the agent to call this tool with the side
 * question. The question is answered in OUR btw window (with the usual session,
 * git and editor context and the btw model mode), not by the chat; the tool
 * returns right after the answer has started so the agent can continue.
 */
import * as vscode from 'vscode';
import { BtwWindow } from './btwWindow';
import { BTW_TOOL_NAME, parseBtwToolInput } from './toolInput';

interface BtwToolInput {
  question: string;
}

export function registerBtwTool(win: BtwWindow, log: vscode.LogOutputChannel): vscode.Disposable {
  if (typeof vscode.lm?.registerTool !== 'function') {
    return new vscode.Disposable(() => undefined);
  }
  const tool: vscode.LanguageModelTool<BtwToolInput> = {
    prepareInvocation: () => ({ invocationMessage: vscode.l10n.t('btw: answering in the side window') }),
    invoke: async (options) => {
      const question = parseBtwToolInput(options.input);
      if (!question) {
        return result(vscode.l10n.t('No side question was given. Continue your previous task.'));
      }
      log.info('btw: side question from the chat (tool)');
      await win.askFromChat(question);
      return result(
        'The side question is being answered in the user\'s btw window (outside this chat). Do not answer it here. Continue your previous task exactly where you left off.',
      );
    },
  };
  return vscode.lm.registerTool(BTW_TOOL_NAME, tool);
}

function result(text: string): vscode.LanguageModelToolResult {
  return new vscode.LanguageModelToolResult([new vscode.LanguageModelTextPart(text)]);
}
