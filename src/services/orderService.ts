import { Order, OrderStatus } from '../types';
import { INITIAL_ORDERS } from '../data/mockData';
import { firestoreSync, normalizeOrderDoc, onDatabaseOrderCommitted, MOCK_SHOP_IDS } from './firestoreSyncService';
import { notificationService } from './notificationService';
import { shopService } from './shopService';
import { 
  assertValidOrderSubmission, 
  validateOrderStateTransition,
  canCustomerCancelOrder 
} from '../utils/orderValidation';
import { isSupabaseConfigured, supabase } from '../supabase';
import { generateUniqueOrderId } from './sync/tokenSync';

const ORDERS_STORAGE_KEY = 'foodflow_customer_orders';
const ORDER_LISTENERS_MAP = new Map<string, Set<(order: Order) => void>>();
const SHOP_ORDER_LISTENERS = new Map<string, Set<(orders: Order[]) => void>>();
const ORDER_COMMIT_LISTENERS = new Set<(order: Order) => void>();

// Forward any direct firestore commits to order commit listeners
onDatabaseOrderCommitted((order) => {
  ORDER_COMMIT_LISTENERS.forEach((listener) => {
    try {
      listener(order);
    } catch (err) {
      console.error('[orderService] Error in database order commit listener:', err);
    }
  });
});

export const MOCK_ORDER_IDS = new Set<string>([
  'ord-1001',
  'ord-1002',
  'ord-1003',
  'ord-1004',
  'ord-1005',
  ...INITIAL_ORDERS.map((o) => o.id),
]);

// Maximum age for client-side order cache (7 days)
export const MAX_ORDER_CACHE_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Prunes expired orders older than 7 days from cache, as well as demo/mock orders.
 */
export function pruneExpiredOrders(orders: Order[], maxAgeMs: number = MAX_ORDER_CACHE_AGE_MS): Order[] {
  if (!Array.isArray(orders)) return [];
  const now = Date.now();

  return orders.filter((o: Order) => {
    if (!o || !o.id || o.isDemo || MOCK_ORDER_IDS.has(o.id) || MOCK_SHOP_IDS.has(o.shopId)) {
      return false;
    }
    if (o.createdAt) {
      const orderTime = new Date(o.createdAt).getTime();
      if (!isNaN(orderTime) && now - orderTime > maxAgeMs) {
        return false; // Prune order older than 7 days
      }
    }
    return true;
  });
}

/**
 * Asserts that an order object NEVER contains credit/debit card numbers,
 * CVV, PIN, or netbanking credentials before persisting to localStorage.
 */
export function assertNoSensitiveFinancialData(payload: any): void {
  if (!payload || typeof payload !== 'object') return;
  const sensitiveKeys = [
    'cardnumber',
    'card_number',
    'cvv',
    'cvc',
    'cardpin',
    'card_pin',
    'netbankingpassword',
    'netbanking_password',
    'bankpassword',
    'bank_password',
    'atmpin',
    'atm_pin'
  ];

  const checkObject = (obj: any) => {
    for (const key of Object.keys(obj)) {
      const normalizedKey = key.toLowerCase().replace(/[^a-z]/g, '');
      if (sensitiveKeys.some((s) => normalizedKey.includes(s))) {
        throw new Error(
          `SECURITY VIOLATION: Sensitive financial credential field "${key}" detected. Card and netbanking credentials must NEVER be stored in localStorage.`
        );
      }
      if (obj[key] && typeof obj[key] === 'object') {
        checkObject(obj[key]);
      }
    }
  };

  checkObject(payload);
}

let memoryOrdersFallback: Order[] = [];

export const orderService = {
  isDemoCustomerCheck(_customerId?: string): boolean {
    return false;
  },

  /**
   * Returns a Set of lowercase shop IDs & slugs that currently exist in the live Supabase database.
   * If a shop has been deleted from the database, its ID will NOT be in this set.
   */
  async getValidLiveShopIdSet(): Promise<Set<string> | null> {
    if (!isSupabaseConfigured) return null;
    try {
      const liveShops = await firestoreSync.getShops(true);
      const validSet = new Set<string>();
      for (const s of liveShops) {
        if (s.id && !s.isDemo && !MOCK_SHOP_IDS.has(s.id)) {
          validSet.add(String(s.id).trim().toLowerCase());
        }
        if (s.slug && !s.isDemo && !MOCK_SHOP_IDS.has(s.id)) {
          validSet.add(String(s.slug).trim().toLowerCase());
        }
      }
      return validSet;
    } catch {
      return null;
    }
  },

  isOrderValidAndFromLiveShop(order: Order | null | undefined, validShopIds: Set<string> | null): boolean {
    if (!order || !order.id) return false;
    if (order.isDemo || MOCK_ORDER_IDS.has(order.id)) return false;
    const rawShopId = String(order.shopId || '').trim();
    if (!rawShopId || MOCK_SHOP_IDS.has(rawShopId)) return false;
    if (validShopIds !== null) {
      return validShopIds.has(rawShopId.toLowerCase());
    }
    return true;
  },

  getStoredOrders(): Order[] {
    if (typeof localStorage !== 'undefined') {
      try {
        const stored = localStorage.getItem(ORDERS_STORAGE_KEY);
        if (stored) {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed)) {
            const valid = pruneExpiredOrders(parsed);
            // If expired orders were pruned, update localStorage silently
            if (valid.length !== parsed.length) {
              this.saveOrders(valid);
            }
            memoryOrdersFallback = valid;
            return valid;
          }
        }
      } catch {
        // fallback
      }
    }
    return pruneExpiredOrders(memoryOrdersFallback);
  },

  saveOrders(orders: Order[]): void {
    const clean = pruneExpiredOrders(orders);
    clean.forEach((o) => assertNoSensitiveFinancialData(o));
    memoryOrdersFallback = clean;
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(ORDERS_STORAGE_KEY, JSON.stringify(clean));
      } catch (err) {
        console.warn('[orderService] Error saving clean orders to storage:', err);
      }
    }
  },

  async getCustomerOrders(customerId?: string, customerPhone?: string): Promise<Order[]> {
    await new Promise((r) => setTimeout(r, 40));

    // Determine current user ID and phone if not provided
    let effectiveCustomerId = customerId;
    let effectiveCustomerPhone = customerPhone;
    if (!effectiveCustomerId || !effectiveCustomerPhone) {
      try {
        const stored = localStorage.getItem('foodflow_auth_user');
        if (stored) {
          const u = JSON.parse(stored);
          if (!effectiveCustomerId) effectiveCustomerId = u?.id;
          if (!effectiveCustomerPhone) effectiveCustomerPhone = u?.phone;
        }
      } catch {
        // fallback
      }
    }

    const phoneDigits = String(effectiveCustomerPhone || '').replace(/\D/g, '').slice(-10);

    if (!effectiveCustomerId && phoneDigits.length !== 10) {
      return [];
    }

    const isOrderForThisCustomer = (o: Order): boolean => {
      if (effectiveCustomerId && o.customerId && o.customerId === effectiveCustomerId) {
        return true;
      }
      if (phoneDigits.length === 10 && o.customerPhone) {
        const orderPhoneDigits = String(o.customerPhone).replace(/\D/g, '').slice(-10);
        if (orderPhoneDigits === phoneDigits) return true;
      }
      return false;
    };

    const isValidCustomerReceipt = (o: Order): boolean => {
      if (!o || !o.id || o.isDemo || MOCK_ORDER_IDS.has(o.id)) return false;
      const rawShopId = String(o.shopId || '').trim();
      if (!rawShopId || MOCK_SHOP_IDS.has(rawShopId)) return false;
      // Only hide truly abandoned online attempts that never got a UTR / verification
      if (o.paymentMethod === 'PAY_ONLINE' && o.paymentStatus === 'PENDING' && !o.utrNumber) {
        return false;
      }
      return true;
    };

    // Fetch live customer orders without dropping historical receipts when a shop is temporarily paused/closed
    let remoteOrders: Order[] = [];
    let remoteFetchSucceeded = false;

    try {
      remoteOrders = await firestoreSync.getOrdersByCustomer(
        effectiveCustomerId || '',
        50,
        phoneDigits.length === 10 ? phoneDigits : undefined
      );
      remoteFetchSucceeded = true;
    } catch {
      remoteFetchSucceeded = false;
    }

    const localOrders = this.getStoredOrders().filter(
      (o) => isOrderForThisCustomer(o) && isValidCustomerReceipt(o)
    );

    const orderMap = new Map<string, Order>();
    // Seed from local cache when offline/demo or when order is in-flight or remote doesn't cover it
    localOrders.forEach((o) => {
      const ageMs = Date.now() - new Date(o.createdAt || 0).getTime();
      if (!isSupabaseConfigured || !remoteFetchSucceeded || ageMs <= 60000 || !remoteOrders.some((ro) => ro.id === o.id)) {
        orderMap.set(o.id, o);
      }
    });

    remoteOrders.forEach((o) => {
      if (isValidCustomerReceipt(o)) {
        const existing = orderMap.get(o.id) || localOrders.find((lo) => lo.id === o.id);
        orderMap.set(o.id, {
          ...existing,
          ...o,
          items: o.items && o.items.length > 0 ? o.items : existing?.items || [],
          utrNumber: o.utrNumber || existing?.utrNumber,
        });
      }
    });

    const combined = Array.from(orderMap.values()).map((order) => normalizeOrderDoc(order));
    combined.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return combined;
  },

  async getShopOrders(shopId: string): Promise<Order[]> {
    await new Promise((r) => setTimeout(r, 30));
    if (!shopId || MOCK_SHOP_IDS.has(shopId)) return [];

    // Fetch live orders from remote and verify shop still exists
    let remoteOrders: Order[] = [];
    let remoteFetchSucceeded = false;
    let validShopIds: Set<string> | null = null;
    try {
      const [fetchedOrders, fetchedShopIds] = await Promise.all([
        firestoreSync.getOrdersByShop(shopId),
        this.getValidLiveShopIdSet(),
      ]);
      remoteOrders = fetchedOrders;
      validShopIds = fetchedShopIds;
      remoteFetchSucceeded = true;
    } catch {
      validShopIds = await this.getValidLiveShopIdSet();
    }

    // If shop was deleted from database, purge its local orders and return empty array
    if (validShopIds !== null && !validShopIds.has(String(shopId).trim().toLowerCase())) {
      const remaining = this.getStoredOrders().filter(
        (o) => String(o.shopId || '').trim().toLowerCase() !== String(shopId).trim().toLowerCase()
      );
      this.saveOrders(remaining);
      return [];
    }

    const localOrders = this.getStoredOrders().filter(
      (o) => o.shopId === shopId && this.isOrderValidAndFromLiveShop(o, validShopIds)
    );

    const orderMap = new Map<string, Order>();
    localOrders.forEach((o) => {
      const ageMs = Date.now() - new Date(o.createdAt || 0).getTime();
      if (!isSupabaseConfigured || !remoteFetchSucceeded || ageMs <= 15000) {
        orderMap.set(o.id, o);
      }
    });
    remoteOrders.forEach((o) => {
      if (this.isOrderValidAndFromLiveShop(o, validShopIds)) {
        const existing = orderMap.get(o.id) || localOrders.find((lo) => lo.id === o.id);
        orderMap.set(o.id, {
          ...existing,
          ...o,
          items: o.items && o.items.length > 0 ? o.items : existing?.items || [],
          utrNumber: o.utrNumber || existing?.utrNumber,
        });
      }
    });

    const combined = Array.from(orderMap.values()).map((order) => normalizeOrderDoc(order));
    combined.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return combined;
  },

  async getActiveOrders(shopId: string): Promise<Order[]> {
    const all = await this.getShopOrders(shopId);
    return all.filter(
      (o) =>
        o.orderStatus === 'PENDING' ||
        o.orderStatus === 'ACCEPTED' ||
        o.orderStatus === 'PREPARING' ||
        o.orderStatus === 'READY'
    );
  },

  async getOrderHistory(shopId: string, _filter: 'TODAY' | 'YESTERDAY' | 'ALL' = 'TODAY'): Promise<Order[]> {
    const all = await this.getShopOrders(shopId);
    return all.filter((o) => o.orderStatus === 'COMPLETED' || o.orderStatus === 'CANCELLED');
  },

  async getOrder(orderId: string): Promise<Order | null> {
    if (!orderId || MOCK_ORDER_IDS.has(orderId)) return null;
    await new Promise((r) => setTimeout(r, 30));
    const orders = this.getStoredOrders();
    const localFound = orders.find((o) => o.id === orderId);

    // Always try remote database first and verify that the order's shop still exists in Supabase
    try {
      const [remote, validShopIds] = await Promise.all([
        firestoreSync.getOrder(orderId),
        this.getValidLiveShopIdSet(),
      ]);

      if (remote) {
        // If the shop for this order was deleted from the database, purge the order and return null
        if (!this.isOrderValidAndFromLiveShop(remote, validShopIds)) {
          if (localFound) {
            this.saveOrders(orders.filter((o) => o.id !== orderId));
          }
          return null;
        }

        const merged: Order = {
          ...localFound,
          ...remote,
          items: remote.items && remote.items.length > 0 ? remote.items : localFound?.items || [],
          utrNumber: remote.utrNumber || localFound?.utrNumber,
        };
        if (localFound) {
          const idx = orders.findIndex((o) => o.id === orderId);
          if (idx !== -1) {
            orders[idx] = merged;
            this.saveOrders(orders);
          }
        }
        return merged;
      }

      // If Supabase is configured and the order does NOT exist in remote (unless created <15s ago), purge local & return null
      if (isSupabaseConfigured) {
        const ageMs = localFound ? Date.now() - new Date(localFound.createdAt || 0).getTime() : Infinity;
        if (localFound && ageMs <= 15000 && this.isOrderValidAndFromLiveShop(localFound, validShopIds)) {
          return localFound;
        }
        if (localFound) {
          this.saveOrders(orders.filter((o) => o.id !== orderId));
        }
        return null;
      }
    } catch {
      // ignore and fall back to local only if shop is still valid
    }

    if (!isSupabaseConfigured && localFound) return localFound;

    return null;
  },

  async acceptOrder(orderId: string): Promise<Order | null> {
    return this.updateOrderStatus(orderId, 'ACCEPTED');
  },

  async startPreparing(orderId: string): Promise<Order | null> {
    return this.updateOrderStatus(orderId, 'PREPARING');
  },

  async markReady(orderId: string): Promise<Order | null> {
    return this.updateOrderStatus(orderId, 'READY');
  },

  async completeOrder(orderId: string): Promise<Order | null> {
    return this.updateOrderStatus(orderId, 'COMPLETED');
  },

  async rejectOrder(orderId: string, reason?: string): Promise<Order | null> {
    return this.cancelOrder(orderId, reason || 'Item unavailable or stall closed', 'owner');
  },

  async cancelOrder(
    orderId: string, 
    reason: string = 'Cancelled by customer', 
    cancelledBy: 'customer' | 'owner' | 'system' = 'customer'
  ): Promise<Order | null> {
    const orders = this.getStoredOrders();
    const index = orders.findIndex((o) => o.id === orderId);
    let existingOrder: Order | null = index !== -1 ? orders[index] : await firestoreSync.getOrder(orderId);

    if (!existingOrder) return null;

    // Strict Customer Cancellation Rule:
    // Customers can cancel and claim 100% full refund ONLY while status is PENDING (before stall acceptance).
    // Once accepted or in preparation, customer cancellation is strictly locked.
    if (cancelledBy === 'customer' && !canCustomerCancelOrder(existingOrder.orderStatus)) {
      throw new Error(
        `Order has already been accepted by the food stall (${existingOrder.orderStatus}). Cancellations and refunds are strictly not permitted once kitchen preparation begins.`
      );
    }

    const now = new Date().toISOString();
    const isPaidOnline = existingOrder.paymentMethod === 'PAY_ONLINE' || existingOrder.paymentStatus === 'PAID';

    const targetOrder: Order = {
      ...existingOrder,
      orderStatus: 'CANCELLED' as OrderStatus,
      cancellationReason: reason,
      cancelledAt: now,
      cancelledBy,
      updatedAt: now,
      ...(isPaidOnline && {
        refundStatus: 'INITIATED',
        refundAmount: existingOrder.total,
        refundReason: 'Customer pre-acceptance cancellation (100% full refund)',
      }),
    };

    if (index !== -1) {
      orders[index] = targetOrder;
      this.saveOrders(orders);
    } else {
      this.saveOrders([targetOrder, ...orders]);
    }

    this.notifyOrderListeners(targetOrder);
    this.notifyShopListeners(targetOrder.shopId);

    // Update in Firestore / PostgreSQL
    try {
      await firestoreSync.updateOrderStatus(
        orderId, 
        'CANCELLED', 
        {
          cancellationReason: reason,
          cancelledAt: now,
          cancelledBy,
          ...(isPaidOnline && {
            refund_status: 'REQUESTED',
            refund_amount: existingOrder.total,
          }),
        },
        cancelledBy,
        `Order cancelled by ${cancelledBy}: ${reason}`
      );
    } catch (err) {
      console.warn('[orderService] Failed to sync order cancellation to database:', err);
    }

    // Server-side cancellation & refund request
    if (isSupabaseConfigured && typeof window !== 'undefined' && typeof fetch === 'function') {
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        try {
          const { data: { session } } = await supabase.auth.getSession();
          if (session?.access_token) {
            headers['Authorization'] = `Bearer ${session.access_token}`;
          }
        } catch {
          // guest order cancellation relies on customerId/customerPhone
        }

        fetch('/api/order/cancel', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            orderId,
            reason,
            cancelledBy,
            customerId: existingOrder.customerId,
            customerPhone: existingOrder.customerPhone,
            shopId: existingOrder.shopId,
          }),
        }).catch((err) => {
          console.warn('[orderService] /api/order/cancel background warning:', err);
        });
      } catch {
        // ignore
      }
    }

    // Trigger real-time notification for the specific shop owner
    try {
      await notificationService.addNotification({
        shopId: targetOrder.shopId,
        title: cancelledBy === 'customer' ? 'Order Cancelled by Customer' : 'Order Cancelled',
        message: `Token ${targetOrder.tokenNumber} was cancelled: "${reason}". Total ₹${targetOrder.total}`,
        type: 'ORDER_CANCELLED',
        tokenNumber: targetOrder.tokenNumber,
        orderId: targetOrder.id,
        amount: targetOrder.total,
      });
    } catch (err) {
      console.warn('[orderService] Failed to dispatch cancellation notification:', err);
    }

    return targetOrder;
  },

  async submitOrderReview(
    orderId: string,
    rating: number,
    reviewText: string,
    feedbackTags: string[] = []
  ): Promise<Order | null> {
    const orders = this.getStoredOrders();
    const index = orders.findIndex((o) => o.id === orderId);
    const now = new Date().toISOString();
    let updatedOrder: Order | null = null;

    if (index !== -1) {
      updatedOrder = {
        ...orders[index],
        rating,
        reviewText,
        feedbackTags,
        reviewedAt: now,
        updatedAt: now,
      };
      orders[index] = updatedOrder;
      this.saveOrders(orders);
    } else {
      const remote = await firestoreSync.getOrder(orderId);
      if (remote) {
        updatedOrder = {
          ...remote,
          rating,
          reviewText,
          feedbackTags,
          reviewedAt: now,
          updatedAt: now,
        };
        this.saveOrders([updatedOrder, ...orders]);
      }
    }

    if (!updatedOrder) return null;

    this.notifyOrderListeners(updatedOrder);
    this.notifyShopListeners(updatedOrder.shopId);

    // Save review record in shop reviews storage & update stall rating
    try {
      await shopService.addShopReview({
        id: `rev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        orderId: updatedOrder.id,
        shopId: updatedOrder.shopId,
        shopName: updatedOrder.shopName,
        customerId: updatedOrder.customerId,
        customerName: updatedOrder.customerName,
        rating,
        reviewText,
        feedbackTags,
        createdAt: now,
      });
    } catch (err) {
      console.warn('[orderService] Failed to record shop review:', err);
    }

    // Notify stall owner terminal of new customer review
    try {
      await notificationService.addNotification({
        shopId: updatedOrder.shopId,
        title: `New ${rating}★ Review from ${updatedOrder.customerName}`,
        message: `Customer rated order ${updatedOrder.tokenNumber}: "${reviewText || feedbackTags.join(', ') || 'Great food!'}"`,
        type: 'INFO',
        tokenNumber: updatedOrder.tokenNumber,
        orderId: updatedOrder.id,
      });
    } catch {
      // fallback
    }

    try {
      await firestoreSync.saveOrderReview(orderId, rating, reviewText, feedbackTags);
    } catch (err) {
      console.warn('[orderService] Failed to sync review to Firestore:', err);
    }

    return updatedOrder;
  },

  async markPaymentPaid(orderId: string, utrNumber?: string): Promise<Order | null> {
    const orders = this.getStoredOrders();
    let index = orders.findIndex((o) => o.id === orderId);
    let targetOrder: Order | null = null;
    const now = new Date().toISOString();

    if (index !== -1) {
      targetOrder = {
        ...orders[index],
        paymentStatus: 'PAID' as const,
        utrNumber: utrNumber || orders[index].utrNumber,
        updatedAt: now,
      };
      orders[index] = targetOrder;
      this.saveOrders(orders);
    } else {
      const remote = await firestoreSync.getOrder(orderId);
      if (remote) {
        targetOrder = {
          ...remote,
          paymentStatus: 'PAID' as const,
          utrNumber: utrNumber || remote.utrNumber,
          updatedAt: now,
        };
        this.saveOrders([targetOrder, ...orders]);
      }
    }

    if (!targetOrder) return null;

    await firestoreSync.updateOrderPaymentStatus(orderId, 'PAID', targetOrder.utrNumber);
    this.notifyOrderListeners(targetOrder);
    this.notifyShopListeners(targetOrder.shopId);
    return targetOrder;
  },

  /**
   * Called by Shop Owner after verifying that the UPI payment (and 12-digit UTR)
   * actually arrived in their bank account / GPay / PhonePe / Soundbox.
   */
  async verifyOnlinePaymentAndAccept(orderId: string): Promise<Order | null> {
    const orders = this.getStoredOrders();
    const index = orders.findIndex((o) => o.id === orderId);
    const now = new Date().toISOString();
    let targetOrder: Order | null = null;

    if (index !== -1) {
      targetOrder = {
        ...orders[index],
        paymentStatus: 'PAID',
        orderStatus: 'ACCEPTED',
        updatedAt: now,
      };
      orders[index] = targetOrder;
      this.saveOrders(orders);
    } else {
      const remote = await firestoreSync.getOrder(orderId);
      if (remote) {
        targetOrder = {
          ...remote,
          paymentStatus: 'PAID',
          orderStatus: 'ACCEPTED',
          updatedAt: now,
        };
        this.saveOrders([targetOrder, ...orders]);
      }
    }

    if (!targetOrder) return null;

    await firestoreSync.updateOrderStatus(
      orderId,
      'ACCEPTED',
      { paymentStatus: 'PAID' },
      'owner',
      `UPI payment verified by stall owner (UTR: ${targetOrder.utrNumber || 'Verified'})`
    );

    this.notifyOrderListeners(targetOrder);
    this.notifyShopListeners(targetOrder.shopId);
    return targetOrder;
  },

  /**
   * Called by Shop Owner when a customer submits a fake/invalid UTR or money was not received.
   */
  async rejectFakeUpiPayment(orderId: string, customReason?: string): Promise<Order | null> {
    const orders = this.getStoredOrders();
    const index = orders.findIndex((o) => o.id === orderId);
    const now = new Date().toISOString();
    let targetOrder: Order | null = null;

    const existing = index !== -1 ? orders[index] : await firestoreSync.getOrder(orderId);
    if (!existing) return null;

    const reason =
      customReason ||
      `UPI payment verification failed: ₹${existing.total} (UTR: ${existing.utrNumber || 'N/A'}) was not received in stall's bank account.`;

    targetOrder = {
      ...existing,
      paymentStatus: 'FAILED',
      orderStatus: 'CANCELLED',
      cancellationReason: reason,
      cancelledAt: now,
      cancelledBy: 'owner',
      updatedAt: now,
    };

    if (index !== -1) {
      orders[index] = targetOrder;
      this.saveOrders(orders);
    } else {
      this.saveOrders([targetOrder, ...orders]);
    }

    await firestoreSync.updateOrderStatus(
      orderId,
      'CANCELLED',
      {
        paymentStatus: 'FAILED',
        cancellationReason: reason,
        cancelledAt: now,
        cancelledBy: 'owner',
      },
      'owner',
      reason
    );

    this.notifyOrderListeners(targetOrder);
    this.notifyShopListeners(targetOrder.shopId);
    return targetOrder;
  },

  async createOrder(data: {
    id?: string;
    shopId: string;
    shopName: string;
    shopImage?: string;
    shopLocation: string;
    customerId?: string;
    customerName: string;
    customerPhone: string;
    orderType: 'TAKEAWAY' | 'DINE_IN' | 'DELIVERY';
    tableNumber?: string;
    deliveryAddress?: string;
    deliveryLandmark?: string;
    paymentMethod: 'CASH_AT_COUNTER' | 'PAY_ONLINE';
    paymentStatus?: 'PENDING' | 'PAID' | 'COLLECT_ON_DELIVERY';
    utrNumber?: string;
    items: {
      id: string;
      menuItemId: string;
      name: string;
      price: number;
      quantity: number;
      isVeg: boolean;
    }[];
    subtotal: number;
    total: number;
    estimatedPreparationMinutes: string;
    instructions?: string;
  }): Promise<Order> {
    await new Promise((r) => setTimeout(r, 60));
    const orders = this.getStoredOrders();

    // 1. Validation helper: verify total_amount matches sum(order_items.subtotal)
    assertValidOrderSubmission({
      items: data.items,
      total: data.total,
    });

    // 1b. Live Shop Open Check: strictly block ordering if shop owner closed the stall
    if (isSupabaseConfigured) {
      const { data: liveShop, error: shopCheckErr } = await supabase
        .from('shops')
        .select('id, is_open, is_active, is_suspended')
        .or(`id.eq.${data.shopId},slug.eq.${data.shopId}`)
        .limit(1)
        .maybeSingle();

      if (!shopCheckErr && liveShop) {
        if (liveShop.is_active === false || liveShop.is_suspended === true) {
          throw new Error('This stall is currently unavailable.');
        }
        if (liveShop.is_open === false) {
          throw new Error('This shop is currently closed and not accepting orders.');
        }
      }
    }

    // 2. Generate globally unique 6-digit token & unique order ID (never resets to 101 daily)
    const tokenInt = await firestoreSync.generateOrderToken(data.shopId);
    const tokenNumber = `#${tokenInt}`;

    // Online payments start as 'PENDING' (unverified) unless verified by gateway webhook ('PAID')
    const initialPaymentStatus =
      data.paymentStatus ||
      (data.paymentMethod === 'PAY_ONLINE' ? 'PENDING' : 'COLLECT_ON_DELIVERY');

    const newOrder: Order = {
      id: data.id || generateUniqueOrderId('ord'),
      shopId: data.shopId,
      shopName: data.shopName,
      shopImage: data.shopImage,
      shopLocation: data.shopLocation,
      customerId: data.customerId || 'cust-user',
      customerName: data.customerName || 'Walk-in Customer',
      customerPhone: data.customerPhone || '+91 98765 43210',
      tokenNumber,
      orderType: data.orderType,
      tableNumber: data.tableNumber,
      deliveryAddress: data.deliveryAddress,
      deliveryLandmark: data.deliveryLandmark,
      paymentMethod: data.paymentMethod,
      paymentStatus: initialPaymentStatus,
      utrNumber: data.utrNumber,
      orderStatus: 'PENDING',
      items: data.items,
      subtotal: data.subtotal,
      total: data.total,
      estimatedPreparationMinutes: data.estimatedPreparationMinutes,
      createdAt: new Date().toISOString(),
      instructions: data.instructions,
      isDemo: false,
    };

    const updated = [newOrder, ...orders];
    this.saveOrders(updated);
    this.notifyOrderListeners(newOrder);
    this.notifyShopListeners(data.shopId);
    await firestoreSync.saveOrder(newOrder);
    this.notifyOrderCommitted(newOrder);

    // Notify Shop Owner terminal of incoming order / UPI verification request
    try {
      await notificationService.addNotification({
        shopId: data.shopId,
        title:
          data.paymentMethod === 'PAY_ONLINE' && initialPaymentStatus !== 'PAID'
            ? `⚠️ Verify UPI ₹${data.total} (${tokenNumber})`
            : `New Order ${tokenNumber} (₹${data.total})`,
        message:
          data.paymentMethod === 'PAY_ONLINE' && initialPaymentStatus !== 'PAID'
            ? `${newOrder.customerName} submitted UPI UTR: ${data.utrNumber || 'Pending'}. Check your bank/GPay for ₹${data.total} before accepting!`
            : `${newOrder.customerName} placed a ${data.orderType.toLowerCase()} order for ₹${data.total}.`,
        type: data.paymentMethod === 'PAY_ONLINE' ? 'PAYMENT' : 'ORDER_NEW',
        tokenNumber,
        orderId: newOrder.id,
        amount: data.total,
      });
    } catch {}

    return newOrder;
  },

  async simulateIncomingOrder(shopId: string = 'sharma-vada-pav'): Promise<Order> {
    const orders = this.getStoredOrders();
    const tokenInt = await firestoreSync.generateOrderToken(shopId);
    const tokenNumber = `#${tokenInt}`;

    const sampleSets = [
      {
        items: [
          { id: `it-${Date.now()}-1`, menuItemId: 'svp-1', name: 'Classic Mumbai Vada Pav', price: 20, quantity: 3, isVeg: true },
          { id: `it-${Date.now()}-2`, menuItemId: 'svp-8', name: 'Special Cutting Chai', price: 15, quantity: 2, isVeg: true },
        ],
        type: 'TAKEAWAY' as const,
        customerName: 'Aman Patel',
        phone: '+91 98921 44556',
        notes: 'Make it extra spicy with fried chillies!',
      },
      {
        items: [
          { id: `it-${Date.now()}-1`, menuItemId: 'svp-2', name: 'Cheese Burst Vada Pav', price: 35, quantity: 2, isVeg: true },
          { id: `it-${Date.now()}-2`, menuItemId: 'svp-10', name: 'Fresh Lime Soda', price: 30, quantity: 1, isVeg: true },
        ],
        type: 'DINE_IN' as const,
        tableNumber: 'Table 5',
        customerName: 'Kavita Roy',
        phone: '+91 98334 55667',
        notes: 'Less sweet in lime soda please',
      },
    ];

    const pick = sampleSets[Math.floor(Math.random() * sampleSets.length)];
    const subtotal = pick.items.reduce((s, i) => s + i.price * i.quantity, 0);

    const targetShop = await shopService.getShop(shopId);
    const resolvedShopName = targetShop?.name || 'Local Street Stall';
    const resolvedShopLocation = targetShop?.location?.address || targetShop?.location?.landmark || 'Counter Stall';

    const newOrder: Order = {
      id: `ord-${Date.now().toString().slice(-6)}`,
      shopId,
      shopName: resolvedShopName,
      shopLocation: resolvedShopLocation,
      customerId: `cust-${Date.now()}`,
      customerName: pick.customerName,
      customerPhone: pick.phone,
      tokenNumber,
      orderType: pick.type,
      tableNumber: pick.tableNumber,
      paymentMethod: pick.type === 'DINE_IN' ? 'PAY_ONLINE' : 'CASH_AT_COUNTER',
      paymentStatus: pick.type === 'DINE_IN' ? 'PENDING' : 'COLLECT_ON_DELIVERY',
      orderStatus: 'PENDING',
      items: pick.items,
      subtotal,
      total: subtotal,
      estimatedPreparationMinutes: '5',
      createdAt: new Date().toISOString(),
      instructions: pick.notes,
      isDemo: true,
    };

    // Assert validation
    assertValidOrderSubmission(newOrder);

    const updated = [newOrder, ...orders];
    this.saveOrders(updated);
    this.notifyOrderListeners(newOrder);
    this.notifyShopListeners(shopId);
    await firestoreSync.saveOrder(newOrder);

    return newOrder;
  },

  async updateOrderStatus(orderId: string, status: OrderStatus): Promise<Order | null> {
    const orders = this.getStoredOrders();
    let index = orders.findIndex((o) => o.id === orderId);
    let orderToUpdate: Order;

    if (index === -1) {
      const mockOrder = !isSupabaseConfigured ? INITIAL_ORDERS.find((o) => o.id === orderId) : undefined;
      if (mockOrder) {
        orderToUpdate = { ...mockOrder };
        orders.unshift(orderToUpdate);
        index = 0;
      } else {
        const remote = await firestoreSync.getOrder(orderId);
        if (remote) {
          orderToUpdate = { ...remote };
          orders.unshift(orderToUpdate);
          index = 0;
        } else {
          return null;
        }
      }
    } else {
      orderToUpdate = orders[index];
    }

    // Enforce strict order fulfillment state machine transition
    const transitionCheck = validateOrderStateTransition(orderToUpdate.orderStatus, status);
    if (!transitionCheck.valid) {
      console.warn(`[OrderService] Illegal state transition blocked: ${transitionCheck.error}`);
      throw new Error(transitionCheck.error);
    }

    const order = { ...orderToUpdate, orderStatus: status, updatedAt: new Date().toISOString() };
    if (status === 'READY') {
      order.readyAt = new Date().toISOString();
    } else if (status === 'COMPLETED') {
      order.completedAt = new Date().toISOString();
    }

    orders[index] = order;
    this.saveOrders(orders);
    this.notifyOrderListeners(order);
    this.notifyShopListeners(order.shopId);
    firestoreSync.updateOrderStatus(orderId, status, {
      readyAt: order.readyAt,
      completedAt: order.completedAt,
    }).catch(() => {});

    return order;
  },

  subscribeToOrder(orderId: string, listener: (order: Order) => void): () => void {
    if (!ORDER_LISTENERS_MAP.has(orderId)) {
      ORDER_LISTENERS_MAP.set(orderId, new Set());
    }
    ORDER_LISTENERS_MAP.get(orderId)!.add(listener);

    return () => {
      const set = ORDER_LISTENERS_MAP.get(orderId);
      if (set) {
        set.delete(listener);
        if (set.size === 0) {
          ORDER_LISTENERS_MAP.delete(orderId);
        }
      }
    };
  },

  subscribeToShopOrders(shopId: string, listener: (orders: Order[]) => void): () => void {
    if (!SHOP_ORDER_LISTENERS.has(shopId)) {
      SHOP_ORDER_LISTENERS.set(shopId, new Set());
    }
    SHOP_ORDER_LISTENERS.get(shopId)!.add(listener);

    return () => {
      const set = SHOP_ORDER_LISTENERS.get(shopId);
      if (set) {
        set.delete(listener);
        if (set.size === 0) {
          SHOP_ORDER_LISTENERS.delete(shopId);
        }
      }
    };
  },

  notifyOrderListeners(order: Order): void {
    const listeners = ORDER_LISTENERS_MAP.get(order.id);
    if (listeners) {
      listeners.forEach((listener) => listener(order));
    }
  },

  async notifyShopListeners(shopId: string): Promise<void> {
    const listeners = SHOP_ORDER_LISTENERS.get(shopId);
    if (listeners) {
      const all = await this.getShopOrders(shopId);
      listeners.forEach((listener) => listener(all));
    }
  },

  onOrderCommitted(listener: (order: Order) => void): () => void {
    ORDER_COMMIT_LISTENERS.add(listener);
    return () => {
      ORDER_COMMIT_LISTENERS.delete(listener);
    };
  },

  notifyOrderCommitted(order: Order): void {
    ORDER_COMMIT_LISTENERS.forEach((listener) => {
      try {
        listener(order);
      } catch (err) {
        console.error('[orderService] Error in order commit listener:', err);
      }
    });
  },
};

