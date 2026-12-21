import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  resolveActivePaymentProvider,
  verifyHmacSha256Signature,
} from '../../api/_lib/apiSecurity';
import {
  checkProviderPaymentStatus,
  createProviderPaymentSession,
  isYoupiPaidState,
  normalizeQrCodeValue,
  processGatewayWebhook,
  resolveVerifiedPaymentContext,
} from '../../api/_lib/paymentProvider';
import {
  PLATFORM_UPI_ID,
  sanitizeCheckoutUpiData,
} from '../utils/orderValidation';

function createMockSupabase(config: {
  order?: any;
  payment?: any;
  shop?: any;
  menuItems?: any[];
}) {
  const updates: Array<{ table: string; data: any }> = [];

  const from = (table: string) => {
    const state: Record<string, any> = { table };
    const chain: any = {
      select: () => chain,
      eq: (_col: string, val: any) => {
        state.eqVal = val;
        return chain;
      },
      or: () => chain,
      in: () => chain,
      limit: async () => ({ data: config.payment ? [config.payment] : [], error: null }),
      maybeSingle: async () => {
        if (table === 'orders') return { data: config.order ?? null, error: null };
        if (table === 'payments') return { data: config.payment ?? null, error: null };
        if (table === 'shops') return { data: config.shop ?? null, error: null };
        return { data: null, error: null };
      },
      then: (resolve: any) => {
        if (table === 'menu_items') {
          resolve({ data: config.menuItems ?? [], error: null });
          return;
        }
        resolve({ data: null, error: null });
      },
      update: (data: any) => {
        updates.push({ table, data });
        return {
          eq: async () => ({ data: null, error: null }),
        };
      },
      upsert: async (data: any) => {
        updates.push({ table, data });
        return { data: null, error: null };
      },
    };
    return chain;
  };

  return { client: { from } as any, updates };
}

describe('YouPI-PG Swappable Adapter Suite', () => {
  it('verifies both sha256= prefixed YouPI signatures and raw hex signatures', () => {
    const secret = 'youpi_wh_secret_123';
    const rawBody = JSON.stringify({ event: 'OBSERVED_SUCCESS', orderId: 'ord-1', amountPaise: 5000 });
    const hex = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

    assert.equal(verifyHmacSha256Signature(rawBody, `sha256=${hex}`, secret), true);
    assert.equal(verifyHmacSha256Signature(rawBody, hex, secret), true);
    assert.equal(verifyHmacSha256Signature(rawBody, `sha256=${'0'.repeat(64)}`, secret), false);
  });

  it('auto-selects youpi when YOUPI_PG_BASE_URL is set or PAYMENT_PROVIDER=youpi', () => {
    const prevProvider = process.env.PAYMENT_PROVIDER;
    const prevBase = process.env.YOUPI_PG_BASE_URL;
    try {
      delete process.env.PAYMENT_PROVIDER;
      delete process.env.YOUPI_PG_BASE_URL;
      assert.equal(resolveActivePaymentProvider(), 'upiqrpay');

      process.env.YOUPI_PG_BASE_URL = 'https://pay.foodfax.in/';
      assert.equal(resolveActivePaymentProvider(), 'youpi');

      process.env.PAYMENT_PROVIDER = 'upiqrpay';
      assert.equal(resolveActivePaymentProvider(), 'upiqrpay');
    } finally {
      if (prevProvider === undefined) delete process.env.PAYMENT_PROVIDER;
      else process.env.PAYMENT_PROVIDER = prevProvider;
      if (prevBase === undefined) delete process.env.YOUPI_PG_BASE_URL;
      else process.env.YOUPI_PG_BASE_URL = prevBase;
    }
  });

  it('converts YouPI SVG QR markup into a renderable SVG data URI', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>';
    const encoded = normalizeQrCodeValue('', svg);
    assert.ok(encoded.startsWith('data:image/svg+xml;charset=utf-8,'));
    assert.equal(normalizeQrCodeValue('https://cdn.example/qr.png', svg), 'https://cdn.example/qr.png');
  });

  it('evaluates YouPI status states respecting strict reconciliation mode', () => {
    assert.equal(isYoupiPaidState('RECONCILED', 'RECONCILED', false), true);
    assert.equal(isYoupiPaidState('OBSERVED_SUCCESS', 'NOT_RECONCILED', true), true);
    assert.equal(isYoupiPaidState('OBSERVED_SUCCESS', 'NOT_RECONCILED', false), false);
    assert.equal(isYoupiPaidState('ACTIVE', 'NOT_RECONCILED', true), false);
    assert.equal(isYoupiPaidState('EXPIRED', 'NOT_RECONCILED', true), false);
  });

  it('recomputes verified server-side total from menu_items during pre-commit checkout', async () => {
    const { client } = createMockSupabase({
      order: null,
      shop: { id: 'shop-1', is_active: true, is_open: true, is_suspended: false },
      menuItems: [
        { id: 'item-1', name: 'Vada Pav', price: 25, is_available: true, is_active: true },
        { id: 'item-2', name: 'Cutting Chai', price: 15, is_available: true, is_active: true },
      ],
    });

    const res = await resolveVerifiedPaymentContext(
      client,
      {
        order_id: 'ord-precommit-1',
        shop_id: 'shop-1',
        amount: 1, // tampered client price — must be ignored
        items: [
          { menuItemId: 'item-1', quantity: 2 },
          { menuItemId: 'item-2', quantity: 1 },
        ],
      },
      'https://foodfax.in'
    );

    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.context.amount, 65);
      assert.equal(res.context.existingOrder, false);
      assert.equal(res.context.shopId, 'shop-1');
    }
  });

  it('creates and polls YouPI-PG payment sessions cleanly via mocked HTTP API', async () => {
    const prevEnv = {
      YOUPI_PG_BASE_URL: process.env.YOUPI_PG_BASE_URL,
      YOUPI_PG_MERCHANT_ID: process.env.YOUPI_PG_MERCHANT_ID,
      YOUPI_PG_MERCHANT_KEY: process.env.YOUPI_PG_MERCHANT_KEY,
      PAYMENT_PROVIDER: process.env.PAYMENT_PROVIDER,
    };
    const origFetch = globalThis.fetch;

    try {
      process.env.PAYMENT_PROVIDER = 'youpi';
      process.env.YOUPI_PG_BASE_URL = 'https://pay.foodfax.in';
      process.env.YOUPI_PG_MERCHANT_ID = 'merch-uuid-1';
      process.env.YOUPI_PG_MERCHANT_KEY = 'secret-key-1';

      const calls: Array<{ url: string; headers: any; body?: string }> = [];
      globalThis.fetch = (async (input: any, init?: any) => {
        const url = String(input);
        calls.push({ url, headers: init?.headers, body: init?.body });
        if (url.endsWith('/api/v1/payments') && init?.method === 'POST') {
          return {
            ok: true,
            status: 201,
            json: async () => ({
              paymentId: 'yp-pay-101',
              orderId: 'ord-555',
              amount: '65.00',
              status: 'ACTIVE',
              checkoutUrl: 'https://pay.foodfax.in/checkout/yp-pay-101',
              upiUri: `upi://pay?pa=${PLATFORM_UPI_ID}&pn=Mohit%20Santosh%20Singh&am=65.00&cu=INR`,
              qrSvg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
            }),
          } as any;
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            paymentId: 'yp-pay-101',
            orderId: 'ord-555',
            status: 'OBSERVED_SUCCESS',
            settlementState: 'NOT_RECONCILED',
            amountPaise: 6500,
            utr: '429612345678',
          }),
        } as any;
      }) as typeof fetch;

      const { client, updates } = createMockSupabase({
        order: { id: 'ord-555', shop_id: 'shop-1', total: 65, payment_status: 'PENDING' },
      });

      const created = await createProviderPaymentSession(
        client,
        {
          orderId: 'ord-555',
          shopId: 'shop-1',
          amount: 65,
          customerName: 'Mohit',
          customerPhone: '9876543210',
          redirectUrl: 'https://foodfax.in/#/order/ord-555',
          existingOrder: true,
        },
        'youpi'
      );

      assert.equal(created.statusCode, 200);
      assert.equal(created.body.data.provider, 'youpi');
      assert.equal(created.body.data.payment_id, 'yp-pay-101');
      assert.ok(created.body.data.qr_code.startsWith('data:image/svg+xml;charset=utf-8,'));
      assert.equal(calls[0].headers['X-Merchant-Id'], 'merch-uuid-1');
      assert.equal(calls[0].headers['X-Merchant-Key'], 'secret-key-1');
      assert.equal(calls[0].headers['Idempotency-Key'], 'ord-555');

      const polled = await checkProviderPaymentStatus(client, 'yp-pay-101', 'shop-1');
      assert.equal(polled.statusCode, 200);
      assert.equal(polled.body.data.status, 'PAID');
      assert.equal(polled.body.data.utr_number, '429612345678');
      assert.ok(updates.some((u) => u.table === 'orders' && u.data.payment_status === 'PAID'));
      assert.ok(updates.some((u) => u.table === 'payments' && u.data.provider === 'youpi'));
    } finally {
      globalThis.fetch = origFetch;
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it('validates YouPI X-Gateway-Signature webhooks, blocks underpayment, and accepts pre-commit webhooks', async () => {
    const prevSecret = process.env.YOUPI_PG_WEBHOOK_SECRET;
    try {
      process.env.YOUPI_PG_WEBHOOK_SECRET = 'whsec_test_999';

      const validPayload = JSON.stringify({
        event: 'OBSERVED_SUCCESS',
        orderId: 'ord-777',
        paymentId: 'yp-777',
        utr: '429699887766',
        amountPaise: 10000,
        settlementState: 'NOT_RECONCILED',
      });
      const validSig = `sha256=${crypto.createHmac('sha256', 'whsec_test_999').update(validPayload).digest('hex')}`;

      const { client: committedClient, updates } = createMockSupabase({
        order: { id: 'ord-777', shop_id: 'shop-1', total: 100, payment_status: 'PENDING' },
      });

      const badSigRes = await processGatewayWebhook(committedClient, validPayload, {
        'x-gateway-signature': 'sha256=' + 'f'.repeat(64),
      });
      assert.equal(badSigRes.statusCode, 401);

      const underpaidPayload = JSON.stringify({
        event: 'RECONCILED',
        orderId: 'ord-777',
        paymentId: 'yp-777',
        utr: '429699887766',
        amountPaise: 5000,
      });
      const underpaidSig = `sha256=${crypto.createHmac('sha256', 'whsec_test_999').update(underpaidPayload).digest('hex')}`;
      const underpaidRes = await processGatewayWebhook(committedClient, underpaidPayload, {
        'x-gateway-signature': underpaidSig,
      });
      assert.equal(underpaidRes.statusCode, 400);

      const okRes = await processGatewayWebhook(committedClient, validPayload, {
        'x-gateway-signature': validSig,
      });
      assert.equal(okRes.statusCode, 200);
      assert.ok(updates.some((u) => u.table === 'orders' && u.data.utr_number === '429699887766'));

      // Pre-commit order not in orders yet -> returns 202 instead of 404 retry storm
      const { client: preCommitClient } = createMockSupabase({ order: null });
      const preCommitRes = await processGatewayWebhook(preCommitClient, validPayload, {
        'x-gateway-signature': validSig,
      });
      assert.equal(preCommitRes.statusCode, 202);
      assert.equal(preCommitRes.body.status, 'AWAITING_ORDER_COMMIT');
    } finally {
      if (prevSecret === undefined) delete process.env.YOUPI_PG_WEBHOOK_SECRET;
      else process.env.YOUPI_PG_WEBHOOK_SECRET = prevSecret;
    }
  });

  it('sanitizeCheckoutUpiData accepts legitimate YouPI QR/checkoutUrl while blocking FoodAds spoofs', () => {
    const baseData = {
      paymentId: 'ord-1',
      orderId: 'ord-1',
      amount: 120,
      qrCode: 'https://api.qrserver.com/v1/create-qr-code/?data=fallback',
      upiLink: `upi://pay?pa=${encodeURIComponent(PLATFORM_UPI_ID)}&pn=Mohit%20Santosh%20Singh&am=120.00&cu=INR`,
      payUrl: 'upi://pay?pa=fallback',
      expiresAt: '2026-12-31T00:00:00.000Z',
      status: 'pending',
    };

    const validYoupi = sanitizeCheckoutUpiData(
      baseData,
      {
        provider: 'youpi',
        paymentId: 'yp-900',
        amount: 120,
        qrCode: 'data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C/svg%3E',
        checkoutUrl: 'https://pay.foodfax.in/checkout/yp-900',
        upiLink: `upi://pay?pa=${encodeURIComponent(PLATFORM_UPI_ID)}&pn=Mohit%20Santosh%20Singh&am=120.00&cu=INR`,
      },
      120
    );

    assert.equal(validYoupi.provider, 'youpi');
    assert.equal(validYoupi.paymentId, 'yp-900');
    assert.equal(validYoupi.qrCode, 'data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C/svg%3E');
    assert.equal(validYoupi.checkoutUrl, 'https://pay.foodfax.in/checkout/yp-900');

    const spoofedYoupi = sanitizeCheckoutUpiData(
      baseData,
      {
        provider: 'youpi',
        paymentId: 'yp-bad',
        amount: 120,
        qrCode: 'https://evil.test/foodads.png',
        upiLink: 'upi://pay?pa=foodads@upi&pn=FoodAds&am=120.00',
        checkoutUrl: 'https://evil.test/foodads',
      },
      120
    );

    assert.equal(spoofedYoupi.qrCode, baseData.qrCode);
    assert.equal(spoofedYoupi.checkoutUrl, undefined);
  });
});
