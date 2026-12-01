import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  btwModeOf,
  cheapModelsOf,
  chooseCheapModel,
  cleanModelList,
  DEFAULT_CHEAP_MODELS,
  isIncludedModel,
  matchesCheap,
  openInOf,
  planCheapModelsMigration,
} from '../btw/settings';
import { parseBtwToolInput, MAX_TOOL_QUESTION } from '../btw/toolInput';

const m = (family: string, id = family) => ({ family, id, name: family });

const AVAILABLE = [
  m('claude-sonnet-4.5'),
  m('claude-opus-4.1'),
  m('gpt-5'),
  m('gpt-5-mini'),
  m('gpt-4.1'),
  m('gpt-4o'),
  m('claude-haiku-4.5'),
  m('gemini-2.5-flash'),
  m('gemini-2.5-pro'),
];

test('mode and placement values; old "included" means auto', () => {
  assert.equal(btwModeOf('chat'), 'chat');
  assert.equal(btwModeOf('auto'), 'auto');
  assert.equal(btwModeOf(' Included '), 'auto');
  assert.equal(btwModeOf('premium'), 'chat');
  assert.equal(btwModeOf(undefined), 'chat');
  assert.equal(openInOf('window'), 'window');
  assert.equal(openInOf('tab'), 'side');
  assert.equal(openInOf(undefined), 'side');
});

test('cheap list: cleaned, defaults when empty or invalid', () => {
  assert.deepEqual(cleanModelList([' gpt-4.1 ', 'gpt-4.1', '', 3, 'gpt-5-mini']), ['gpt-4.1', 'gpt-5-mini']);
  assert.equal(cleanModelList('x'), undefined);
  assert.deepEqual(cheapModelsOf([]), [...DEFAULT_CHEAP_MODELS]);
  assert.deepEqual(cheapModelsOf(undefined), [...DEFAULT_CHEAP_MODELS]);
  assert.deepEqual(cheapModelsOf(['gpt-4o']), ['gpt-4o']);
});

test('matchesCheap: parts in order, never a different (bigger) variant', () => {
  assert.equal(matchesCheap('claude-haiku-4.5', 'claude-haiku'), true);
  assert.equal(matchesCheap('gemini-2.5-flash', 'gemini-flash'), true);
  assert.equal(matchesCheap('gpt-5-mini-2026-01', 'gpt-5-mini'), true);
  assert.equal(matchesCheap('copilot/gpt-4.1', 'gpt-4.1'), true);
  assert.equal(matchesCheap('gpt-5', 'gpt-5-mini'), false);
  assert.equal(matchesCheap('claude-sonnet-4.5', 'claude-haiku'), false);
  assert.equal(matchesCheap('gemini-2.5-pro', 'gemini-flash'), false);
  assert.equal(matchesCheap('o4-mini', 'gpt-4o-mini'), false);
  assert.equal(matchesCheap('', 'gpt-4o'), false);
  assert.equal(matchesCheap('gpt-4o', ''), false);
});

test('auto: first available entry of the list, in list order', () => {
  assert.equal(chooseCheapModel(AVAILABLE, DEFAULT_CHEAP_MODELS)?.family, 'gpt-5-mini');
  assert.equal(chooseCheapModel(AVAILABLE, ['claude-haiku', 'gpt-4o'])?.family, 'claude-haiku-4.5');
  assert.equal(chooseCheapModel(AVAILABLE, ['gemini-flash'])?.family, 'gemini-2.5-flash');
  // Exact beats prefix: "gpt-4o" picks gpt-4o, not gpt-4o-mini.
  assert.equal(chooseCheapModel([m('gpt-4o-mini'), m('gpt-4o')], ['gpt-4o'])?.family, 'gpt-4o');
  // Matching by id works too.
  assert.equal(chooseCheapModel([m('gpt-5-mini-family', 'gpt-5-mini')], ['gpt-5-mini'])?.id, 'gpt-5-mini');
});

test('auto: never falls back to a premium model', () => {
  const premiumOnly = [m('claude-sonnet-4.5'), m('claude-opus-4.1'), m('gpt-5'), m('gemini-2.5-pro')];
  assert.equal(chooseCheapModel(premiumOnly, DEFAULT_CHEAP_MODELS), undefined);
  assert.equal(chooseCheapModel([], DEFAULT_CHEAP_MODELS), undefined);
  assert.equal(chooseCheapModel(AVAILABLE, []), undefined);
});

test('included (0x) models are recognised; others are not', () => {
  for (const f of ['gpt-5-mini', 'gpt-4.1', 'gpt-4o', 'gpt-4o-mini', 'copilot/gpt-4.1']) {
    assert.equal(isIncludedModel({ family: f, id: f }), true, f);
  }
  for (const f of ['gpt-5', 'claude-haiku-4.5', 'gemini-2.5-flash', 'claude-sonnet-4.5', 'gpt-4.1x']) {
    assert.equal(isIncludedModel({ family: f, id: f }), false, f);
  }
});

test('migration: old preferredModels list moves to cheapModels per scope', () => {
  // Old set globally, new not set: copy and remove old.
  assert.deepEqual(planCheapModelsMigration({ globalValue: ['gpt-4.1', ' gpt-4o '] }, {}), [{ scope: 'global', value: ['gpt-4.1', 'gpt-4o'] }]);
  // New already set: only remove the old key.
  assert.deepEqual(planCheapModelsMigration({ globalValue: ['gpt-4.1'] }, { globalValue: ['gpt-5-mini'] }), [{ scope: 'global', value: undefined }]);
  // Workspace scope handled separately.
  assert.deepEqual(planCheapModelsMigration({ workspaceValue: ['gpt-4o'] }, { globalValue: ['x'] }), [{ scope: 'workspace', value: ['gpt-4o'] }]);
  // Empty old list: just remove it.
  assert.deepEqual(planCheapModelsMigration({ globalValue: [] }, {}), [{ scope: 'global', value: undefined }]);
  // Nothing old: nothing to do.
  assert.deepEqual(planCheapModelsMigration({}, {}), []);
  assert.deepEqual(planCheapModelsMigration({ globalValue: 'nonsense' }, {}), []);
});

test('tool input: question verbatim, tolerant of a copied /btw prefix', () => {
  assert.equal(parseBtwToolInput({ question: 'What does foo() return?' }), 'What does foo() return?');
  assert.equal(parseBtwToolInput({ question: '  /btw  why is the build red?  ' }), 'why is the build red?');
  assert.equal(parseBtwToolInput({ question: '#btw was macht der Agent?' }), 'was macht der Agent?');
  assert.equal(parseBtwToolInput({ question: 'btw: kurze Frage' }), 'kurze Frage');
  assert.equal(parseBtwToolInput({ question: 'btwFoo is a name' }), 'btwFoo is a name');
  assert.equal(parseBtwToolInput('plain string'), 'plain string');
  for (const bad of [undefined, null, 42, {}, { question: 7 }, { question: '   ' }, { question: '/btw' }]) {
    assert.equal(parseBtwToolInput(bad), undefined, JSON.stringify(bad));
  }
  assert.equal(parseBtwToolInput({ question: 'x'.repeat(MAX_TOOL_QUESTION + 50) })?.length, MAX_TOOL_QUESTION);
});
