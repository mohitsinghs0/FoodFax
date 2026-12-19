import { supabase, isSupabaseConfigured } from '../../supabase';
import { Order, PaymentRecord } from '../../types';
import { endSync, startSync } from './syncState';

const PAYMENT_COLUMNS = [
  'id',
  'order_id',
  'shop_id',
  'customer_id',
  'currency',
  'payment_mode',
  'payment_status',
  'amount',
  'transaction_id',
  'provider_payment_id',
  'provider_order_id',
  'merchant_ref',
  'qr_code_data',
  'upi_intent_url',
  'utr_number',
  'provider',
  'failure_reason',
  'paid_at',
  'created_at',
  'updated_at',
].join(', ');

export const paymentSync = {
  /**
   * Note: Under strict RLS, anon/customer clients CANNOT update payment_status to 'PAID' directly.
   * Authoritative 'PAID' updates are performed server-side (/api/payment/webhook or /api/payment/status)
   * or by an authenticated shop owner/admin.
   */
  async updateOrderPaymentStatus(
    orderId: string,
    paymentStatus: 'PAID' | 'FAILED' | 'PENDING',
    utrNumber?: string
  ): Promise<void> {
    if (!isSupabaseConfigured || !orderId) return;
    startSync();
    try {
      const { data: { session } } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      if (!session?.user) {
        // Anon cannot update orders/payments under strict RLS; skip forbidden client writes
        return;
      }

      const now = new Date().toISOString();
      const { error: ordErr } = await supabase
        .from('orders')
        .update({
          payment_status: paymentStatus,
          updated_at: now,
        })
        .eq('id', orderId);

      if (ordErr) {
        console.warn('[Supabase] Order payment status update blocked by RLS/policy:', ordErr.message);
      }

      const paymentUpdate: Record<string, any> = {
        payment_status: paymentStatus,
        updated_at: now,
      };
      if (utrNumber) paymentUpdate.transaction_id = utrNumber;
      if (paymentStatus === 'PAID') paymentUpdate.paid_at = now;

      const { error: payErr } = await supabase
        .from('payments')
        .update(paymentUpdate)
        .eq('order_id', orderId);

      if (payErr) {
        console.warn('[Supabase] Payment row update blocked by RLS/policy:', payErr.message);
      }
    } catch (err) {
      console.warn('[Supabase] Error updating order payment status:', err);
    } finally {
      endSync();
    }
  },

  /**
   * Anti-Replay check: Verifies whether a 12-digit UPI UTR has already been used
   * in any previous order in local storage or Supabase (via authenticated query).
   */
  async isUtrAlreadyUsed(utrNumber: string, excludeOrderId?: string): Promise<boolean> {
    const cleanUtr = (utrNumber || '').trim();
    if (!cleanUtr) return false;

    try {
      if (typeof localStorage !== 'undefined') {
        const stored = localStorage.getItem('foodflow_customer_orders');
        if (stored) {
          const orders: Order[] = JSON.parse(stored);
          const duplicateLocal = orders.some(
            (o) =>
              o.utrNumber === cleanUtr &&
              o.id !== excludeOrderId &&
              o.paymentStatus !== 'FAILED' &&
              o.orderStatus !== 'CANCELLED'
          );
          if (duplicateLocal) return true;
        }
      }
    } catch {
      // ignore
    }

    if (!isSupabaseConfigured) return false;

    try {
      const { data: { session } } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      if (!session?.user) {
        // Anon users cannot SELECT payments directly under strict RLS; server /api/payment/verify-utr handles global check
        return false;
      }

      const { data, error } = await supabase
        .from('payments')
        .select('id, order_id, payment_status')
        .eq('transaction_id', cleanUtr)
        .limit(5);

      if (!error && Array.isArray(data) && data.length > 0) {
        const activeMatch = data.some(
          (row) => row.order_id !== excludeOrderId && row.payment_status !== 'FAILED'
        );
        if (activeMatch) return true;
      }
    } catch (err) {
      console.warn('[Supabase] Error checking UTR uniqueness:', err);
    }

    return false;
  },

  async getPaymentForOrder(orderId: string): Promise<PaymentRecord | null> {
    if (!isSupabaseConfigured || !orderId) return null;
    startSync();
    try {
      const { data: { session } } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      if (!session?.user) {
        return null;
      }

      const { data, error } = await supabase
        .from('payments')
        .select(PAYMENT_COLUMNS)
        .eq('order_id', orderId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (error || !data) return null;
      const row = data as any;

      return {
        id: row.id,
        orderId: row.order_id,
        shopId: row.shop_id,
        customerId: row.customer_id,
        currency: row.currency || 'INR',
        paymentMode: row.payment_mode,
        paymentStatus: row.payment_status,
        amount: Number(row.amount || 0),
        transactionId: row.transaction_id,
        providerPaymentId: row.provider_payment_id,
        providerOrderId: row.provider_order_id,
        merchantRef: row.merchant_ref,
        qrCodeData: row.qr_code_data,
        upiIntentUrl: row.upi_intent_url,
        utrNumber: row.utr_number || row.transaction_id,
        provider: row.provider,
        failureReason: row.failure_reason,
        paidAt: row.paid_at,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
    } catch (err) {
      console.warn('[Supabase] Error getting payment record:', err);
      return null;
    } finally {
      endSync();
    }
  },

  /**
   * Inserts an initial payment attempt record.
   * Uses INSERT (not UPSERT) and enforces PENDING/INITIATED status to respect strict RLS
   * ("Customers insert payments" WITH CHECK payment_status IN ('PENDING', 'INITIATED')).
   */
  async savePaymentRecord(payment: Partial<PaymentRecord> & { orderId: string }): Promise<void> {
    if (!isSupabaseConfigured || !payment.orderId) return;
    startSync();
    try {
      const paymentId = payment.id || `pay-${payment.orderId}`;
      const now = new Date().toISOString();
      const safeStatus = payment.paymentStatus === 'INITIATED' ? 'INITIATED' : 'PENDING';

      const dbPayment = {
        id: paymentId,
        order_id: payment.orderId,
        shop_id: payment.shopId || null,
        customer_id: payment.customerId || null,
        payment_mode: payment.paymentMode || 'PAY_ONLINE',
        payment_status: safeStatus,
        amount: payment.amount ?? 0,
        transaction_id: payment.utrNumber || payment.transactionId || null,
        provider: payment.provider || 'direct_upi_utr',
        paid_at: null,
        updated_at: now,
      };

      const { error } = await supabase.from('payments').insert(dbPayment);
      if (error && error.code !== '23505') {
        console.warn('[Supabase] Error inserting payment record:', error.message);
      }
    } catch (err) {
      console.warn('[Supabase] Error saving payment record:', err);
    } finally {
      endSync();
    }
  },
};
