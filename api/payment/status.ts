import type { IncomingMessage, ServerResponse } from 'http';
import {
  getPlatformUpiQrPayApiKey,
  getSupabaseServer,
  handleCorsPreflight,
  rejectIfDisallowedOrigin,
  sendJson,
  UPIQRPAY_BASE_URL,
} from '../_lib/apiSecurity.js';

export default async function handler(
  req: IncomingMessage & { query?: Record<string, any> },
  res: ServerResponse
) {
  if (handleCorsPreflight(req, res)) return;
  if (rejectIfDisallowedOrigin(req, res)) return;

  try {
    const parsedUrl = new URL(req.url || '/api/payment/status', 'http://localhost');
    const pathParts = parsedUrl.pathname.split('/').filter(Boolean);
    const lastSegment = pathParts[pathParts.length - 1];

    const paymentId =
      req.query?.payment_id ||
      req.query?.paymentId ||
      parsedUrl.searchParams.get('payment_id') ||
      parsedUrl.searchParams.get('paymentId') ||
      (lastSegment && lastSegment !== 'status' ? lastSegment : '');

    const queryShopId =
      req.query?.shop_id ||
      req.query?.shopId ||
      parsedUrl.searchParams.get('shop_id') ||
      parsedUrl.searchParams.get('shopId');

    if (!paymentId) {
      sendJson(res, 400, { success: false, message: 'Missing payment_id' }, req);
      return;
    }

    const supabase = getSupabaseServer();

    // 1. Direct check in orders table (fastest & most reliable)
    let orderRecord: any = null;
    try {
      const { data } = await supabase
        .from('orders')
        .select('id, payment_status, utr_number, updated_at')
        .eq('id', paymentId)
        .maybeSingle();
      orderRecord = data;
    } catch {
      // ignore
    }

    if (orderRecord && orderRecord.payment_status === 'PAID') {
      sendJson(
        res,
        200,
        {
          success: true,
          data: {
            payment_id: paymentId,
            order_id: orderRecord.id,
            status: 'PAID',
            utr_number: orderRecord.utr_number || orderRecord.id,
            paid_at: orderRecord.updated_at,
          },
        },
        req
      );
      return;
    }

    // 2. Direct check in payments table
    let paymentRecord: any = null;
    try {
      const { data } = await supabase
        .from('payments')
        .select('id, order_id, shop_id, payment_status, transaction_id, paid_at')
        .or(`id.eq.pay-${paymentId},order_id.eq.${paymentId},transaction_id.eq.${paymentId}`)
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
            utr_number: paymentRecord.transaction_id || paymentId,
            paid_at: paymentRecord.paid_at,
          },
        },
        req
      );
      return;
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
      return;
    }

    const upiRes = await fetch(`${UPIQRPAY_BASE_URL}/order/status/${encodeURIComponent(String(paymentId))}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${shopApiKey}`,
      },
    });

    const upiData: any = await upiRes.json().catch(() => ({}));

    if (upiRes.ok && upiData.success && upiData.data) {
      const remoteStatus = String(upiData.data.status || '').toLowerCase();
      const isPaid =
        remoteStatus === 'success' || remoteStatus === 'paid' || remoteStatus === 'completed';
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
            console.error(
              `[Payment Security] Underpayment rejected during status check for ${orderId}: received ₹${verifiedPaidAmount}, expected ₹${expectedTotal}`
            );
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
            return;
          }

          try {
            const nowIso = new Date().toISOString();
            await supabase
              .from('payments')
              .update({
                payment_status: 'PAID',
                transaction_id: verifiedUtr,
                paid_at: upiData.data.paid_at || nowIso,
                updated_at: nowIso,
              })
              .eq('order_id', orderId);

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
      return;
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
  } catch (err: any) {
    sendJson(
      res,
      500,
      {
        success: false,
        message: err?.message || 'Error checking payment status',
      },
      req
    );
  }
}
