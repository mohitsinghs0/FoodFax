import type { IncomingMessage, ServerResponse } from 'http';
import {
  getSupabaseServer,
  handleCorsPreflight,
  readJsonBody,
  rejectIfDisallowedOrigin,
  sendJson,
} from '../_lib/apiSecurity.js';
import {
  createProviderPaymentSession,
  resolveVerifiedPaymentContext,
} from '../_lib/paymentProvider.js';

export default async function handler(req: IncomingMessage & { body?: any }, res: ServerResponse) {
  if (handleCorsPreflight(req, res)) return;
  if (rejectIfDisallowedOrigin(req, res)) return;

  if (req.method !== 'POST') {
    sendJson(res, 405, { success: false, message: 'Method not allowed. Use POST.' }, req);
    return;
  }

  try {
    const body = await readJsonBody(req);
    const host = req.headers.host || 'foodfax.in';
    const protocol = req.headers['x-forwarded-proto'] || 'https';
    const reqOrigin = `${protocol}://${host}`;

    const supabase = getSupabaseServer();
    const verified = await resolveVerifiedPaymentContext(supabase, body || {}, reqOrigin);

    if (!verified.ok) {
      sendJson(res, verified.statusCode, verified.body, req);
      return;
    }

    const result = await createProviderPaymentSession(supabase, verified.context);
    sendJson(res, result.statusCode, result.body, req);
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
