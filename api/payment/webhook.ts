import type { IncomingMessage, ServerResponse } from 'http';
import { getSupabaseServer, readRawBody, sendJson } from '../_lib/apiSecurity.js';
import { processGatewayWebhook } from '../_lib/paymentProvider.js';

export default async function handler(req: IncomingMessage & { body?: any }, res: ServerResponse) {
  // Webhooks are strictly server-to-server POST requests (no wildcard CORS)
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      Allow: 'POST',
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
    const supabase = getSupabaseServer();
    const result = await processGatewayWebhook(supabase, rawBody, req.headers);
    sendJson(res, result.statusCode, result.body);
  } catch (err: any) {
    sendJson(res, 500, { success: false, message: err?.message || 'Webhook processing error' });
  }
}
