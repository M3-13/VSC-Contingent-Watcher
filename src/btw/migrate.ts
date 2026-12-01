/** One-time migration of old btw settings (best effort, never throws). */
import * as vscode from 'vscode';
import { planCheapModelsMigration } from './settings';

export async function migrateBtwSettings(log: vscode.LogOutputChannel): Promise<void> {
  try {
    const cfg = vscode.workspace.getConfiguration('contingentWatcher');
    // Old "free models" list → btw.cheapModels.
    const oldInfo = cfg.inspect<unknown>('chat.preferredModels');
    const newInfo = cfg.inspect<unknown>('btw.cheapModels');
    if (oldInfo) {
      for (const step of planCheapModelsMigration(oldInfo, newInfo ?? {})) {
        const target = step.scope === 'global' ? vscode.ConfigurationTarget.Global : vscode.ConfigurationTarget.Workspace;
        if (step.value) {
          await cfg.update('btw.cheapModels', step.value, target);
        }
        await cfg.update('chat.preferredModels', undefined, target);
        log.info(`btw: migrated contingentWatcher.chat.preferredModels (${step.scope})`);
      }
    }
    // Old mode value "included" → "auto".
    const mode = cfg.inspect<string>('btw.model');
    for (const [value, target] of [
      [mode?.globalValue, vscode.ConfigurationTarget.Global],
      [mode?.workspaceValue, vscode.ConfigurationTarget.Workspace],
    ] as const) {
      if (value === 'included') {
        await cfg.update('btw.model', 'auto', target);
        log.info('btw: migrated contingentWatcher.btw.model "included" → "auto"');
      }
    }
  } catch (err) {
    log.warn(`btw: settings migration skipped (${err instanceof Error ? err.message : String(err)})`);
  }
}
