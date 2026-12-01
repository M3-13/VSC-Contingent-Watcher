import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseModelUsage } from '../core/billing';
import { parseCopilotUser } from '../core/parse';

const body = {
  quota_reset_date: '2026-12-01',
  quota_snapshots: {
    chat: { unlimited: true },
    premium_interactions: { entitlement: 300, remaining: 100, unlimited: false },
    ai_credits: { entitlement: 3900, remaining: 2500, unlimited: false },
  },
};

test('auto prefers AI credits over premium requests', () => {
  const s = parseCopilotUser(body, Date.UTC(2026, 10, 20));
  assert.equal(s?.unit, 'credits');
  assert.equal(s?.entitlement, 3900);
  assert.equal(s?.used, 1400);
});

test('requests preference picks premium requests', () => {
  const s = parseCopilotUser(body, Date.UTC(2026, 10, 20), 'requests');
  assert.equal(s?.unit, 'requests');
  assert.equal(s?.entitlement, 300);
});

test('falls back to requests when no credit quota exists', () => {
  const s = parseCopilotUser({ quota_snapshots: { premium_interactions: { entitlement: 50, remaining: 10 } } }, 0, 'credits');
  assert.equal(s?.unit, 'requests');
});

test('billing report yields credits per model and shares by cost', () => {
  const res = parseModelUsage({
    usageItems: [
      { model: 'Opus', grossQuantity: 10, grossAmount: 4.0 },
      { model: 'Sonnet', grossQuantity: 40, grossAmount: 1.6 },
      { model: 'Opus', grossQuantity: 5, grossAmount: 2.0 },
    ],
  });
  assert.equal(res[0].model, 'Opus');
  assert.equal(res[0].credits, 600);
  assert.equal(res[1].credits, 160);
  assert.ok(Math.abs(res[0].share - 6 / 7.6) < 1e-9);
});

test('credits detected via unit field and credit-named fields', () => {
  const s = parseCopilotUser(
    { quota_snapshots: { premium_interactions: { unit: 'ai_credits', entitlement: 3900, remaining: 1000, unlimited: false } } },
    0,
  );
  assert.equal(s?.unit, 'credits');
  assert.equal(s?.used, 2900);
  const f = parseCopilotUser(
    { quota_snapshots: { premium_interactions: { entitlement: 300, remaining: 100, credits_entitlement: 3900, credits_remaining: 900 } } },
    0,
  );
  assert.equal(f?.unit, 'credits');
  assert.equal(f?.entitlement, 3900);
  assert.equal(f?.remaining, 900);
});

test('top-level ai_credits object is used', () => {
  const s = parseCopilotUser({ quota_snapshots: { premium_interactions: { entitlement: 300, remaining: 100 } }, ai_credits: { entitlement: 1000, remaining: 250 } }, 0);
  assert.equal(s?.unit, 'credits');
  assert.equal(s?.used, 750);
});

test('token_based_billing response (real shape): premium_interactions in credits, credits_used exact', () => {
  const body = {
    token_based_billing: true,
    copilot_plan: 'enterprise',
    quota_reset_date_utc: '2027-01-01T00:00:00Z',
    quota_snapshots: {
      chat: { entitlement: 0, unlimited: true, token_based_billing: true, credits_used: 0, remaining: 0 },
      completions: { entitlement: 0, unlimited: true, token_based_billing: true, credits_used: 0, remaining: 0 },
      premium_interactions: {
        entitlement: 21900,
        remaining: 15000,
        quota_remaining: 15000,
        percent_remaining: 68.5,
        unlimited: false,
        has_quota: true,
        token_based_billing: true,
        credits_used: 6900,
        overage_entitlement: 0,
        overage_count: 0,
        overage_permitted: false,
        quota_id: 'premium_interactions',
        quota_reset_at: '2027-01-01T00:00:00Z',
      },
    },
  };
  const s = parseCopilotUser(body, Date.UTC(2026, 11, 1));
  assert.equal(s?.unit, 'credits');
  assert.equal(s?.quotaId, 'premium_interactions');
  assert.equal(s?.entitlement, 21900);
  assert.equal(s?.used, 6900);
  assert.equal(s?.remaining, 15000);
  assert.equal(s?.resetDate, '2027-01-01T00:00:00.000Z');
});
