import type { IncomingMessage, ServerResponse } from 'http';
import {
  getSupabaseServer,
  handleCorsPreflight,
  readJsonBody,
  rejectIfDisallowedOrigin,
  sendJson,
} from '../_lib/apiSecurity.js';

function sanitizeText(input: any): string {
  if (!input || typeof input !== 'string') return '';
  return input
    .replace(/<[^>]*>?/gm, '')
    .replace(/javascript:/gi, '')
    .replace(/on\w+=/gi, '')
    .trim()
    .slice(0, 200);
}

export default async function handler(
  req: IncomingMessage & { body?: any; query?: Record<string, string> },
  res: ServerResponse
) {
  if (handleCorsPreflight(req, res, 'POST, OPTIONS', 'Content-Type, Authorization')) return;
  if (rejectIfDisallowedOrigin(req, res)) return;

  if (req.method !== 'POST') {
    return sendJson(res, 405, { success: false, error: 'Method not allowed. Use POST.' }, req);
  }

  try {
    const body = await readJsonBody(req);
    const { orderId, reason, cancelledBy = 'customer', customerId, customerPhone, shopId } = body || {};

    if (!orderId || typeof orderId !== 'string') {
      return sendJson(res, 400, { success: false, error: 'orderId string is required.' }, req);
    }

    const cleanOrderId = orderId.trim();
    const cleanReason = sanitizeText(reason) || 'Cancelled by customer';
    const cleanCancelledBy = cancelledBy === 'owner' || cancelledBy === 'admin' ? cancelledBy : 'customer';

    const supabase = getSupabaseServer();

    const { data: order, error: fetchErr } = await supabase
      .from('orders')
      .select('id, shop_id, customer_id, customer_phone, order_status, payment_method, payment_status, total, refund_status')
      .eq('id', cleanOrderId)
      .maybeSingle();

    if (fetchErr || !order) {
      return sendJson(res, 404, { success: false, error: `Order ${cleanOrderId} not found.` }, req);
    }

    // Strict IDOR Access Control: Verify caller authorization (no unauthenticated bypass)
    if (cleanCancelledBy === 'customer') {
      const orderPhone =
        typeof order.customer_phone === 'string' ? order.customer_phone.replace(/\D/g, '').slice(-10) : '';
      const orderCustId = typeof order.customer_id === 'string' ? order.customer_id.trim() : '';
      const hasCustomerBinding = Boolean(orderPhone || orderCustId);

      if (hasCustomerBinding) {
        const callerPhone = typeof customerPhone === 'string' ? customerPhone.replace(/\D/g, '').slice(-10) : '';
        const callerCustId = typeof customerId === 'string' ? customerId.trim() : '';

        const phoneMatch = Boolean(callerPhone && orderPhone && callerPhone === orderPhone);
        const idMatch = Boolean(callerCustId && orderCustId && callerCustId === orderCustId);

        let tokenAuthorized = false;
        const authHeader = req.headers.authorization;
        if (authHeader && authHeader.startsWith('Bearer ')) {
          try {
            const token = authHeader.split(' ')[1];
            const { data: { user } } = await supabase.auth.getUser(token);
            if (user) {
              const uPhone = user.phone ? user.phone.replace(/\D/g, '').slice(-10) : '';
              if (user.id === orderCustId || (uPhone && uPhone === orderPhone)) {
                tokenAuthorized = true;
              }
            }
          } catch {
            // ignore token parse failure
          }
        }

        if (!phoneMatch && !idMatch && !tokenAuthorized) {
          return sendJson(
            res,
            403,
            {
              success: false,
              error: 'Forbidden: You are not authorized to cancel an order belonging to another customer.',
            },
            req
          );
        }
      }
    } else if (cleanCancelledBy === 'owner') {
      const callerShopId = typeof shopId === 'string' ? shopId.trim() : '';
      if (!callerShopId || (order.shop_id && callerShopId !== order.shop_id)) {
        return sendJson(
          res,
          403,
          {
            success: false,
            error: 'Forbidden: Merchant cannot cancel an order belonging to another food stall.',
          },
          req
        );
      }
    }

    const currentStatus = String(order.order_status || '').toUpperCase();
    const isPaid =
      order.payment_method === 'PAY_ONLINE' ||
      String(order.payment_status || '').toUpperCase() === 'PAID';
    const totalAmount = Math.max(0, Number(order.total || 0));

    // Idempotency Check
    if (currentStatus === 'CANCELLED') {
      const { data: existingRefund } = await supabase
        .from('refunds')
        .select('id, status, amount')
        .eq('order_id', cleanOrderId)
        .maybeSingle();

      return sendJson(
        res,
        200,
        {
          success: true,
          orderId: cleanOrderId,
          orderStatus: 'CANCELLED',
          isPaid,
          refundStatus: existingRefund?.status || order.refund_status || (isPaid ? 'REQUESTED' : 'NONE'),
          refundAmount: existingRefund?.amount || totalAmount,
          refundId: existingRefund?.id || null,
          message: 'Order is already cancelled.',
          alreadyCancelled: true,
        },
        req
      );
    }

    if (currentStatus === 'COMPLETED') {
      return sendJson(
        res,
        400,
        {
          success: false,
          error: 'Order has already been completed and collected. Cancellations and refunds are strictly locked.',
        },
        req
      );
    }

    if (cleanCancelledBy === 'customer' && currentStatus !== 'PENDING') {
      return sendJson(
        res,
        400,
        {
          success: false,
          error: `Order has already been accepted by the kitchen (Status: ${currentStatus}). Cancellations are strictly locked once cooking begins.`,
        },
        req
      );
    }

    const now = new Date().toISOString();
    const refundAmount = isPaid ? totalAmount : 0;
    const refundStatus = isPaid && refundAmount > 0 ? 'REQUESTED' : 'NONE';

    const { error: updateErr } = await supabase
      .from('orders')
      .update({
        order_status: 'CANCELLED',
        cancellation_reason: cleanReason,
        cancelled_at: now,
        cancelled_by: cleanCancelledBy,
        updated_at: now,
        refund_status: refundStatus,
        refund_amount: refundAmount,
        refund_reason: isPaid ? cleanReason : null,
        refund_requested_at: isPaid ? now : null,
      })
      .eq('id', cleanOrderId);

    if (updateErr) {
      console.error('[API cancel-order] Update error:', updateErr);
      return sendJson(res, 500, { success: false, error: 'Failed to update order status in database.' }, req);
    }

    let refundRecordId: string | null = null;
    if (isPaid && refundAmount > 0) {
      const { data: existingRef } = await supabase
        .from('refunds')
        .select('id')
        .eq('order_id', cleanOrderId)
        .maybeSingle();

      if (existingRef?.id) {
        refundRecordId = existingRef.id;
      } else {
        const { data: refundInsert, error: refundErr } = await supabase
          .from('refunds')
          .insert({
            order_id: cleanOrderId,
            customer_id: order.customer_id || null,
            customer_phone: order.customer_phone || null,
            shop_id: order.shop_id,
            amount: refundAmount,
            refund_type: 'FULL',
            status: 'REQUESTED',
            reason: cleanReason,
            created_at: now,
            updated_at: now,
          })
          .select('id')
          .maybeSingle();

        if (!refundErr && refundInsert) {
          refundRecordId = refundInsert.id;
        }
      }

      await supabase
        .from('payments')
        .update({
          payment_status: 'REFUND_PENDING',
          updated_at: now,
        })
        .eq('order_id', cleanOrderId);
    }

    try {
      await supabase.from('order_status_history').insert({
        id: `${cleanOrderId}-status-${Date.now()}`,
        order_id: cleanOrderId,
        old_status: order.order_status,
        new_status: 'CANCELLED',
        changed_by: cleanCancelledBy,
        note: `Order cancelled by ${cleanCancelledBy}: ${cleanReason}${isPaid ? ` (100% refund ₹${refundAmount} requested to original payment source)` : ''}`,
        created_at: now,
      });
    } catch {
      // audit log non-fatal
    }

    return sendJson(
      res,
      200,
      {
        success: true,
        orderId: cleanOrderId,
        orderStatus: 'CANCELLED',
        isPaid,
        refundStatus,
        refundAmount,
        refundId: refundRecordId,
        message: isPaid
          ? `Order cancelled. 100% full refund of ₹${refundAmount} requested to your original payment method.`
          : 'Order cancelled successfully.',
      },
      req
    );
  } catch (err: any) {
    console.error('[API cancel-order] Fatal error:', err);
    return sendJson(res, 500, { success: false, error: err?.message || 'Internal server error.' }, req);
  }
}
