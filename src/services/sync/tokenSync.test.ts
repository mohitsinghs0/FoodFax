import test from 'node:test';
import assert from 'node:assert/strict';
import { generateUniqueOrderId, tokenSync } from './tokenSync.ts';

test('generateUniqueOrderId creates distinct non-colliding order IDs on rapid calls', () => {
  const ids = new Set<string>();
  for (let i = 0; i < 50; i++) {
    ids.add(generateUniqueOrderId('ord'));
  }
  assert.equal(ids.size, 50);
  for (const id of ids) {
    assert.match(id, /^ord-[A-Z0-9]+-[A-Z0-9]{4}$/);
  }
});

test('tokenSync.generateOrderToken generates 6-digit tokens and never resets to 101', async () => {
  const tokens = new Set<number>();
  for (let i = 0; i < 20; i++) {
    const tok = await tokenSync.generateOrderToken('shop_test_unique');
    assert.ok(tok >= 100000 && tok <= 999999, `Expected 6-digit token, got ${tok}`);
    assert.notEqual(tok, 101);
    tokens.add(tok);
  }
  assert.ok(tokens.size >= 15, 'Generated tokens should be well-distributed and unique');
});
