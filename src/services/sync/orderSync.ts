import { supabase, isSupabaseConfigured } from '../../supabase';
import { Order, OrderItem, OrderStatus, PaymentStatus } from '../../types';
import { assertValidOrderSubmission } from '../../utils/orderValidation';
import { normalizeOrderDoc, ORDER_COLUMNS } from './normalizers';
import { shopSync } from './shopSync';
import { endSync, notifyDatabaseOrderCommitted, startSync } from './syncState';

export const orderSync = {
  async saveOrder(order: Order): Promise<void> {
    assertValidOrderSubmission(order);
    startSync();

    try {
      // Client can NEVER directly mint 'PAID' in database; stays PENDING until server/owner verifies
      const safePaymentStatus =
        order.paymentStatus === 'PAID' || order.paymentStatus === 'INITIATED' || order.paymentStatus === 'PROCESSING'
          ? 'PENDING'
          : order.paymentStatus || 'COLLECT_ON_DELIVERY';

      let resolvedShopId = order.shopId;
      try {
        const { data: matchedShop } = await supabase
          .from('shops')
          .select('id, is_open, is_active, is_suspended')
          .or(`id.eq.${order.shopId},slug.eq.${order.shopId}`)
          .limit(1)
          .maybeSingle();
        if (matchedShop?.id) {
          resolvedShopId = matchedShop.id;
          if (matchedShop.is_active === false || matchedShop.is_suspended === true) {
            throw new Error('This stall is currently unavailable.');
          }
          if (matchedShop.is_open === false) {
            throw new Error('This shop is currently closed and not accepting orders.');
          }
        }
      } catch (resolveErr: any) {
        if (
          resolveErr?.message?.includes('closed') ||
          resolveErr?.message?.includes('unavailable')
        ) {
          throw resolveErr;
        }
        console.warn('[Supabase] Warning resolving shop ID:', resolveErr);
      }

      const dbOrder = {
        id: order.id,
        shop_id: resolvedShopId,
        shop_name: order.shopName,
        shop_image: order.shopImage,
        shop_location: order.shopLocation,
        customer_id: order.customerId || null,
        customer_name: order.customerName,
        customer_phone: order.customerPhone,
        token_number: order.tokenNumber,
        order_type: order.orderType || 'TAKEAWAY',
        table_number: order.tableNumber,
        payment_method: order.paymentMethod,
        payment_status: safePaymentStatus,
        order_status: order.orderStatus || 'PENDING',
        subtotal: order.subtotal,
        total: order.total,
        estimated_preparation_minutes: order.estimatedPreparationMinutes,
        instructions: order.instructions,
        cancellation_reason: order.cancellationReason,
        cancelled_at: order.cancelledAt,
        cancelled_by: order.cancelledBy,
        ready_at: order.readyAt,
        completed_at: order.completedAt,
        rating: order.rating,
        review_text: order.reviewText,
        reviewed_at: order.reviewedAt,
        feedback_tags: order.feedbackTags || [],
        items: order.items || [],
        is_demo: order.isDemo || false,
        created_at: order.createdAt || new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      // 1. Insert-only into orders table (strictly compliant with anon/authenticated INSERT RLS)
      const orderPayloadWithDelivery: Record<string, any> = {
        ...dbOrder,
        ...(order.deliveryAddress ? { delivery_address: order.deliveryAddress } : {}),
        ...(order.deliveryLandmark ? { delivery_landmark: order.deliveryLandmark } : {}),
      };
      let { error: orderError } = await supabase.from('orders').insert(orderPayloadWithDelivery);
      if (orderError && orderError.code === '42703') {
        // Optional delivery columns not yet migrated on orders table — retry with base columns safely
        const retry = await supabase.from('orders').insert(dbOrder);
        orderError = retry.error;
      }
      if (orderError && orderError.code !== '23505') {
        console.warn('[Supabase] Client direct order save returned error, attempting serverless fallback:', orderError);
        let fallbackSucceeded = false;
        try {
          const serverRes = await fetch('/api/order/create', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ order, dbOrder }),
          });
          const serverJson = await serverRes.json().catch(() => null);
          if (serverRes.ok && serverJson?.success) {
            fallbackSucceeded = true;
          }
        } catch (apiErr) {
          console.warn('[Supabase] Serverless fallback error:', apiErr);
        }

        if (!fallbackSucceeded) {
          console.error('[Supabase] Error saving order to PostgreSQL:', orderError);
          throw new Error(
            `Failed to save order to PostgreSQL: ${orderError.message || 'Database error'}. Code: ${orderError.code || 'UNKNOWN'}`
          );
        }
      }

      // 2. Save line items in order_items table
      if (order.items && order.items.length > 0) {
        const orderItemRows = order.items.map((it, idx) => ({
          id: `${order.id}-item-${idx}`,
          order_id: order.id,
          menu_item_id: it.menuItemId || it.id,
          name: it.name,
          price: it.price,
          quantity: it.quantity,
          is_veg: it.isVeg,
          created_at: order.createdAt || new Date().toISOString(),
        }));
        const { error: itemsError } = await supabase.from('order_items').insert(orderItemRows);
        if (itemsError && itemsError.code !== '23505') {
          console.error('[Supabase] Error saving order_items:', itemsError);
        }
      }

      // 3. Insert initial PENDING payment record (never forge PAID from client)
      if (order.paymentMethod === 'PAY_ONLINE' || order.utrNumber) {
        const now = new Date().toISOString();
        const { error: payError } = await supabase.from('payments').insert({
          id: `pay-${order.id}`,
          order_id: order.id,
          shop_id: resolvedShopId,
          customer_id: order.customerId || null,
          payment_mode: order.paymentMethod || 'PAY_ONLINE',
          payment_status: 'PENDING',
          amount: order.total,
          transaction_id: order.utrNumber || null,
          provider: order.utrNumber ? 'direct_upi_utr' : 'upiqrpay',
          paid_at: null,
          updated_at: now,
        });
        if (payError && payError.code !== '23505') {
          console.warn('[Supabase] Payment record insert note:', payError.message);
        }
      }

      notifyDatabaseOrderCommitted({
        ...order,
        shopId: resolvedShopId,
      });
    } catch (err) {
      console.error('[Supabase] Error saving order:', err);
      throw err;
    } finally {
      endSync();
    }
  },

  async getOrder(orderId: string): Promise<Order | null> {
    startSync();
    try {
      let orderDoc: any = null;
      const [{ data }, liveShops, sessionRes] = await Promise.all([
        supabase.from('orders').select(ORDER_COLUMNS).eq('id', orderId).maybeSingle(),
        shopSync.getShops(true),
        supabase.auth.getSession().catch(() => ({ data: { session: null } })),
      ]);

      if (data) {
        orderDoc = data;
      } else {
        const { data: rpcData } = await supabase.rpc('get_order_by_id', { p_order_id: orderId });
        if (rpcData && rpcData.length > 0) {
          orderDoc = rpcData[0];
        }
      }

      if (!orderDoc) return null;

      // Verify that the order's shop still exists in the live shops table
      const orderShopId = String(orderDoc.shop_id || orderDoc.shopId || '').trim().toLowerCase();
      const shopExists = liveShops.some(
        (s) =>
          String(s.id || '').trim().toLowerCase() === orderShopId ||
          (s.slug && String(s.slug).trim().toLowerCase() === orderShopId)
      );

      if (!shopExists) {
        // Do not attempt client-side DELETE on orders (disallowed by strict RLS); simply ignore orphaned record
        return null;
      }

      const hasAuthSession = Boolean(sessionRes?.data?.session?.user);
      const [itemsRes, paymentRes] = await Promise.all([
        supabase
          .from('order_items')
          .select('id, order_id, menu_item_id, name, price, quantity, is_veg')
          .eq('order_id', orderId)
          .limit(50),
        hasAuthSession
          ? supabase
              .from('payments')
              .select('transaction_id, payment_status, paid_at')
              .eq('order_id', orderId)
              .order('created_at', { ascending: false })
              .limit(1)
              .maybeSingle()
          : Promise.resolve({ data: null }),
      ]);

      let resolvedItemRows = itemsRes.data;
      if (!resolvedItemRows || resolvedItemRows.length === 0) {
        const { data: rpcItems } = await supabase.rpc('get_order_items_by_order_id', { p_order_id: orderId });
        if (rpcItems && rpcItems.length > 0) {
          resolvedItemRows = rpcItems;
        }
      }

      const items: OrderItem[] = (resolvedItemRows || []).map((it: any) => ({
        id: it.id,
        menuItemId: it.menu_item_id || it.id,
        name: it.name,
        price: Number(it.price),
        quantity: Number(it.quantity),
        isVeg: Boolean(it.is_veg),
      }));

      return normalizeOrderDoc({
        ...orderDoc,
        items: items.length > 0 ? items : orderDoc.items,
        utr_number: (paymentRes?.data as any)?.transaction_id || orderDoc.utr_number,
      });
    } catch (err) {
      console.warn('[Supabase] Error getting order:', err);
      return null;
    } finally {
      endSync();
    }
  },

  async getOrdersByShop(shopId: string): Promise<Order[]> {
    startSync();
    try {
      const { data, error } = await supabase
        .from('orders')
        .select(`${ORDER_COLUMNS}, order_items(id, menu_item_id, name, price, quantity, is_veg)`)
        .eq('shop_id', shopId)
        .order('created_at', { ascending: false })
        .limit(50);

      if (!error && data) {
        return data.map(normalizeOrderDoc);
      }

      const { data: fallbackData } = await supabase
        .from('orders')
        .select(ORDER_COLUMNS)
        .eq('shop_id', shopId)
        .order('created_at', { ascending: false })
        .limit(50);

      if (fallbackData) {
        return fallbackData.map(normalizeOrderDoc);
      }
      return [];
    } catch (err) {
      console.warn('[Supabase] Error getting shop orders:', err);
      return [];
    } finally {
      endSync();
    }
  },

  async getOrdersByCustomer(
    customerId: string,
    limit: number = 50,
    customerPhone?: string
  ): Promise<Order[]> {
    startSync();
    try {
      const safeCustomerId = String(customerId || '').replace(/[^A-Za-z0-9_-]/g, '');
      const phoneDigits = String(customerPhone || '').replace(/\D/g, '').slice(-10);

      const orFilters: string[] = [];
      if (safeCustomerId) {
        orFilters.push(`customer_id.eq.${safeCustomerId}`);
      }
      if (phoneDigits.length === 10) {
        orFilters.push(`customer_phone.ilike.%${phoneDigits}`);
      }

      if (orFilters.length === 0) {
        return [];
      }

      const orClause = orFilters.join(',');
      const primaryRes = await supabase
        .from('orders')
        .select(`${ORDER_COLUMNS}, order_items(id, menu_item_id, name, price, quantity, is_veg)`)
        .or(orClause)
        .order('created_at', { ascending: false })
        .limit(limit);

      if (!primaryRes.error && primaryRes.data) {
        return primaryRes.data.map(normalizeOrderDoc);
      }

      const { data: fallbackData } = await supabase
        .from('orders')
        .select(ORDER_COLUMNS)
        .or(orClause)
        .order('created_at', { ascending: false })
        .limit(limit);

      if (fallbackData) {
        return fallbackData.map(normalizeOrderDoc);
      }

      return [];
    } catch (err) {
      console.warn('[Supabase] Error getting customer orders:', err);
      return [];
    } finally {
      endSync();
    }
  },

  async updateOrderStatus(
    orderId: string,
    status: OrderStatus,
    details?: {
      cancellationReason?: string;
      cancelledAt?: string;
      cancelledBy?: 'customer' | 'owner' | 'system' | string;
      readyAt?: string;
      completedAt?: string;
      paymentStatus?: PaymentStatus;
    },
    changedBy?: string,
    note?: string
  ): Promise<void> {
    startSync();
    try {
      const now = new Date().toISOString();

      // Customer cancellations strictly route through SECURITY DEFINER RPC (never client direct UPDATE)
      if (status === 'CANCELLED' && (details?.cancelledBy === 'customer' || changedBy === 'customer')) {
        const { error: refundRpcErr } = await supabase.rpc('cancel_order_and_request_refund', {
          p_order_id: orderId,
          p_reason: details?.cancellationReason || 'Cancelled by customer',
          p_cancelled_by: 'customer',
        });
        if (!refundRpcErr) return;

        const { error: rpcCancelErr } = await supabase.rpc('customer_cancel_order', {
          p_order_id: orderId,
          p_cancellation_reason: details?.cancellationReason || 'Cancelled by customer',
        });
        if (!rpcCancelErr) return;
      }

      const { data: { session } } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      if (!session?.user) {
        // Anon cannot directly UPDATE orders under strict RLS
        return;
      }

      const updates: Record<string, any> = {
        order_status: status,
        updated_at: now,
      };

      if (details?.paymentStatus) {
        updates.payment_status = details.paymentStatus;
      }
      if (status === 'READY') updates.ready_at = details?.readyAt || now;
      if (status === 'COMPLETED') updates.completed_at = details?.completedAt || now;
      if (status === 'CANCELLED') {
        updates.cancelled_at = now;
        updates.cancellation_reason = details?.cancellationReason || 'Cancelled';
        updates.cancelled_by = details?.cancelledBy || changedBy || 'system';
        if ((details as any)?.refund_status) {
          updates.refund_status = (details as any).refund_status;
          updates.refund_amount = (details as any).refund_amount || 0;
          updates.refund_reason = details?.cancellationReason || 'Cancelled';
          updates.refund_requested_at = now;
        }
      }

      await supabase.from('orders').update(updates).eq('id', orderId);

      // Only authenticated owner/admin can update payments table; customer updates are handled server-side
      if (details?.paymentStatus && (changedBy === 'owner' || changedBy === 'admin')) {
        await supabase
          .from('payments')
          .update({
            payment_status: details.paymentStatus,
            ...(details.paymentStatus === 'PAID' ? { paid_at: now } : {}),
            updated_at: now,
          })
          .eq('order_id', orderId);
      }

      await supabase.from('order_status_history').insert({
        id: `${orderId}-status-${Date.now()}`,
        order_id: orderId,
        new_status: status,
        changed_by: changedBy || (details?.cancelledBy as string),
        note: note || details?.cancellationReason || `Status transitioned to ${status}`,
        created_at: now,
      });
    } catch (err) {
      console.warn('[Supabase] Error updating order status:', err);
    } finally {
      endSync();
    }
  },

  async saveOrderReview(
    orderId: string,
    rating: number,
    reviewText: string,
    feedbackTags: string[] = []
  ): Promise<void> {
    startSync();
    try {
      const { error: rpcErr } = await supabase.rpc('submit_order_review', {
        p_order_id: orderId,
        p_rating: rating,
        p_review_text: reviewText,
        p_feedback_tags: feedbackTags,
      });

      if (rpcErr) {
        const { data: { session } } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
        if (session?.user) {
          const now = new Date().toISOString();
          await supabase
            .from('orders')
            .update({
              rating,
              review_text: reviewText,
              feedback_tags: feedbackTags,
              reviewed_at: now,
              updated_at: now,
            })
            .eq('id', orderId);
        }
      }
    } catch (err) {
      console.warn('[Supabase] Error saving order review:', err);
    } finally {
      endSync();
    }
  },

  subscribeToShopOrders(
    shopId: string,
    onUpdate: (orders: Order[]) => void
  ): () => void {
    if (!isSupabaseConfigured) return () => {};
    const channelName = `shop-orders-realtime-${shopId}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const channel = supabase.channel(channelName);
    try {
      channel.on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'orders',
          filter: `shop_id=eq.${shopId}`,
        },
        async () => {
          const fresh = await this.getOrdersByShop(shopId);
          onUpdate(fresh);
        }
      );
      channel.subscribe((status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn(`[Supabase] Realtime shop orders unavailable for ${shopId}: ${status}`);
        }
      });
    } catch (err) {
      console.warn('[Supabase] Could not subscribe to shop orders realtime:', err);
    }

    return () => {
      supabase.removeChannel(channel);
    };
  },

  subscribeToSingleOrder(
    orderId: string,
    onUpdate: (order: Order) => void
  ): () => void {
    if (!isSupabaseConfigured) return () => {};
    const channelName = `single-order-${orderId}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const channel = supabase.channel(channelName);
    try {
      channel.on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'orders',
          filter: `id=eq.${orderId}`,
        },
        async () => {
          const fresh = await this.getOrder(orderId);
          if (fresh) onUpdate(fresh);
        }
      );
      channel.subscribe((status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn(`[Supabase] Realtime order unavailable for ${orderId}: ${status}`);
        }
      });
    } catch (err) {
      console.warn('[Supabase] Could not subscribe to order realtime:', err);
    }

    return () => {
      supabase.removeChannel(channel);
    };
  },
};
