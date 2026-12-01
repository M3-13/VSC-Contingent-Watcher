/** Pure input handling for the btw language model tool. No vscode import (unit-testable). */

export const BTW_TOOL_NAME = 'contingent_btw';
export const MAX_TOOL_QUESTION = 4000;

/**
 * The side question from the tool input: `{ question: string }`. Tolerates a
 * leading "/btw", "#btw" or "btw:" the model may have copied along, collapses
 * surrounding whitespace and caps the length. Undefined if there is no question.
 */
export function parseBtwToolInput(input: unknown): string | undefined {
  const raw =
    typeof input === 'string'
      ? input
      : input && typeof input === 'object' && typeof (input as { question?: unknown }).question === 'string'
        ? (input as { question: string }).question
        : undefined;
  if (raw === undefined) {
    return undefined;
  }
  const q = raw
    .replace(/^\s*(?:[/#]btw\b|btw\s*:)\s*/i, '')
    .trim()
    .slice(0, MAX_TOOL_QUESTION)
    .trim();
  return q || undefined;
}
