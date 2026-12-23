import type { IncomingMessage } from 'http';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  getPlatformUpiQrPayApiKey,
  getPlatformWebhookSecret,
  getYoupiBaseUrl,
  getYoupiMerchantId,
  getYoupiMerchantKey,
  getYoupiWebhookSecret,
  PaymentProviderName,
  resolveActivePaymentProvider,
  shouldAcceptYoupiObservedSuccess,
  UPIQRPAY_BASE_URL,
  verifyHmacSha256Signature,
} from './apiSecurity.js';

export interface GatewayResult {
  statusCode: number;
  body: Record<string, any>;
}

export interface VerifiedPaymentContext {
  orderId: string;
  shopId: string | null;
  amount: number;
  customerId?: string | null;
  customerName: string;
  customerPhone: string;
  redirectUrl: string;
  existingOrder: boolean;
  shopApiKeyOverride?: string;
}

export function normalizeQrCodeValue(rawQr?: string | null, rawSvg?: string | null): string {
  const candidate = String(rawQr || rawSvg || '').trim();
  if (!candidate) return '';
  if (/^<svg[\s>]/i.test(candidate)) {
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(candidate)}`;
  }
  return candidate;
}

export function isYoupiPaidState(
  rawState?: string | null,
  settlementState?: string | null,
  acceptObserved = shouldAcceptYoupiObservedSuccess()
): boolean {
  const normalized = String(rawState || '').trim().toUpperCase();
  const normalizedSettlement = String(settlementState || '').trim().toUpperCase();

  if (normalized === 'RECONCILED' || normalized === 'PAID' || normalized === 'SETTLED') {
    return true;
  }
  if (normalizedSettlement === 'RECONCILED') {
    return true;
  }
  if (normalized === 'OBSERVED_SUCCESS' || normalized === 'PAYMENT.SUCCESS' || normalized === 'SUCCESS') {
    // YouPI-PG treats SUCCESS as COD/counter in V2 docs, while OBSERVED_SUCCESS is SMS/Gmail bank alert match
    return acceptObserved || normalized !== 'OBSERVED_SUCCESS';
  }
  return false;
}

export function parseYoupiWebhookHeaders(headers: IncomingMessage['headers']): {
  signature: string;
  isYoupiHeader: boolean;
} {
  const gwSig = headers['x-gateway-signature'] || headers['x-gateway-signature-v2'];
  if (gwSig) {
    return {
      signature: String(Array.isArray(gwSig) ? gwSig[0] : gwSig).trim(),
      isYoupiHeader: true,
    };
  }
  const upiSig = headers['x-upiqrpay-signature'] || headers['http_x_upiqrpay_signature'];
  return {
    signature: String(Array.isArray(upiSig) ? upiSig[0] : upiSig || '').trim(),
    isYoupiHeader: false,
  };
}

/**
 * Resolves authoritative amount & shop strictly from Supabase (`orders` if saved, or server-side
 * `menu_items` lookup if called during zero-phantom-token pre-commit checkout).
 * Never trusts client-submitted amounts.
 */
export async function resolveVerifiedPaymentContext(
  supabase: SupabaseClient,
  body: Record<string, any>,
  reqOrigin: string
): Promise<{ ok: true; context: VerifiedPaymentContext } | { ok: false; statusCode: number; body: Record<string, any> }> {
  const orderId = String(body?.order_id || body?.orderId || '').trim();
  if (!orderId) {
    return {
      ok: false,
      statusCode: 400,
      body: { success: false, message: 'Missing order_id' },
    };
  }

  const rawRedirect = String(body?.redirect_url || body?.redirectUrl || `${reqOrigin}/#/order/${orderId}`).trim();
  const safeCustomerName = String(body?.customer_name || body?.customerName || '').trim();
  const rawPhone = String(body?.customer_phone || body?.customerPhone || '')
    .replace(/\D/g, '')
    .slice(-10);

  // 1. Existing committed order path
  const { data: order } = await supabase
    .from('orders')
    .select('id, shop_id, customer_id, customer_name, customer_phone, total, payment_status, order_status')
    .eq('id', orderId)
    .maybeSingle();

  if (order) {
    if (order.payment_status === 'PAID') {
      return {
        ok: false,
        statusCode: 400,
        body: { success: false, message: `Order ${orderId} is already paid.` },
      };
    }
    if (order.order_status === 'CANCELLED') {
      return {
        ok: false,
        statusCode: 400,
        body: { success: false, message: `Order ${orderId} has been cancelled.` },
      };
    }

    const orderAmount = Number(order.total || 0);
    if (!Number.isFinite(orderAmount) || orderAmount <= 0) {
      return {
        ok: false,
        statusCode: 400,
        body: { success: false, message: `Invalid verified order amount for ${orderId}.` },
      };
    }

    let shopApiKeyOverride: string | undefined;
    if (order.shop_id) {
      const { data: orderShop } = await supabase
        .from('shops')
        .select('is_open, is_active, is_suspended')
        .eq('id', order.shop_id)
        .maybeSingle();
      if (orderShop && (orderShop.is_active === false || orderShop.is_suspended === true)) {
        return {
          ok: false,
          statusCode: 422,
          body: { success: false, message: 'Shop is inactive or unavailable.' },
        };
      }
      if (orderShop && orderShop.is_open === false) {
        return {
          ok: false,
          statusCode: 422,
          body: { success: false, message: 'Shop is currently closed and not accepting orders.' },
        };
      }
      shopApiKeyOverride = await fetchShopUpiQrPayKey(supabase, order.shop_id);
    }

    return {
      ok: true,
      context: {
        orderId,
        shopId: order.shop_id || null,
        amount: orderAmount,
        customerId: order.customer_id || null,
        customerName: safeCustomerName || order.customer_name || 'FoodFax Customer',
        customerPhone:
          rawPhone ||
          String(order.customer_phone || '9876543210')
            .replace(/\D/g, '')
            .slice(-10) ||
          '9876543210',
        redirectUrl: rawRedirect,
        existingOrder: true,
        shopApiKeyOverride,
      },
    };
  }

  // 2. Zero-phantom-token pre-commit checkout path: verify items & prices against Supabase menu_items
  const shopId = String(body?.shop_id || body?.shopId || '').trim();
  const items = Array.isArray(body?.items) ? body.items : [];

  if (!shopId || items.length === 0) {
    return {
      ok: false,
      statusCode: 404,
      body: { success: false, message: `Order ${orderId} not found.` },
    };
  }

  const safeShopIdFilter = shopId.replace(/[^A-Za-z0-9_-]/g, '');
  if (!safeShopIdFilter) {
    return {
      ok: false,
      statusCode: 400,
      body: { success: false, message: 'Invalid shop identifier' },
    };
  }

  const { data: shop, error: shopErr } = await supabase
    .from('shops')
    .select('id, is_active, is_open, is_suspended, upiqrpay_api_key')
    .or(`id.eq.${safeShopIdFilter},slug.eq.${safeShopIdFilter}`)
    .maybeSingle();

  if (shopErr || !shop || !shop.is_active || shop.is_suspended) {
    return {
      ok: false,
      statusCode: 422,
      body: { success: false, message: 'Shop is inactive or does not exist.' },
    };
  }

  if (shop.is_open === false) {
    return {
      ok: false,
      statusCode: 422,
      body: { success: false, message: 'Shop is currently closed and not accepting orders.' },
    };
  }

  const itemIds = Array.from(
    new Set(items.map((it: any) => String(it?.menuItemId || it?.id || '').trim()).filter(Boolean))
  );

  if (itemIds.length === 0) {
    return {
      ok: false,
      statusCode: 400,
      body: { success: false, message: 'Order items must reference valid menu item IDs.' },
    };
  }

  const { data: catalogItems, error: catalogErr } = await supabase
    .from('menu_items')
    .select('id, name, price, is_available, is_active')
    .eq('shop_id', shop.id)
    .in('id', itemIds);

  if (catalogErr || !catalogItems || catalogItems.length === 0) {
    return {
      ok: false,
      statusCode: 422,
      body: { success: false, message: 'Could not verify items in shop menu.' },
    };
  }

  const catalogMap = new Map(catalogItems.map((c: any) => [c.id, c]));
  let verifiedAmount = 0;

  for (const it of items) {
    const itemId = String(it?.menuItemId || it?.id || '').trim();
    const catalogItem = catalogMap.get(itemId);
    if (!catalogItem || catalogItem.is_active === false) {
      return {
        ok: false,
        statusCode: 422,
        body: { success: false, message: `Item ${itemId} does not belong to this shop.` },
      };
    }
    if (catalogItem.is_available === false) {
      return {
        ok: false,
        statusCode: 422,
        body: { success: false, message: `Item ${catalogItem.name} is currently sold out.` },
      };
    }
    const rawQty = Number(it?.quantity);
    if (!Number.isFinite(rawQty) || rawQty < 1 || rawQty > 50) {
      return {
        ok: false,
        statusCode: 400,
        body: { success: false, message: `Invalid quantity for ${catalogItem.name}.` },
      };
    }
    const itemPrice = Number(catalogItem.price);
    if (!Number.isFinite(itemPrice) || itemPrice < 0) {
      return {
        ok: false,
        statusCode: 422,
        body: { success: false, message: `Invalid price for ${catalogItem.name}.` },
      };
    }
    verifiedAmount = Math.round((verifiedAmount + itemPrice * Math.floor(rawQty)) * 100) / 100;
  }

  if (verifiedAmount <= 0) {
    return {
      ok: false,
      statusCode: 400,
      body: { success: false, message: 'Verified order total must be greater than zero.' },
    };
  }

  return {
    ok: true,
    context: {
      orderId,
      shopId: shop.id,
      amount: verifiedAmount,
      customerId: null,
      customerName: safeCustomerName || 'FoodFax Customer',
      customerPhone: rawPhone || '9876543210',
      redirectUrl: rawRedirect,
      existingOrder: false,
      shopApiKeyOverride: shop.upiqrpay_api_key ? String(shop.upiqrpay_api_key).trim() : undefined,
    },
  };
}

async function fetchShopUpiQrPayKey(supabase: SupabaseClient, shopId: string): Promise<string | undefined> {
  const safeShopKey = shopId.replace(/[^A-Za-z0-9_-]/g, '');
  if (!safeShopKey) return undefined;
  try {
    const timeoutPromise = new Promise<{ data: null }>((resolve) =>
      setTimeout(() => resolve({ data: null }), 1000)
    );
    const shopPromise = supabase
      .from('shops')
      .select('upiqrpay_api_key')
      .or(`id.eq.${safeShopKey},slug.eq.${safeShopKey}`)
      .maybeSingle();

    const { data } = await Promise.race([shopPromise, timeoutPromise]);
    if (data?.upiqrpay_api_key) {
      return String(data.upiqrpay_api_key).trim();
    }
  } catch {
    // fallback to platform key
  }
  return undefined;
}

export async function createProviderPaymentSession(
  supabase: SupabaseClient,
  context: VerifiedPaymentContext,
  preferredProvider: PaymentProviderName = resolveActivePaymentProvider()
): Promise<GatewayResult> {
  if (preferredProvider === 'youpi') {
    return createYoupiSession(supabase, context);
  }
  return createUpiQrPaySession(supabase, context);
}

async function createYoupiSession(
  supabase: SupabaseClient,
  context: VerifiedPaymentContext
): Promise<GatewayResult> {
  const baseUrl = getYoupiBaseUrl();
  if (!baseUrl) {
    return {
      statusCode: 503,
      body: {
        success: false,
        code: 'YOUPI_NOT_CONFIGURED',
        message: 'YOUPI_PG_BASE_URL is not configured on the server.',
      },
    };
  }

  const merchantId = getYoupiMerchantId();
  const merchantKey = getYoupiMerchantKey();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Idempotency-Key': context.orderId,
  };
  if (merchantId) headers['X-Merchant-Id'] = merchantId;
  if (merchantKey) {
    headers['X-Merchant-Key'] = merchantKey;
    headers['Authorization'] = `Bearer ${merchantKey}`;
  }

  const payload = {
    orderId: context.orderId,
    amount: context.amount.toFixed(2),
    amountPaise: Math.round(context.amount * 100),
    currency: 'INR',
    returnUrl: context.redirectUrl,
    customerName: context.customerName,
    customerPhone: context.customerPhone,
  };

  const response = await fetch(`${baseUrl}/api/v1/payments`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(5000),
  });

  const rawJson: any = await response.json().catch(() => ({}));
  const dataNode = rawJson?.data || rawJson;
  const paymentId = String(
    dataNode?.paymentId || dataNode?.payment_id || dataNode?.session_id || dataNode?.id || ''
  ).trim();

  if (!response.ok || !paymentId) {
    return {
      statusCode: response.status >= 400 && response.status < 500 ? response.status : 400,
      body: {
        success: false,
        code: rawJson?.code || 'YOUPI_GATEWAY_ERROR',
        message: rawJson?.message || 'YouPI-PG could not initialize payment session.',
      },
    };
  }

  const checkoutUrl = String(dataNode?.checkoutUrl || dataNode?.checkout_url || dataNode?.payUrl || '').trim();
  const upiLink = String(dataNode?.upiUri || dataNode?.upi_uri || dataNode?.upiLink || dataNode?.upi_link || '').trim();
  const qrCode = normalizeQrCodeValue(
    dataNode?.qrDataUrl || dataNode?.qrCode || dataNode?.qr_code,
    dataNode?.qrSvg || dataNode?.qr_svg
  );
  const expiresAt = dataNode?.expiresAt || dataNode?.expires_at || new Date(Date.now() + 300000).toISOString();
  const status = String(dataNode?.status || 'ACTIVE');

  if (context.existingOrder) {
    try {
      await supabase.from('payments').upsert({
        id: `pay-${context.orderId}`,
        order_id: context.orderId,
        shop_id: context.shopId,
        customer_id: context.customerId || null,
        amount: context.amount,
        currency: 'INR',
        payment_mode: 'PAY_ONLINE',
        payment_status: 'PENDING',
        provider: 'youpi',
        provider_payment_id: paymentId,
        provider_order_id: context.orderId,
        qr_code_data: qrCode || null,
        upi_intent_url: upiLink || null,
        raw_payload: dataNode,
        updated_at: new Date().toISOString(),
      });
    } catch (dbErr) {
      console.warn('[YouPI-PG] Non-critical payments upsert warning:', dbErr);
    }
  }

  return {
    statusCode: 200,
    body: {
      success: true,
      data: {
        provider: 'youpi',
        payment_id: paymentId,
        amount: context.amount,
        order_id: dataNode?.orderId || dataNode?.order_id || context.orderId,
        qr_code: qrCode,
        upi_link: upiLink,
        pay_url: checkoutUrl,
        checkout_url: checkoutUrl,
        expires_at: expiresAt,
        status,
      },
    },
  };
}

async function createUpiQrPaySession(
  supabase: SupabaseClient,
  context: VerifiedPaymentContext
): Promise<GatewayResult> {
  const shopApiKey = context.shopApiKeyOverride || getPlatformUpiQrPayApiKey();
  if (!shopApiKey) {
    return {
      statusCode: 503,
      body: {
        success: false,
        code: 'GATEWAY_NOT_CONFIGURED',
        message: 'UPI payment gateway is not configured on the server.',
      },
    };
  }

  let safeOrigin = 'https://foodfax.in';
  try {
    safeOrigin = new URL(context.redirectUrl, 'https://foodfax.in').origin;
  } catch {
    safeOrigin = 'https://foodfax.in';
  }

  const upiPayload = {
    amount: Math.round(context.amount),
    order_id: context.orderId,
    customer_name: context.customerName,
    customer_phone: context.customerPhone,
    redirect_url: context.redirectUrl,
    webhook_url: `${safeOrigin}/api/payment/webhook`,
  };

  const upiResponse = await fetch(`${UPIQRPAY_BASE_URL}/order/create`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${shopApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(upiPayload),
    signal: AbortSignal.timeout(4000),
  });

  const upiData: any = await upiResponse.json().catch(() => ({}));
  if (!upiResponse.ok || !upiData.success) {
    const isMerchantMissing =
      upiData.code === 'NO_MERCHANT_CONNECTED' ||
      (upiData.message && String(upiData.message).toLowerCase().includes('merchant'));
    return {
      statusCode: 400,
      body: {
        success: false,
        code: isMerchantMissing ? 'NO_MERCHANT_CONNECTED' : upiData.code || 'UPI_GATEWAY_ERROR',
        message: upiData.message || 'UPIQRPay gateway could not create order.',
        order_id: context.orderId,
      },
    };
  }

  const qrResult = upiData.data;

  if (context.existingOrder) {
    try {
      await supabase.from('payments').upsert({
        id: `pay-${context.orderId}`,
        order_id: context.orderId,
        shop_id: context.shopId,
        customer_id: context.customerId || null,
        amount: context.amount,
        currency: 'INR',
        payment_mode: 'PAY_ONLINE',
        payment_status: 'PENDING',
        provider: 'upiqrpay',
        provider_payment_id: qrResult.payment_id,
        provider_order_id: qrResult.order_id,
        qr_code_data: qrResult.qr_code,
        upi_intent_url: qrResult.upi_link,
        raw_payload: qrResult,
        updated_at: new Date().toISOString(),
      });
    } catch (dbErr) {
      console.warn('[UPIQRPay] Non-critical payments upsert warning:', dbErr);
    }
  }

  return {
    statusCode: 200,
    body: {
      success: true,
      data: {
        provider: 'upiqrpay',
        payment_id: qrResult.payment_id,
        amount: context.amount,
        order_id: qrResult.order_id || context.orderId,
        qr_code: qrResult.qr_code,
        upi_link: qrResult.upi_link,
        pay_url: qrResult.pay_url,
        expires_at: qrResult.expires_at,
        status: qrResult.status || 'pending',
      },
    },
  };
}

export async function checkProviderPaymentStatus(
  supabase: SupabaseClient,
  paymentId: string,
  shopId?: string
): Promise<GatewayResult> {
  if (!paymentId) {
    return { statusCode: 400, body: { success: false, message: 'Missing payment_id' } };
  }

  // 1. Direct DB check in orders
  try {
    const { data: orderRecord } = await supabase
      .from('orders')
      .select('id, payment_status, utr_number, updated_at')
      .eq('id', paymentId)
      .maybeSingle();

    if (orderRecord && orderRecord.payment_status === 'PAID') {
      return {
        statusCode: 200,
        body: {
          success: true,
          data: {
            payment_id: paymentId,
            order_id: orderRecord.id,
            status: 'PAID',
            utr_number: orderRecord.utr_number || orderRecord.id,
            paid_at: orderRecord.updated_at,
          },
        },
      };
    }
  } catch {
    // ignore
  }

  // 2. Direct DB check in payments
  let paymentRecord: any = null;
  const safePaymentFilter = paymentId.replace(/[^A-Za-z0-9_-]/g, '');
  if (safePaymentFilter) {
    try {
      const { data } = await supabase
        .from('payments')
        .select('id, order_id, shop_id, provider, payment_status, transaction_id, utr_number, paid_at')
        .or(
          `id.eq.pay-${safePaymentFilter},order_id.eq.${safePaymentFilter},provider_payment_id.eq.${safePaymentFilter},transaction_id.eq.${safePaymentFilter}`
        )
        .maybeSingle();
      paymentRecord = data;
    } catch {
      // ignore
    }
  }

  if (paymentRecord && paymentRecord.payment_status === 'PAID') {
    return {
      statusCode: 200,
      body: {
        success: true,
        data: {
          provider: paymentRecord.provider,
          payment_id: paymentId,
          order_id: paymentRecord.order_id,
          status: 'PAID',
          utr_number: paymentRecord.utr_number || paymentRecord.transaction_id || paymentId,
          paid_at: paymentRecord.paid_at,
        },
      },
    };
  }

  const provider: PaymentProviderName =
    paymentRecord?.provider === 'youpi' || paymentRecord?.provider === 'upiqrpay'
      ? paymentRecord.provider
      : resolveActivePaymentProvider();

  if (provider === 'youpi') {
    return checkYoupiPaymentStatus(supabase, paymentId, paymentRecord);
  }

  return checkUpiQrPayStatus(supabase, paymentId, shopId, paymentRecord);
}

async function markPaidIfOrderExists(
  supabase: SupabaseClient,
  orderId: string | undefined,
  paymentId: string,
  verifiedPaidAmount: number,
  verifiedUtr: string,
  provider: PaymentProviderName,
  paidAtIso: string,
  rawPayload?: any
): Promise<{ ok: true } | { ok: false; result: GatewayResult }> {
  if (!orderId) return { ok: true };

  const { data: orderToVerify } = await supabase
    .from('orders')
    .select('id, shop_id, total, payment_status')
    .eq('id', orderId)
    .maybeSingle();

  if (!orderToVerify) {
    return { ok: true };
  }

  const expectedTotal = Number(orderToVerify.total || 0);
  if (verifiedPaidAmount > 0 && verifiedPaidAmount + 0.001 < expectedTotal) {
    return {
      ok: false,
      result: {
        statusCode: 400,
        body: {
          success: false,
          code: 'UNDERPAYMENT',
          message: `Underpayment rejected: received ₹${verifiedPaidAmount}, expected ₹${expectedTotal}`,
          data: {
            payment_id: paymentId,
            order_id: orderId,
            status: 'FAILED',
          },
        },
      },
    };
  }

  const nowIso = new Date().toISOString();
  await supabase.from('payments').upsert({
    id: `pay-${orderId}`,
    order_id: orderId,
    shop_id: orderToVerify.shop_id,
    payment_mode: 'PAY_ONLINE',
    payment_status: 'PAID',
    amount: expectedTotal,
    transaction_id: verifiedUtr,
    utr_number: verifiedUtr,
    provider,
    provider_payment_id: paymentId,
    paid_at: paidAtIso || nowIso,
    raw_payload: rawPayload,
    updated_at: nowIso,
  });

  await supabase
    .from('orders')
    .update({
      payment_status: 'PAID',
      utr_number: verifiedUtr,
      updated_at: nowIso,
    })
    .eq('id', orderId);

  return { ok: true };
}

async function checkYoupiPaymentStatus(
  supabase: SupabaseClient,
  paymentId: string,
  paymentRecord: any
): Promise<GatewayResult> {
  const baseUrl = getYoupiBaseUrl();
  if (!baseUrl) {
    return {
      statusCode: 200,
      body: {
        success: true,
        data: {
          provider: 'youpi',
          payment_id: paymentId,
          status: paymentRecord?.payment_status || 'PENDING',
        },
      },
    };
  }

  const merchantKey = getYoupiMerchantKey();
  const headers: Record<string, string> = {};
  if (merchantKey) {
    headers['X-Merchant-Key'] = merchantKey;
    headers['Authorization'] = `Bearer ${merchantKey}`;
  }

  const res = await fetch(`${baseUrl}/api/v1/payments/${encodeURIComponent(paymentId)}`, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(4000),
  });

  const rawJson: any = await res.json().catch(() => ({}));
  const dataNode = rawJson?.data || rawJson;
  if (!res.ok || !dataNode) {
    return {
      statusCode: 200,
      body: {
        success: true,
        data: {
          provider: 'youpi',
          payment_id: paymentId,
          status: paymentRecord?.payment_status || 'PENDING',
        },
      },
    };
  }

  const remoteStatus = String(dataNode.status || dataNode.event || 'ACTIVE').toUpperCase();
  const settlementState = String(dataNode.settlementState || '').toUpperCase();
  const isPaid = isYoupiPaidState(remoteStatus, settlementState);
  const isExpired = remoteStatus === 'EXPIRED' || remoteStatus === 'TIMEOUT';
  const isFailed = remoteStatus === 'FAILED' || remoteStatus === 'CANCELLED' || remoteStatus === 'REJECTED';

  const verifiedPaidAmount =
    dataNode.amountPaise !== undefined && dataNode.amountPaise !== null
      ? Number(dataNode.amountPaise) / 100
      : Number(dataNode.amount || 0);

  const verifiedUtr = String(dataNode.utr || dataNode.utr_number || dataNode.rrn || (isPaid ? paymentId : '')).trim();
  const orderId = String(dataNode.orderId || dataNode.order_id || paymentRecord?.order_id || '').trim() || undefined;
  const paidAt = dataNode.paidAt || dataNode.paid_at || dataNode.timestamp;

  if (isPaid) {
    const syncRes = await markPaidIfOrderExists(
      supabase,
      orderId,
      paymentId,
      verifiedPaidAmount,
      verifiedUtr || paymentId,
      'youpi',
      paidAt || new Date().toISOString(),
      dataNode
    );
    if (!syncRes.ok) return syncRes.result;
  }

  return {
    statusCode: 200,
    body: {
      success: true,
      data: {
        provider: 'youpi',
        payment_id: paymentId,
        order_id: orderId,
        amount: verifiedPaidAmount || undefined,
        status: isPaid ? 'PAID' : isExpired ? 'EXPIRED' : isFailed ? 'FAILED' : 'PENDING',
        settlement_state: settlementState || undefined,
        utr_number: verifiedUtr || undefined,
        paid_at: paidAt,
      },
    },
  };
}

async function checkUpiQrPayStatus(
  supabase: SupabaseClient,
  paymentId: string,
  shopId: string | undefined,
  paymentRecord: any
): Promise<GatewayResult> {
  let shopApiKey = getPlatformUpiQrPayApiKey();
  const targetShopId = shopId || paymentRecord?.shop_id;
  if (targetShopId) {
    const override = await fetchShopUpiQrPayKey(supabase, targetShopId);
    if (override) shopApiKey = override;
  }

  if (!shopApiKey) {
    return {
      statusCode: 200,
      body: {
        success: true,
        data: {
          provider: 'upiqrpay',
          payment_id: paymentId,
          status: paymentRecord?.payment_status || 'PENDING',
        },
      },
    };
  }

  const upiRes = await fetch(`${UPIQRPAY_BASE_URL}/order/status/${encodeURIComponent(paymentId)}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${shopApiKey}` },
    signal: AbortSignal.timeout(4000),
  });

  const upiData: any = await upiRes.json().catch(() => ({}));
  if (upiRes.ok && upiData.success && upiData.data) {
    const remoteStatus = String(upiData.data.status || '').toLowerCase();
    const isPaid = remoteStatus === 'success' || remoteStatus === 'paid' || remoteStatus === 'completed';
    const verifiedUtr =
      upiData.data.utr_number || upiData.data.utr || upiData.data.rrn || (isPaid ? paymentId : undefined);
    const orderId = upiData.data.order_id || paymentRecord?.order_id;
    const verifiedPaidAmount = Number(upiData.data.amount || 0);

    if (isPaid) {
      const syncRes = await markPaidIfOrderExists(
        supabase,
        orderId,
        paymentId,
        verifiedPaidAmount,
        verifiedUtr || paymentId,
        'upiqrpay',
        upiData.data.paid_at || new Date().toISOString(),
        upiData.data
      );
      if (!syncRes.ok) return syncRes.result;
    }

    return {
      statusCode: 200,
      body: {
        success: true,
        data: {
          provider: 'upiqrpay',
          payment_id: paymentId,
          order_id: orderId,
          amount: upiData.data.amount,
          status: isPaid ? 'PAID' : remoteStatus.toUpperCase(),
          utr_number: verifiedUtr,
          paid_at: upiData.data.paid_at,
        },
      },
    };
  }

  return {
    statusCode: 200,
    body: {
      success: true,
      data: {
        provider: 'upiqrpay',
        payment_id: paymentId,
        status: paymentRecord?.payment_status || 'PENDING',
      },
    },
  };
}

export async function processGatewayWebhook(
  supabase: SupabaseClient,
  rawBody: string,
  headers: IncomingMessage['headers']
): Promise<GatewayResult> {
  let payload: any;
  try {
    payload = JSON.parse(rawBody || '{}');
  } catch {
    return { statusCode: 400, body: { success: false, message: 'Invalid JSON webhook body' } };
  }

  const { signature, isYoupiHeader } = parseYoupiWebhookHeaders(headers);
  const looksLikeYoupiPayload =
    isYoupiHeader ||
    Boolean(payload?.orderId || payload?.amountPaise !== undefined || payload?.settlementState || payload?.event === 'RECONCILED' || payload?.event === 'OBSERVED_SUCCESS');

  const orderId = String(payload?.orderId || payload?.order_id || '').trim();
  const paymentId = String(payload?.paymentId || payload?.payment_id || orderId || '').trim();

  if (!orderId || !paymentId) {
    return {
      statusCode: 400,
      body: { success: false, message: 'Invalid webhook payload: missing order_id or payment_id' },
    };
  }

  const { data: order } = await supabase
    .from('orders')
    .select('id, total, payment_status, shop_id, shops(upiqrpay_webhook_secret)')
    .eq('id', orderId)
    .maybeSingle();

  const youpiSecret = getYoupiWebhookSecret();
  const upiqrSecret = (order as any)?.shops?.upiqrpay_webhook_secret || getPlatformWebhookSecret();
  const webhookSecret = looksLikeYoupiPayload ? youpiSecret || upiqrSecret : upiqrSecret || youpiSecret;

  if (!webhookSecret) {
    return { statusCode: 500, body: { success: false, message: 'Server webhook secret unconfigured' } };
  }

  if (!signature) {
    return {
      statusCode: 401,
      body: {
        success: false,
        message: looksLikeYoupiPayload ? 'Missing X-Gateway-Signature header' : 'Missing X-Upiqrpay-Signature header',
      },
    };
  }

  if (!verifyHmacSha256Signature(rawBody, signature, webhookSecret)) {
    return { statusCode: 401, body: { success: false, message: 'Invalid webhook signature' } };
  }

  const rawEvent = String(payload?.event || payload?.status || '').toUpperCase();
  const settlementState = String(payload?.settlementState || '').toUpperCase();
  const paidAmount =
    payload?.amountPaise !== undefined && payload?.amountPaise !== null && payload?.amountPaise !== ''
      ? Number(payload.amountPaise) / 100
      : Number(payload?.amount ?? 0);
  const hasAmount =
    (payload?.amountPaise !== undefined && payload?.amountPaise !== null && payload?.amountPaise !== '') ||
    (payload?.amount !== undefined && payload?.amount !== null && payload?.amount !== '');
  const verifiedUtr = String(payload?.utr || payload?.utr_number || paymentId).trim();
  const paidAt = payload?.paid_at || payload?.paidAt || payload?.timestamp || new Date().toISOString();

  if (!order) {
    // Signature is strictly verified; pre-commit modal orders are finalized via status polling + order commit
    return {
      statusCode: 202,
      body: {
        success: true,
        verified: true,
        status: 'AWAITING_ORDER_COMMIT',
        order_id: orderId,
        payment_id: paymentId,
      },
    };
  }

  const isPaid = looksLikeYoupiPayload
    ? isYoupiPaidState(rawEvent, settlementState)
    : rawEvent === 'SUCCESS' || rawEvent === 'PAYMENT.SUCCESS' || rawEvent === 'PAID';

  if (isPaid) {
    const expectedTotal = Number(order.total || 0);
    if (hasAmount && (!Number.isFinite(paidAmount) || paidAmount + 0.001 < expectedTotal)) {
      return {
        statusCode: 400,
        body: {
          success: false,
          message: `Underpayment rejected: received ₹${paidAmount}, expected ₹${expectedTotal}`,
        },
      };
    }

    const providerName: PaymentProviderName = looksLikeYoupiPayload ? 'youpi' : 'upiqrpay';
    await markPaidIfOrderExists(
      supabase,
      orderId,
      paymentId,
      paidAmount || expectedTotal,
      verifiedUtr,
      providerName,
      paidAt,
      payload
    );
  }

  return {
    statusCode: 200,
    body: {
      success: true,
      message: 'Webhook processed successfully',
      provider: looksLikeYoupiPayload ? 'youpi' : 'upiqrpay',
    },
  };
}

export async function verifyOrderUtrOnServer(
  supabase: SupabaseClient,
  body: Record<string, any>
): Promise<GatewayResult> {
  const orderId = String(body?.order_id || body?.orderId || '').trim();
  const paymentId = String(body?.payment_id || body?.paymentId || '').trim();
  const cleanedUtr = String(body?.utr_number || body?.utr || '').replace(/\s+/g, '').trim();

  if (
    !/^[1-9][0-9]{11}$/.test(cleanedUtr) ||
    /(\d)\1{5,}/.test(cleanedUtr) ||
    new Set(cleanedUtr.split('')).size < 4 ||
    /^(\d{2,6})\1+$/.test(cleanedUtr)
  ) {
    return {
      statusCode: 400,
      body: {
        success: false,
        code: 'INVALID_UTR_FORMAT',
        message: 'Invalid 12-digit UPI UTR / Reference number.',
      },
    };
  }

  try {
    const { data: existingRows } = await supabase
      .from('payments')
      .select('id, order_id, payment_status')
      .eq('transaction_id', cleanedUtr)
      .limit(5);

    if (Array.isArray(existingRows) && existingRows.length > 0) {
      const duplicate = existingRows.some(
        (r: any) => r.order_id !== orderId && r.payment_status !== 'FAILED'
      );
      if (duplicate) {
        return {
          statusCode: 400,
          body: {
            success: false,
            code: 'DUPLICATE_UTR',
            message: 'This 12-digit UTR number has already been used for another order.',
          },
        };
      }
    }
  } catch (e) {
    console.warn('[PaymentAPI] UTR uniqueness lookup warning:', e);
  }

  if (paymentId) {
    const statusRes = await checkProviderPaymentStatus(supabase, paymentId);
    const data = statusRes.body?.data;
    if (statusRes.statusCode === 200 && data?.status === 'PAID') {
      const gatewayUtr = String(data.utr_number || '').trim();
      if (!gatewayUtr || gatewayUtr === cleanedUtr) {
        return {
          statusCode: 200,
          body: {
            success: true,
            verifiedByGateway: true,
            status: 'PAID',
            utr_number: gatewayUtr || cleanedUtr,
          },
        };
      }
    }
  }

  return {
    statusCode: 200,
    body: {
      success: true,
      verifiedByGateway: false,
      status: 'PENDING',
      utr_number: cleanedUtr,
      message: 'UTR validated and queued for stall owner bank verification.',
    },
  };
}
