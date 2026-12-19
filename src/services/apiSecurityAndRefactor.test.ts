import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  getCorsOrigin,
  isAllowedOrigin,
  verifyHmacSha256Signature,
} from '../../api/_lib/apiSecurity';
import {
  firestoreSync,
  supabaseSync,
  normalizeShopDoc,
  normalizeOrderDoc,
  normalizeMenuItemDoc,
  MOCK_SHOP_IDS,
  isShopSuspendedOrKycPending,
} from './firestoreSyncService';
import {
  authService,
  validatePasswordFormat,
  validateEmailOrPhoneInput,
  DEMO_CUSTOMER,
  DEMO_OWNER,
} from './authService';

describe('API Security & Refactored Modules Verification', () => {
  it('enforces strict CORS origin allowlist and rejects untrusted origins', () => {
    assert.equal(isAllowedOrigin('https://foodfax.in'), true);
    assert.equal(isAllowedOrigin('https://www.foodfax.in'), true);
    assert.equal(isAllowedOrigin('https://foodfax-preview123.vercel.app'), true);
    assert.equal(isAllowedOrigin('http://localhost:3000'), true);
    assert.equal(isAllowedOrigin('https://evil-attacker.com'), false);
    assert.equal(isAllowedOrigin('https://foodfax.in.evil.com'), false);

    assert.equal(
      getCorsOrigin({ headers: { origin: 'https://evil-attacker.com' } } as any),
      null
    );
    assert.equal(
      getCorsOrigin({ headers: { origin: 'https://foodfax.in' } } as any),
      'https://foodfax.in'
    );
  });

  it('verifies HMAC-SHA256 webhook signatures with timingSafeEqual and rejects invalid hex or tampered payloads', () => {
    const secret = 'prod_webhook_secret_xyz';
    const rawBody = JSON.stringify({ order_id: 'ord-1', payment_id: 'pay-1', amount: 100, status: 'success' });
    const validSig = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

    assert.equal(verifyHmacSha256Signature(rawBody, validSig, secret), true);
    assert.equal(verifyHmacSha256Signature(rawBody, validSig.toUpperCase(), secret), true);
    assert.equal(verifyHmacSha256Signature(rawBody, 'not-hex-zzzz', secret), false);
    assert.equal(verifyHmacSha256Signature(rawBody, 'abcd', secret), false);
    assert.equal(verifyHmacSha256Signature(rawBody.replace('100', '1'), validSig, secret), false);
    assert.equal(verifyHmacSha256Signature(rawBody, validSig, ''), false);
  });

  it('preserves all public exports on firestoreSyncService and authService facades', () => {
    assert.equal(firestoreSync, supabaseSync);
    assert.equal(typeof firestoreSync.getShops, 'function');
    assert.equal(typeof firestoreSync.saveOrder, 'function');
    assert.equal(typeof firestoreSync.generateOrderToken, 'function');
    assert.equal(typeof normalizeShopDoc, 'function');
    assert.equal(typeof normalizeOrderDoc, 'function');
    assert.equal(typeof normalizeMenuItemDoc, 'function');
    assert.equal(typeof isShopSuspendedOrKycPending, 'function');
    assert.ok(MOCK_SHOP_IDS.has('sharma-vada-pav'));

    assert.equal(typeof authService.login, 'function');
    assert.equal(typeof authService.registerCustomer, 'function');
    assert.equal(typeof authService.logout, 'function');
    assert.equal(typeof validatePasswordFormat, 'function');
    assert.equal(typeof validateEmailOrPhoneInput, 'function');
    assert.equal(DEMO_CUSTOMER.role, 'customer');
    assert.equal(DEMO_OWNER.role, 'owner');
  });

  it('strips internal gateway secret fields when normalizing public shop documents', () => {
    const shop = normalizeShopDoc({
      id: 'shop-1',
      name: 'Test Stall',
      upiqrpay_api_key: 'secret-key-should-not-leak',
      upiqrpay_webhook_secret: 'secret-wh-should-not-leak',
    });
    assert.equal(shop.upiqrpayApiKey, undefined);
    assert.equal(shop.upiqrpayWebhookSecret, undefined);
  });
});
