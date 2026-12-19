import type { IncomingMessage, ServerResponse } from 'http';
import {
  getPlatformUpiQrPayApiKey,
  getSupabaseServer,
  handleCorsPreflight,
  readJsonBody,
  rejectIfDisallowedOrigin,
  sendJson,
  UPIQRPAY_BASE_URL,
} from '../_lib/apiSecurity.js';

export default async function handler(req: IncomingMessage & { body?: any }, res: ServerResponse) {
  if (handleCorsPreflight(req, res)) return;
  if (rejectIfDisallowedOrigin(req, res)) return;

  if (req.method !== 'POST') {
    sendJson(res, 405, { success: false, message: 'Method not allowed. Use POST.' }, req);
    return;
  }

  try {
    const body = await readJsonBody(req);
    const { order_id, customer_phone, customer_name, redirect_url } = body || {};

    if (!order_id) {
      sendJson(res, 400, { success: false, message: 'Missing order_id' }, req);
      return;
    }

    // SECURITY HARDENING: Never trust client-supplied amount!
    const supabase = getSupabaseServer();
    const { data: order, error: orderErr } = await supabase
      .from('orders')
      .select('id, shop_id, customer_name, customer_phone, total, payment_status, order_status')
      .eq('id', order_id)
      .maybeSingle();

    if (orderErr || !order) {
      sendJson(res, 404, { success: false, message: `Order ${order_id} not found.` }, req);
      return;
    }

    if (order.payment_status === 'PAID') {
      sendJson(res, 400, { success: false, message: `Order ${order_id} is already paid.` }, req);
      return;
    }

    if (order.order_status === 'CANCELLED') {
      sendJson(res, 400, { success: false, message: `Order ${order_id} has been cancelled.` }, req);
      return;
    }

    const orderAmount = Number(order.total || 0);
    if (!orderAmount || orderAmount <= 0) {
      sendJson(res, 400, { success: false, message: `Invalid verified order amount for ${order_id}.` }, req);
      return;
    }

    const orderShopId = order.shop_id;
    let shopApiKey = getPlatformUpiQrPayApiKey();

    if (orderShopId) {
      try {
        const timeoutPromise = new Promise<{ data: null }>((resolve) =>
          setTimeout(() => resolve({ data: null }), 1000)
        );
        const shopPromise = supabase
          .from('shops')
          .select('upiqrpay_api_key')
          .or(`id.eq.${orderShopId},slug.eq.${orderShopId}`)
          .maybeSingle();

        const { data: shopData } = await Promise.race([shopPromise, timeoutPromise]);
        if (shopData?.upiqrpay_api_key) {
          shopApiKey = shopData.upiqrpay_api_key.trim();
        }
      } catch {
        // use platform key if configured
      }
    }

    if (!shopApiKey) {
      sendJson(
        res,
        503,
        {
          success: false,
          code: 'GATEWAY_NOT_CONFIGURED',
          message: 'UPIQRPay gateway API key is not configured on the server.',
        },
        req
      );
      return;
    }

    const host = req.headers.host || 'foodfax.in';
    const protocol = req.headers['x-forwarded-proto'] || 'https';
    const reqOrigin = `${protocol}://${host}`;
    const phone =
      String(customer_phone || order.customer_phone || '9876543210')
        .replace(/\D/g, '')
        .slice(-10) || '9876543210';

    const upiPayload = {
      amount: Math.round(orderAmount),
      order_id: String(order_id),
      customer_name: customer_name || order.customer_name || 'FoodFax Customer',
      customer_phone: phone,
      redirect_url: redirect_url || `${reqOrigin}/#/order/${order_id}`,
      webhook_url: `${reqOrigin}/api/payment/webhook`,
    };

    const upiResponse = await fetch(`${UPIQRPAY_BASE_URL}/order/create`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${shopApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(upiPayload),
    });

    const upiData: any = await upiResponse.json().catch(() => ({}));

    if (!upiResponse.ok || !upiData.success) {
      sendJson(
        res,
        400,
        {
          success: false,
          code: upiData.code || 'UPI_GATEWAY_ERROR',
          message: upiData.message || 'UPIQRPay gateway could not create order.',
        },
        req
      );
      return;
    }

    const qrResult = upiData.data;

    sendJson(
      res,
      200,
      {
        success: true,
        data: {
          payment_id: qrResult.payment_id,
          amount: orderAmount,
          order_id: qrResult.order_id || order_id,
          qr_code: qrResult.qr_code,
          upi_link: qrResult.upi_link,
          pay_url: qrResult.pay_url,
          expires_at: qrResult.expires_at,
          status: qrResult.status || 'pending',
        },
      },
      req
    );
  } catch (err: any) {
    sendJson(
      res,
      500,
      {
        success: false,
        message: err?.message || 'Internal payment gateway error',
      },
      req
    );
  }
}
