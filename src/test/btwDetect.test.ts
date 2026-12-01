import { test } from 'node:test';
import assert from 'node:assert/strict';
import { btwQuestionOf, btwRequests, isBtwRequest, parseChatSessionInfo, parseSessionObject } from '../btw/chatSessionParse';
import { BtwDeduper, BtwRequestTracker, inlineTarget, MAX_REQUEST_AGE_MS, normalizeQuestion } from '../btw/detect';

const START = Date.UTC(2026, 11, 1, 9);

test('/btw typed in the chat', () => {
  assert.equal(btwQuestionOf({ message: { text: '/btw what does foo() return?' } }), 'what does foo() return?');
  assert.equal(btwQuestionOf({ message: { text: '  /BTW   two\n lines  ' } }), 'two lines');
  assert.equal(btwQuestionOf({ message: { parts: [{ text: '/btw ' }, { text: 'from parts' }] } }), 'from parts');
  assert.equal(btwQuestionOf({ message: { text: '/btw' } }), undefined, 'no question');
  assert.equal(btwQuestionOf({ message: { text: '/btwx no' } }), undefined);
  assert.equal(btwQuestionOf({ message: { text: 'by the way /btw later' } }), undefined);
  assert.equal(btwQuestionOf({ message: { text: 'normal request' } }), undefined);
  assert.equal(isBtwRequest({ message: { text: '/btw' } }), true);
  for (const bad of [undefined, null, 3, 'x', {}, { message: 5 }]) {
    assert.equal(btwQuestionOf(bad), undefined);
  }
});

test('/btw as prompt file: reference text, variables with range, parts', () => {
  // "#prompt:" text form.
  assert.equal(btwQuestionOf({ message: { text: '#prompt:btw.prompt.md why red?' } }), 'why red?');
  assert.equal(btwQuestionOf({ message: { text: '#prompt:btw why red?' } }), 'why red?');
  // Variable with range: cut out exactly.
  const ref = '#prompt:btw.prompt.md';
  const r = {
    message: { text: `${ref} explain the diff` },
    variableData: { variables: [{ kind: 'promptFile', id: 'prompt:btw', name: 'prompt:btw.prompt.md', range: { start: 0, endExclusive: ref.length } }] },
  };
  assert.equal(btwQuestionOf(r), 'explain the diff');
  // Variable by URI only, no range; text starts with some other token.
  const r2 = {
    message: { text: '/btw.prompt.md is it safe?' },
    variableData: { variables: [{ kind: 'promptFile', value: { scheme: 'file', path: '/ext/prompts/btw.prompt.md' } }] },
  };
  assert.equal(btwQuestionOf(r2), 'is it safe?');
  // Slash-command part (no "/btw" in the stored text).
  const r3 = { message: { text: 'what changed?', parts: [{ kind: 'promptSlashCommand', name: 'btw' }, { kind: 'text', text: 'what changed?' }] } };
  assert.equal(btwQuestionOf(r3), 'what changed?');
  // Other prompt files are not btw.
  const other = { message: { text: '#prompt:review.prompt.md check' }, variableData: { variables: [{ kind: 'promptFile', name: 'prompt:review.prompt.md' }] } };
  assert.equal(btwQuestionOf(other), undefined);
  // A file attachment named btw.ts is not the prompt file.
  assert.equal(btwQuestionOf({ message: { text: 'look at this' }, variableData: { variables: [{ kind: 'file', name: 'btw.ts' }] } }), undefined);
});

test('btwRequests from JSON and JSONL sessions; /btw turns are not conversation', () => {
  const json = {
    requests: [
      { requestId: 'a', message: { text: 'Refactor' }, response: [{ value: 'ok' }] },
      { requestId: 'b', message: { text: '/btw why?' }, response: [], timestamp: START + 5 },
      { message: { text: '#prompt:btw.prompt.md and this?' }, response: [] },
    ],
  };
  assert.deepEqual(btwRequests(json), [
    { key: 'b', question: 'why?', timestamp: START + 5 },
    { key: '#2', question: 'and this?', timestamp: undefined },
  ]);
  const jsonl = [
    { kind: 0, v: { requests: [] } },
    { kind: 2, k: ['requests'], v: [{ requestId: 'x', message: { text: 'work' }, response: [{ value: 'w' }] }] },
    { kind: 2, k: ['requests'], v: [{ requestId: 'y', message: { text: '/btw from jsonl' }, response: [] }] },
  ]
    .map((l) => JSON.stringify(l))
    .join('\n');
  assert.deepEqual(btwRequests(parseSessionObject(jsonl)!), [{ key: 'y', question: 'from jsonl', timestamp: undefined }]);
  const info = parseChatSessionInfo(JSON.stringify(json), { skipBtw: true });
  assert.deepEqual(info?.snapshot?.turns.map((t) => t.user), ['Refactor']);
});

test('tracker: only new requests; pre-existing sessions are primed; old timestamps ignored', () => {
  const tr = new BtwRequestTracker(START);
  const q = (key: string, question: string, timestamp?: number) => ({ key, question, timestamp });
  // File written before the start: primed, nothing reported.
  assert.deepEqual(tr.scan('f1', START - 10_000, [q('a', 'old')], START + 1000), []);
  // A new request in it later: reported once.
  assert.deepEqual(tr.scan('f1', START + 2000, [q('a', 'old'), q('b', 'new')], START + 2000), [q('b', 'new')]);
  assert.deepEqual(tr.scan('f1', START + 3000, [q('a', 'old'), q('b', 'new')], START + 3000), []);
  // A file created after the start: everything in it is new.
  assert.deepEqual(tr.scan('f2', START + 4000, [q('c', 'first')], START + 4000), [q('c', 'first')]);
  // Timestamps win: older than the start or too old → ignored; recent → reported even on first sight.
  assert.deepEqual(tr.scan('f3', START - 1, [q('d', 'before', START - 60_000)], START + 5000), []);
  assert.deepEqual(tr.scan('f4', START - 1, [q('e', 'fresh', START + 4000)], START + 5000), [q('e', 'fresh', START + 4000)]);
  assert.deepEqual(tr.scan('f5', START + 1, [q('f', 'stale', START + 1)], START + MAX_REQUEST_AGE_MS + 10), []);
});

test('dedupe: same question within 60 s runs once (normalised)', () => {
  const d = new BtwDeduper(60_000);
  assert.equal(d.shouldRun('/btw What does the parser do?', START), true);
  assert.equal(d.shouldRun('what does the parser do', START + 1000), false);
  assert.equal(d.shouldRun('  WHAT   does the parser do?!  ', START + 59_000), false);
  assert.equal(d.shouldRun('what does the parser do', START + 61_000), true);
  assert.equal(d.shouldRun('something else', START + 61_500), true);
  assert.equal(normalizeQuestion('#btw  Hello  World …'), 'hello world');
});

test('inline popup needs a normal text editor, else the window', () => {
  assert.equal(inlineTarget({ scheme: 'file' }), 'inline');
  assert.equal(inlineTarget({ scheme: 'untitled' }), 'inline');
  assert.equal(inlineTarget({ scheme: 'output' }), 'window');
  assert.equal(inlineTarget({ scheme: 'vscode-chat-code-block' }), 'window');
  assert.equal(inlineTarget(undefined), 'window');
});

test('Copilot harness event log (events.jsonl): /btw requests, turns, model, folder', () => {
  const t = (s: number) => new Date(START + s * 1000).toISOString();
  const ev = (type: string, data: object, s: number, extra: object = {}) =>
    JSON.stringify({ type, data, id: `e${s}`, parentId: null, timestamp: t(s), ...extra });
  const log = [
    ev('session.start', { sessionId: 'abc', selectedModel: 'claude-sonnet-4.5', context: { cwd: '/work/app' }, copilotVersion: '1', producer: 'copilot-agent' }, 0),
    ev('user.message', { content: 'Refactor the parser', messageId: 'm1' }, 1),
    ev('assistant.turn_start', {}, 2),
    ev('assistant.message', { content: 'Working on it.', messageId: 'a1' }, 3),
    ev('user.message', { content: 'sub-agent prompt' }, 4, { agentId: 'sub1' }),
    ev('assistant.message', { content: 'sub-agent answer' }, 5, { agentId: 'sub1' }),
    ev('tool.execution_start', { toolName: 'edit' }, 6),
    ev('session.model_change', { newModel: 'gpt-5', previousModel: 'claude-sonnet-4.5' }, 7),
    ev('user.message', { content: '/btw why is the build red?', messageId: 'm2', delivery: 'steering' }, 8),
    '{"type":"assistant.mess', // partly written last line
  ].join('\n');
  const s = parseSessionObject(log)!;
  assert.equal(s.harness, 'copilot');
  assert.deepEqual(btwRequests(s), [{ key: 'm2', question: 'why is the build red?', timestamp: START + 8000 }]);
  const info = parseChatSessionInfo(log, { skipBtw: true })!;
  assert.equal(info.modelId, 'gpt-5', 'latest model change wins');
  assert.equal(info.cwd, '/work/app');
  assert.deepEqual(info.snapshot?.turns, [{ user: 'Refactor the parser', assistant: 'Working on it.' }], 'sub-agent events ignored');
  // A tail starting mid-line still parses the complete lines.
  const tail = log.slice(log.indexOf('ude-sonnet'));
  assert.deepEqual(btwRequests(parseSessionObject(tail)!).map((r) => r.question), ['why is the build red?']);
  // Not an event log: unchanged behaviour.
  assert.equal(parseSessionObject('{"kind":0,"v":{"requests":[]}}')?.harness, undefined);
});
