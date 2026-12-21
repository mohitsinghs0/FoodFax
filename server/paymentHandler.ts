import type { IncomingMessage, ServerResponse } from 'http';
import 'dotenv/config';
import {
  getSupabaseServer,
  handleCorsPreflight,
  readRawBody,
  rejectIfDisallowedOrigin,
  sendJson,
} from '../api/_lib/apiSecurity.js';
import {
  checkProviderPaymentStatus,
  createProviderPaymentSession,
  processGatewayWebhook,
  resolveVerifiedPaymentContext,
  verifyOrderUtrOnServer,
} from '../api/_lib/paymentProvider.js';

/**
 * Main HTTP Handler for all /api/payment and /api/order routes in Vite dev/preview server.
 * Delegates business logic cleanly to api/_lib/paymentProvider.ts so local dev and Vercel
 * serverless endpoints never diverge.
 */
export async function handlePaymentRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = req.url || '';
  const method = req.method || 'GET';

  if (method === 'OPTIONS') {
    return handleCorsPreflight(req, res);
  }

  if (rejectIfDisallowedOrigin(req, res)) {
    return true;
  }

  // 1. Create Payment Session: POST /api/payment/create-order
  if (url.startsWith('/api/payment/create-order') && method === 'POST') {
    try {
      const rawBody = await readRawBody(req);
      const body = JSON.parse(rawBody || '{}');
      const host = req.headers.host || 'localhost:3000';
      const protocol = req.headers['x-forwarded-proto'] || 'http';
      const origin = `${protocol}://${host}`;

      const supabase = getSupabaseServer();
      const verified = await resolveVerifiedPaymentContext(supabase, body, origin);

      if (!verified.ok) {
        sendJson(res, verified.statusCode, verified.body, req);
        return true;
      }

      const result = await createProviderPaymentSession(supabase, verified.context);
      sendJson(res, result.statusCode, result.body, req);
      return true;
    } catch (err: any) {
      console.error('[PaymentAPI] Error creating payment session:', err);
      sendJson(res, 500, { success: false, message: err?.message || 'Internal payment error' }, req);
      return true;
    }
  }

  // 2. Gateway Webhook (YouPI-PG & UPIQRPay): POST /api/payment/webhook
  if (url.startsWith('/api/payment/webhook') && method === 'POST') {
    try {
      const rawBody = await readRawBody(req);
      const supabase = getSupabaseServer();
      const result = await processGatewayWebhook(supabase, rawBody, req.headers);
      sendJson(res, result.statusCode, result.body, req);
      return true;
    } catch (err: any) {
      console.error('[PaymentWebhook] Error:', err);
      sendJson(res, 500, { success: false, message: err?.message || 'Webhook processing error' }, req);
      return true;
    }
  }

  // 3. Status Verification: GET /api/payment/status/:payment_id (or ?payment_id=...)
  if (url.startsWith('/api/payment/status') && method === 'GET') {
    try {
      const parsedUrl = new URL(url, 'http://localhost');
      const pathParts = parsedUrl.pathname.split('/').filter(Boolean);
      const lastSegment = pathParts[pathParts.length - 1];
      const paymentId =
        parsedUrl.searchParams.get('payment_id') ||
        parsedUrl.searchParams.get('paymentId') ||
        (lastSegment !== 'status' ? lastSegment : '');
      const queryShopId = parsedUrl.searchParams.get('shop_id') || parsedUrl.searchParams.get('shopId') || undefined;

      const supabase = getSupabaseServer();
      const result = await checkProviderPaymentStatus(supabase, paymentId.trim(), queryShopId);
      sendJson(res, result.statusCode, result.body, req);
      return true;
    } catch (err: any) {
      console.error('[PaymentAPI] Error checking status:', err);
      sendJson(res, 500, { success: false, message: err?.message || 'Error checking payment status' }, req);
      return true;
    }
  }

  // 4. Strict UTR Verification & Anti-Replay Check: POST /api/payment/verify-utr
  if (url.startsWith('/api/payment/verify-utr') && method === 'POST') {
    try {
      const rawBody = await readRawBody(req);
      const body = JSON.parse(rawBody || '{}');
      const supabase = getSupabaseServer();
      const result = await verifyOrderUtrOnServer(supabase, body);
      sendJson(res, result.statusCode, result.body, req);
      return true;
    } catch (err: any) {
      sendJson(res, 500, { success: false, message: err?.message || 'Error verifying UTR' }, req);
      return true;
    }
  }

  // 5. Cancel Order & Request Refund: POST /api/order/cancel
  if (url.startsWith('/api/order/cancel') && method === 'POST') {
    const cancelModule = await import('../api/order/cancel.js');
    await cancelModule.default(req, res);
    return true;
  }

  // 6. Create Order Server-side: POST /api/order/create
  if (url.startsWith('/api/order/create') && method === 'POST') {
    const createModule = await import('../api/order/create.js');
    await createModule.default(req, res);
    return true;
  }

  return false;
}
