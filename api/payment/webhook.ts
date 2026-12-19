import type { IncomingMessage, ServerResponse } from 'http';
import {
  getPlatformWebhookSecret,
  getSupabaseServer,
  readRawBody,
  sendJson,
  verifyHmacSha256Signature,
} from '../_lib/apiSecurity.js';

export default async function handler(req: IncomingMessage & { body?: any }, res: ServerResponse) {
  // Webhooks are strictly server-to-server POST requests (no wildcard CORS)
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Allow': 'POST',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
    });
    res.end();
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { success: false, message: 'Method not allowed' });
    return;
  }

  try {
    const rawBody = await readRawBody(req);
    const signature = String(
      req.headers['x-upiqrpay-signature'] || req.headers['http_x_upiqrpay_signature'] || ''
    );
    const payload: any = JSON.parse(rawBody || '{}');
    const { payment_id, order_id, status, utr_number, paid_at, amount } = payload;

    if (!order_id || !payment_id) {
      sendJson(res, 400, { success: false, message: 'Invalid webhook payload: missing order_id or payment_id' });
      return;
    }

    const supabase = getSupabaseServer();
    const { data: order, error: orderErr } = await supabase
      .from('orders')
      .select('id, total, payment_status, shop_id, shops(upiqrpay_webhook_secret)')
      .eq('id', order_id)
      .maybeSingle();

    if (orderErr || !order) {
      sendJson(res, 404, { success: false, message: `Order ${order_id} not found` });
      return;
    }

    const webhookSecret = (order as any)?.shops?.upiqrpay_webhook_secret || getPlatformWebhookSecret();
    if (!webhookSecret) {
      console.error('[Webhook] Neither shop webhook secret nor platform webhook secret is configured. Refusing unsigned webhook.');
      sendJson(res, 500, { success: false, message: 'Server webhook secret unconfigured' });
      return;
    }

    if (!signature) {
      sendJson(res, 401, { success: false, message: 'Missing X-Upiqrpay-Signature header' });
      return;
    }

    if (!verifyHmacSha256Signature(rawBody, signature, webhookSecret)) {
      sendJson(res, 401, { success: false, message: 'Invalid webhook signature' });
      return;
    }

    if (status === 'success' || payload.event === 'payment.success') {
      const expectedAmount = Number(order.total || 0);
      const hasAmount = amount !== undefined && amount !== null && amount !== '';
      const paidAmount = Number(amount ?? 0);

      if (hasAmount && (!Number.isFinite(paidAmount) || paidAmount < expectedAmount)) {
        sendJson(res, 400, {
          success: false,
          message: `Underpayment rejected: received ₹${paidAmount}, expected ₹${expectedAmount}`,
        });
        return;
      }

      const now = paid_at || new Date().toISOString();
      const verifiedUtr = String(utr_number || payment_id);
      const updatedAtIso = new Date().toISOString();

      await supabase
        .from('orders')
        .update({
          payment_status: 'PAID',
          utr_number: verifiedUtr,
          updated_at: updatedAtIso,
        })
        .eq('id', order_id);

      try {
        await supabase.from('payments').upsert({
          id: `pay-${order_id}`,
          order_id,
          shop_id: order.shop_id,
          payment_mode: 'PAY_ONLINE',
          payment_status: 'PAID',
          amount: expectedAmount,
          transaction_id: verifiedUtr,
          provider: 'upiqrpay',
          paid_at: now,
          updated_at: updatedAtIso,
        });
      } catch (payErr) {
        console.warn('[Webhook] Warning updating payments table:', payErr);
      }
    }

    sendJson(res, 200, { success: true, message: 'Webhook processed successfully' });
  } catch (err: any) {
    sendJson(res, 500, { success: false, message: err?.message || 'Webhook processing error' });
  }
}
