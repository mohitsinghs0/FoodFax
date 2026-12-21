import type { IncomingMessage, ServerResponse } from 'http';
import crypto from 'crypto';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

export const UPIQRPAY_BASE_URL = 'https://upiqrpay.in/api/v1';

const ALLOWED_ORIGINS = new Set<string>([
  'https://foodfax.in',
  'https://www.foodfax.in',
  'https://owner.foodfax.in',
  'https://roxs.store',
  'https://www.roxs.store',
  'http://localhost:3000',
  'http://localhost:5173',
  'http://localhost:5174',
]);

const VERCEL_PREVIEW_ORIGIN_RE = /^https:\/\/(foodfax|roxs)[a-z0-9-]*\.vercel\.app$/;

export function isAllowedOrigin(origin: string): boolean {
  if (!origin) return false;
  return ALLOWED_ORIGINS.has(origin) || VERCEL_PREVIEW_ORIGIN_RE.test(origin);
}

export function getCorsOrigin(req: IncomingMessage): string | null {
  const origin = String(req.headers.origin || '').trim();
  if (!origin) return null;
  if (isAllowedOrigin(origin)) return origin;
  return null;
}

export function rejectIfDisallowedOrigin(req: IncomingMessage, res: ServerResponse): boolean {
  const origin = String(req.headers.origin || '').trim();
  if (origin && !isAllowedOrigin(origin)) {
    res.writeHead(403, {
      'Content-Type': 'application/json',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
    });
    res.end(JSON.stringify({ success: false, message: 'Origin not allowed by CORS policy.' }));
    return true;
  }
  return false;
}

export function getSupabaseServer(): SupabaseClient {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'http://127.0.0.1:8000').trim();
  // Server-only key lookup — never read VITE_SUPABASE_SERVICE_ROLE_KEY and never hardcode JWTs
  const key = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();

  if (!key) {
    throw new Error('Server Supabase credentials are not configured.');
  }

  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export type PaymentProviderName = 'youpi' | 'upiqrpay';

export function getPlatformUpiQrPayApiKey(): string {
  return (process.env.UPIQRPAY_API_KEY || '').trim();
}

export function getPlatformWebhookSecret(): string {
  return (process.env.UPIQRPAY_WEBHOOK_SECRET || '').trim();
}

export function getYoupiBaseUrl(): string {
  return (process.env.YOUPI_PG_BASE_URL || '').trim().replace(/\/+$/, '');
}

export function getYoupiMerchantId(): string {
  return (process.env.YOUPI_PG_MERCHANT_ID || '').trim();
}

export function getYoupiMerchantKey(): string {
  return (process.env.YOUPI_PG_MERCHANT_KEY || process.env.YOUPI_PG_API_KEY || '').trim();
}

export function getYoupiWebhookSecret(): string {
  return (process.env.YOUPI_PG_WEBHOOK_SECRET || process.env.YOUPI_WEBHOOK_SECRET || '').trim();
}

export function shouldAcceptYoupiObservedSuccess(): boolean {
  return (process.env.YOUPI_PG_REQUIRE_RECONCILED || '').trim().toLowerCase() !== 'true';
}

export function resolveActivePaymentProvider(): PaymentProviderName {
  const configured = (process.env.PAYMENT_PROVIDER || 'auto').trim().toLowerCase();
  if (configured === 'youpi') return 'youpi';
  if (configured === 'upiqrpay') return 'upiqrpay';
  if (getYoupiBaseUrl()) return 'youpi';
  return 'upiqrpay';
}

export function verifyHmacSha256Signature(rawBody: string, signature: string, secret: string): boolean {
  if (!rawBody || !signature || !secret) return false;
  const cleanSig = signature.trim().replace(/^sha256=/i, '').toLowerCase();
  if (!/^[a-f0-9]+$/.test(cleanSig)) return false;

  const expectedHex = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const sigBuf = Buffer.from(cleanSig, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');

  if (sigBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expectedBuf);
}

export function readRawBody(req: IncomingMessage & { body?: any }): Promise<string> {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') return Promise.resolve(req.body);
    if (Buffer.isBuffer(req.body)) return Promise.resolve(req.body.toString('utf8'));
    if (typeof req.body === 'object') return Promise.resolve(JSON.stringify(req.body));
  }
  return new Promise((resolve) => {
    let body = '';
    const timer = setTimeout(() => resolve(body), 2000);
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      clearTimeout(timer);
      resolve(body);
    });
    req.on('error', () => {
      clearTimeout(timer);
      resolve(body);
    });
    if (typeof (req as any).resume === 'function') {
      (req as any).resume();
    }
  });
}

export async function readJsonBody(req: IncomingMessage & { body?: any }): Promise<any> {
  if (req.body !== undefined && req.body !== null && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body;
  }
  const raw = await readRawBody(req);
  try {
    return JSON.parse(raw || '{}');
  } catch {
    return {};
  }
}

export function handleCorsPreflight(
  req: IncomingMessage,
  res: ServerResponse,
  methods = 'GET, POST, OPTIONS',
  headers = 'Content-Type, Authorization, X-Upiqrpay-Signature, X-Gateway-Signature, X-Merchant-Id, Idempotency-Key'
): boolean {
  if (req.method !== 'OPTIONS') return false;
  if (rejectIfDisallowedOrigin(req, res)) return true;

  const allowedOrigin = getCorsOrigin(req);
  const responseHeaders: Record<string, string> = {
    'Access-Control-Allow-Methods': methods,
    'Access-Control-Allow-Headers': headers,
    'Vary': 'Origin',
  };
  if (allowedOrigin) {
    responseHeaders['Access-Control-Allow-Origin'] = allowedOrigin;
    responseHeaders['Access-Control-Allow-Credentials'] = 'true';
  }
  res.writeHead(204, responseHeaders);
  res.end();
  return true;
}

export function sendJson(
  res: ServerResponse,
  statusCode: number,
  data: any,
  req?: IncomingMessage,
  methods = 'GET, POST, OPTIONS',
  allowedHeaders = 'Content-Type, Authorization, X-Upiqrpay-Signature, X-Gateway-Signature, X-Merchant-Id, Idempotency-Key'
): void {
  const allowedOrigin = req ? getCorsOrigin(req) : null;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Vary': 'Origin',
  };

  if (allowedOrigin) {
    headers['Access-Control-Allow-Origin'] = allowedOrigin;
    headers['Access-Control-Allow-Methods'] = methods;
    headers['Access-Control-Allow-Headers'] = allowedHeaders;
    headers['Access-Control-Allow-Credentials'] = 'true';
  }

  res.writeHead(statusCode, headers);
  res.end(JSON.stringify(data));
}
