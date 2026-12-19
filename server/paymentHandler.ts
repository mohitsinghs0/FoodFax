import type { IncomingMessage, ServerResponse } from 'http';
import 'dotenv/config';
import {
  getPlatformUpiQrPayApiKey,
  getPlatformWebhookSecret,
  getSupabaseServer,
  handleCorsPreflight,
  readRawBody,
  rejectIfDisallowedOrigin,
  sendJson,
  UPIQRPAY_BASE_URL,
  verifyHmacSha256Signature,
} from '../api/_lib/apiSecurity.js';

/**
 * Main HTTP Handler for all /api/payment and /api/order routes in Vite dev/preview server.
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

  // 1. Create UPI Payment QR: POST /api/payment/create-order
  if (url.startsWith('/api/payment/create-order') && method === 'POST') {
    try {
      const rawBody = await readRawBody(req);
      const { order_id, customer_phone, customer_name, redirect_url, shop_id } = JSON.parse(rawBody || '{}');

      if (!order_id) {
        sendJson(res, 400, { success: false, message: 'Missing order_id' }, req);
        return true;
      }

      const supabase = getSupabaseServer();
      let order: any = null;
      let orderAmount = 0;
      let orderShopId = shop_id || null;

      try {
        const { data: dbOrder, error: dbErr } = await supabase
          .from('orders')
          .select('id, shop_id, customer_id, customer_name, customer_phone, total, payment_status, order_status')
          .eq('id', order_id)
          .maybeSingle();

        if (dbErr || !dbOrder) {
          sendJson(res, 404, { success: false, message: `Order ${order_id} not found.` }, req);
          return true;
        }

        if (dbOrder.payment_status === 'PAID') {
          sendJson(res, 400, { success: false, message: `Order ${order_id} is already paid.` }, req);
          return true;
        }

        if (dbOrder.order_status === 'CANCELLED') {
          sendJson(res, 400, { success: false, message: `Order ${order_id} has been cancelled.` }, req);
          return true;
        }

        order = dbOrder;
        orderAmount = Number(dbOrder.total || 0);
        orderShopId = dbOrder.shop_id || orderShopId;
      } catch (e: any) {
        console.error('[PaymentAPI] Supabase order query error:', e);
        sendJson(res, 500, { success: false, message: 'Database error validating order' }, req);
        return true;
      }

      if (!orderAmount || orderAmount <= 0) {
        sendJson(res, 400, { success: false, message: `Invalid verified order amount for ${order_id}.` }, req);
        return true;
      }

      let shopApiKey = getPlatformUpiQrPayApiKey();
      if (orderShopId) {
        try {
          const { data: shopData } = await supabase
            .from('shops')
            .select('upiqrpay_api_key')
            .or(`id.eq.${orderShopId},slug.eq.${orderShopId}`)
            .maybeSingle();
          if (shopData?.upiqrpay_api_key) {
            shopApiKey = shopData.upiqrpay_api_key.trim();
          }
        } catch {
          // ignore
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
        return true;
      }

      const host = req.headers.host || 'localhost:3000';
      const protocol = req.headers['x-forwarded-proto'] || 'http';
      const origin = `${protocol}://${host}`;
      const phone = (customer_phone || order?.customer_phone || '9876543210').replace(/\D/g, '').slice(-10);

      const upiPayload = {
        amount: Math.round(orderAmount),
        order_id: String(order_id),
        customer_name: customer_name || order?.customer_name || 'FoodFax Customer',
        customer_phone: phone,
        redirect_url: redirect_url || `${origin}/order/${order_id}`,
        webhook_url: `${origin}/api/payment/webhook`,
      };

      const upiResponse = await fetch(`${UPIQRPAY_BASE_URL}/order/create`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${shopApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(upiPayload),
        signal: AbortSignal.timeout(3500),
      });

      const upiData: any = await upiResponse.json().catch(() => ({}));

      if (!upiResponse.ok || !upiData.success) {
        if (
          upiData.code === 'NO_MERCHANT_CONNECTED' ||
          (upiData.message && upiData.message.toLowerCase().includes('merchant'))
        ) {
          sendJson(
            res,
            400,
            {
              success: false,
              code: 'NO_MERCHANT_CONNECTED',
              message:
                upiData.message ||
                'No payment merchant connected. Please connect a BharatPe/Paytm Business merchant first from UPIQRPay Dashboard → Add Merchant.',
              order_id,
            },
            req
          );
          return true;
        }

        sendJson(
          res,
          400,
          {
            success: false,
            code: upiData.code || 'UPI_GATEWAY_ERROR',
            message: upiData.message || 'Payment gateway failed to initialize order.',
          },
          req
        );
        return true;
      }

      const qrResult = upiData.data;

      try {
        if (order) {
          const paymentRow = {
            id: `pay-${order_id}`,
            order_id,
            shop_id: orderShopId,
            customer_id: order?.customer_id || null,
            amount: orderAmount,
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
          };

          await supabase.from('payments').upsert(paymentRow);
        }
      } catch (dbErr) {
        console.warn('[PaymentAPI] Non-critical warning updating payments table:', dbErr);
      }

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
      return true;
    } catch (err: any) {
      console.error('[PaymentAPI] Error creating UPI order:', err);
      sendJson(res, 500, { success: false, message: err?.message || 'Internal payment error' }, req);
      return true;
    }
  }

  // 2. Official Webhook: POST /api/payment/webhook
  if (url.startsWith('/api/payment/webhook') && method === 'POST') {
    try {
      const rawBody = await readRawBody(req);
      const signature = String(
        req.headers['x-upiqrpay-signature'] || req.headers['http_x_upiqrpay_signature'] || ''
      );
      const payload: any = JSON.parse(rawBody || '{}');
      const { payment_id, order_id, amount, status, utr_number, paid_at } = payload;

      if (!order_id || !payment_id) {
        sendJson(res, 400, { success: false, message: 'Invalid webhook payload' }, req);
        return true;
      }

      const supabase = getSupabaseServer();
      const { data: order, error: orderErr } = await supabase
        .from('orders')
        .select('id, total, payment_status, shop_id, shops(upiqrpay_webhook_secret)')
        .eq('id', order_id)
        .maybeSingle();

      if (orderErr || !order) {
        sendJson(res, 404, { success: false, message: `Order ${order_id} not found` }, req);
        return true;
      }

      const webhookSecret = (order as any)?.shops?.upiqrpay_webhook_secret || getPlatformWebhookSecret();
      if (!webhookSecret) {
        sendJson(res, 500, { success: false, message: 'Server webhook secret unconfigured' }, req);
        return true;
      }

      if (!signature) {
        sendJson(res, 401, { success: false, message: 'Missing webhook signature' }, req);
        return true;
      }

      if (!verifyHmacSha256Signature(rawBody, signature, webhookSecret)) {
        sendJson(res, 401, { success: false, message: 'Invalid webhook signature' }, req);
        return true;
      }

      const expectedAmount = Number(order.total || 0);
      const hasAmount = amount !== undefined && amount !== null && amount !== '';
      const paidAmount = Number(amount ?? 0);

      if (hasAmount && (!Number.isFinite(paidAmount) || paidAmount < expectedAmount)) {
        sendJson(
          res,
          400,
          {
            success: false,
            message: `Underpayment rejected: received ₹${paidAmount}, expected ₹${expectedAmount}`,
          },
          req
        );
        return true;
      }

      if (status === 'success' || payload.event === 'payment.success') {
        const now = paid_at || new Date().toISOString();
        const verifiedUtr = String(utr_number || payment_id);
        const updatedAtIso = new Date().toISOString();

        await supabase.from('payments').upsert({
          id: `pay-${order_id}`,
          order_id,
          shop_id: order.shop_id,
          payment_mode: 'PAY_ONLINE',
          payment_status: 'PAID',
          amount: expectedAmount,
          transaction_id: verifiedUtr,
          utr_number: verifiedUtr,
          provider_payment_id: payment_id,
          paid_at: now,
          raw_payload: payload,
          updated_at: updatedAtIso,
        });

        await supabase
          .from('orders')
          .update({
            payment_status: 'PAID',
            utr_number: verifiedUtr,
            updated_at: updatedAtIso,
          })
          .eq('id', order_id);
      }

      sendJson(res, 200, { success: true, message: 'Webhook processed successfully' }, req);
      return true;
    } catch (err: any) {
      console.error('[UPIQRPay Webhook] Error:', err);
      sendJson(res, 500, { success: false, message: err?.message }, req);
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
      const queryShopId = parsedUrl.searchParams.get('shop_id') || parsedUrl.searchParams.get('shopId');

      if (!paymentId) {
        sendJson(res, 400, { success: false, message: 'Missing payment_id' }, req);
        return true;
      }

      const supabase = getSupabaseServer();
      let paymentRecord: any = null;
      try {
        const { data } = await supabase
          .from('payments')
          .select('id, order_id, shop_id, payment_status, utr_number, transaction_id, paid_at')
          .eq('provider_payment_id', paymentId)
          .maybeSingle();
        paymentRecord = data;
      } catch {
        // ignore
      }

      if (paymentRecord && paymentRecord.payment_status === 'PAID') {
        sendJson(
          res,
          200,
          {
            success: true,
            data: {
              payment_id: paymentId,
              order_id: paymentRecord.order_id,
              status: 'PAID',
              utr_number: paymentRecord.utr_number || paymentRecord.transaction_id || paymentId,
              paid_at: paymentRecord.paid_at,
            },
          },
          req
        );
        return true;
      }

      let shopApiKey = getPlatformUpiQrPayApiKey();
      const targetShopId = queryShopId || paymentRecord?.shop_id;
      if (targetShopId) {
        try {
          const { data: shopData } = await supabase
            .from('shops')
            .select('upiqrpay_api_key')
            .eq('id', targetShopId)
            .maybeSingle();
          if (shopData?.upiqrpay_api_key) {
            shopApiKey = shopData.upiqrpay_api_key.trim();
          }
        } catch {
          // ignore
        }
      }

      if (!shopApiKey) {
        sendJson(
          res,
          200,
          {
            success: true,
            data: {
              payment_id: paymentId,
              status: paymentRecord?.payment_status || 'PENDING',
            },
          },
          req
        );
        return true;
      }

      const upiRes = await fetch(`${UPIQRPAY_BASE_URL}/order/status/${encodeURIComponent(paymentId)}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${shopApiKey}`,
        },
      });

      const upiData: any = await upiRes.json().catch(() => ({}));

      if (upiRes.ok && upiData.success && upiData.data) {
        const remoteStatus = String(upiData.data.status || '').toLowerCase();
        const isPaid = remoteStatus === 'success' || remoteStatus === 'paid' || remoteStatus === 'completed';
        const verifiedUtr =
          upiData.data.utr_number ||
          upiData.data.utr ||
          upiData.data.rrn ||
          (isPaid ? paymentId : undefined);

        if (isPaid) {
          const orderId = upiData.data.order_id || paymentRecord?.order_id;
          if (orderId) {
            const { data: orderToVerify } = await supabase
              .from('orders')
              .select('id, total, payment_status')
              .eq('id', orderId)
              .maybeSingle();

            const verifiedPaidAmount = Number(upiData.data.amount || 0);
            const expectedTotal = Number(orderToVerify?.total || 0);

            if (orderToVerify && verifiedPaidAmount > 0 && verifiedPaidAmount < expectedTotal) {
              sendJson(
                res,
                400,
                {
                  success: false,
                  code: 'UNDERPAYMENT',
                  message: `Underpayment rejected: received ₹${verifiedPaidAmount}, expected ₹${expectedTotal}`,
                  data: {
                    payment_id: paymentId,
                    order_id: orderId,
                    status: 'FAILED',
                  },
                },
                req
              );
              return true;
            }

            try {
              const nowIso = new Date().toISOString();
              await supabase
                .from('payments')
                .update({
                  payment_status: 'PAID',
                  utr_number: verifiedUtr,
                  transaction_id: verifiedUtr,
                  paid_at: upiData.data.paid_at || nowIso,
                  updated_at: nowIso,
                })
                .eq('provider_payment_id', paymentId);

              await supabase
                .from('orders')
                .update({
                  payment_status: 'PAID',
                  utr_number: verifiedUtr,
                  updated_at: nowIso,
                })
                .eq('id', orderId);
            } catch (err) {
              console.warn('[PaymentAPI] Error updating order status to PAID:', err);
            }
          }
        }

        sendJson(
          res,
          200,
          {
            success: true,
            data: {
              payment_id: paymentId,
              order_id: upiData.data.order_id,
              amount: upiData.data.amount,
              status: isPaid ? 'PAID' : remoteStatus.toUpperCase(),
              utr_number: verifiedUtr,
              paid_at: upiData.data.paid_at,
            },
          },
          req
        );
        return true;
      }

      sendJson(
        res,
        200,
        {
          success: true,
          data: {
            payment_id: paymentId,
            status: paymentRecord?.payment_status || 'PENDING',
          },
        },
        req
      );
      return true;
    } catch (err: any) {
      console.error('[PaymentAPI] Error checking status:', err);
      sendJson(res, 500, { success: false, message: err?.message }, req);
      return true;
    }
  }

  // 4. Strict UTR Verification & Anti-Replay Check: POST /api/payment/verify-utr
  if (url.startsWith('/api/payment/verify-utr') && method === 'POST') {
    try {
      const rawBody = await readRawBody(req);
      const { order_id, payment_id, utr_number } = JSON.parse(rawBody || '{}');
      const cleanedUtr = String(utr_number || '').replace(/\s+/g, '').trim();

      if (
        !/^[1-9][0-9]{11}$/.test(cleanedUtr) ||
        /(\d)\1{5,}/.test(cleanedUtr) ||
        new Set(cleanedUtr.split('')).size < 4 ||
        /^(\d{2,6})\1+$/.test(cleanedUtr)
      ) {
        sendJson(
          res,
          400,
          {
            success: false,
            code: 'INVALID_UTR_FORMAT',
            message: 'Invalid 12-digit UPI UTR / Reference number.',
          },
          req
        );
        return true;
      }

      const supabase = getSupabaseServer();
      try {
        const { data: existingRows } = await supabase
          .from('payments')
          .select('id, order_id, payment_status')
          .eq('transaction_id', cleanedUtr)
          .limit(5);

        if (Array.isArray(existingRows) && existingRows.length > 0) {
          const duplicate = existingRows.some(
            (r: any) => r.order_id !== order_id && r.payment_status !== 'FAILED'
          );
          if (duplicate) {
            sendJson(
              res,
              400,
              {
                success: false,
                code: 'DUPLICATE_UTR',
                message: 'This 12-digit UTR number has already been used for another order.',
              },
              req
            );
            return true;
          }
        }
      } catch (e) {
        console.warn('[PaymentAPI] UTR uniqueness lookup warning:', e);
      }

      const platformKey = getPlatformUpiQrPayApiKey();
      if (payment_id && platformKey) {
        try {
          const upiRes = await fetch(`${UPIQRPAY_BASE_URL}/order/status/${encodeURIComponent(payment_id)}`, {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${platformKey}`,
            },
          });
          const upiData: any = await upiRes.json().catch(() => ({}));
          if (upiRes.ok && upiData?.success && upiData?.data?.status === 'success') {
            const gatewayUtr = String(upiData.data.utr_number || '').trim();
            if (!gatewayUtr || gatewayUtr === cleanedUtr) {
              sendJson(
                res,
                200,
                {
                  success: true,
                  verifiedByGateway: true,
                  status: 'PAID',
                  utr_number: gatewayUtr || cleanedUtr,
                },
                req
              );
              return true;
            }
          }
        } catch {
          // ignore
        }
      }

      sendJson(
        res,
        200,
        {
          success: true,
          verifiedByGateway: false,
          status: 'PENDING',
          utr_number: cleanedUtr,
          message: 'UTR validated and queued for stall owner bank verification.',
        },
        req
      );
      return true;
    } catch (err: any) {
      sendJson(res, 500, { success: false, message: err?.message }, req);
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
