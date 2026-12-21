import type { IncomingMessage, ServerResponse } from 'http';
import {
  getSupabaseServer,
  handleCorsPreflight,
  rejectIfDisallowedOrigin,
  sendJson,
} from '../_lib/apiSecurity.js';
import { checkProviderPaymentStatus } from '../_lib/paymentProvider.js';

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

    const paymentId = String(
      req.query?.payment_id ||
        req.query?.paymentId ||
        parsedUrl.searchParams.get('payment_id') ||
        parsedUrl.searchParams.get('paymentId') ||
        (lastSegment && lastSegment !== 'status' ? lastSegment : '')
    ).trim();

    const queryShopId =
      req.query?.shop_id ||
      req.query?.shopId ||
      parsedUrl.searchParams.get('shop_id') ||
      parsedUrl.searchParams.get('shopId') ||
      undefined;

    const supabase = getSupabaseServer();
    const result = await checkProviderPaymentStatus(
      supabase,
      paymentId,
      queryShopId ? String(queryShopId) : undefined
    );

    sendJson(res, result.statusCode, result.body, req);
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
