import { supabase, isSupabaseConfigured } from '../supabase';
import { Order } from '../types';
import { orderService } from './orderService';
import { firestoreSync } from './firestoreSyncService';

type OrderEventCallback = (order: Order) => void;
type OrdersListCallback = (orders: Order[]) => void;

interface SharedSubscription<T> {
  listeners: Set<(data: T) => void>;
  cleanup: () => void;
}

const MAX_BACKOFF_MS = 60000;

/**
 * Schedules adaptive polling with:
 *  - Visibility awareness (pauses while tab is hidden, refreshes immediately on resume)
 *  - Offline detection + exponential backoff when network/API errors occur
 *  - Slower fallback cadence when Supabase Realtime WebSocket is connected
 */
function createAdaptivePoller(
  task: () => Promise<void>,
  baseIntervalMs: number,
  isRealtimeHealthy: () => boolean
): () => void {
  let disposed = false;
  let timerId: ReturnType<typeof setTimeout> | null = null;
  let consecutiveFailures = 0;

  const clearTimer = () => {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
  };

  const getNextDelay = (): number => {
    const realtimeMultiplier = isRealtimeHealthy() ? 4 : 1;
    const base = baseIntervalMs * realtimeMultiplier;
    if (consecutiveFailures === 0) return base;
    return Math.min(MAX_BACKOFF_MS, base * Math.pow(2, Math.min(consecutiveFailures, 4)));
  };

  const scheduleNext = () => {
    if (disposed) return;
    clearTimer();
    timerId = setTimeout(runCycle, getNextDelay());
  };

  const runCycle = async () => {
    if (disposed) return;
    if (typeof document !== 'undefined' && document.hidden) {
      scheduleNext();
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      consecutiveFailures = Math.min(consecutiveFailures + 1, 4);
      scheduleNext();
      return;
    }

    try {
      await task();
      consecutiveFailures = 0;
    } catch {
      consecutiveFailures = Math.min(consecutiveFailures + 1, 4);
    } finally {
      scheduleNext();
    }
  };

  const handleVisibility = () => {
    if (!disposed && typeof document !== 'undefined' && !document.hidden) {
      clearTimer();
      runCycle();
    }
  };

  const handleOnline = () => {
    if (!disposed) {
      consecutiveFailures = 0;
      clearTimer();
      runCycle();
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibility);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleOnline);
  }

  scheduleNext();

  return () => {
    disposed = true;
    clearTimer();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibility);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handleOnline);
    }
  };
}

/**
 * Real-time event bus backed by Supabase Realtime (PostgreSQL postgres_changes)
 * with deduplicated shared subscriptions, adaptive backoff polling, and cross-tab storage sync.
 */
class OrderRealtimeService {
  private isConnected: boolean = true;
  private connectionListeners = new Set<(status: boolean) => void>();

  private shopChannels = new Map<string, SharedSubscription<Order[]>>();
  private orderChannels = new Map<string, SharedSubscription<Order>>();
  private customerChannels = new Map<string, SharedSubscription<Order[]>>();

  public subscribeToShop(shopId: string, onOrdersUpdate: OrdersListCallback): () => void {
    let shared = this.shopChannels.get(shopId);

    if (!shared) {
      const listeners = new Set<OrdersListCallback>();
      let realtimeSubscribed = false;

      const emit = (orders: Order[]) => {
        listeners.forEach((cb) => {
          try {
            cb(orders);
          } catch (err) {
            console.error('[OrderRealtime] Shop listener error:', err);
          }
        });
      };

      const unsubOrderService = orderService.subscribeToShopOrders(shopId, emit);

      const unsubSupabase = firestoreSync.subscribeToShopOrders(shopId, (cloudOrders) => {
        realtimeSubscribed = true;
        const current = orderService.getStoredOrders();
        const map = new Map<string, Order>();
        current.forEach((o) => map.set(o.id, o));
        cloudOrders.forEach((o) => {
          const prev = map.get(o.id);
          map.set(
            o.id,
            prev
              ? {
                  ...prev,
                  ...o,
                  items: o.items && o.items.length > 0 ? o.items : prev.items,
                  utrNumber: o.utrNumber || prev.utrNumber,
                }
              : o
          );
        });
        const merged = Array.from(map.values());
        merged.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        orderService.saveOrders(merged);
        orderService.getShopOrders(shopId).then(emit).catch(() => {});
      });

      const storageHandler = (e: StorageEvent) => {
        if (e.key === 'foodflow_customer_orders') {
          orderService.getShopOrders(shopId).then(emit).catch(() => {});
        }
      };
      if (typeof window !== 'undefined') {
        window.addEventListener('storage', storageHandler);
      }

      const stopPoller = createAdaptivePoller(
        async () => {
          const orders = await orderService.getShopOrders(shopId);
          emit(orders);
        },
        4000,
        () => isSupabaseConfigured && realtimeSubscribed && this.isConnected
      );

      shared = {
        listeners,
        cleanup: () => {
          unsubOrderService();
          unsubSupabase();
          stopPoller();
          if (typeof window !== 'undefined') {
            window.removeEventListener('storage', storageHandler);
          }
        },
      };
      this.shopChannels.set(shopId, shared);
    }

    shared.listeners.add(onOrdersUpdate);

    return () => {
      const entry = this.shopChannels.get(shopId);
      if (!entry) return;
      entry.listeners.delete(onOrdersUpdate);
      if (entry.listeners.size === 0) {
        entry.cleanup();
        this.shopChannels.delete(shopId);
      }
    };
  }

  public subscribeToShopOrders(shopId: string, onOrdersUpdate: OrdersListCallback): () => void {
    return this.subscribeToShop(shopId, onOrdersUpdate);
  }

  public subscribeToOrder(orderId: string, onOrderUpdate: OrderEventCallback): () => void {
    let shared = this.orderChannels.get(orderId);

    if (!shared) {
      const listeners = new Set<OrderEventCallback>();
      let realtimeSubscribed = false;

      const emit = (order: Order) => {
        listeners.forEach((cb) => {
          try {
            cb(order);
          } catch (err) {
            console.error('[OrderRealtime] Order listener error:', err);
          }
        });
      };

      const unsubLocal = orderService.subscribeToOrder(orderId, emit);
      const unsubSupabase = firestoreSync.subscribeToSingleOrder(orderId, (order) => {
        realtimeSubscribed = true;
        const current = orderService.getStoredOrders();
        const idx = current.findIndex((o) => o.id === order.id);
        let mergedOrder = order;
        if (idx !== -1) {
          mergedOrder = {
            ...current[idx],
            ...order,
            items: order.items && order.items.length > 0 ? order.items : current[idx].items,
            utrNumber: order.utrNumber || current[idx].utrNumber,
          };
          current[idx] = mergedOrder;
        } else {
          current.unshift(order);
        }
        orderService.saveOrders(current);
        emit(mergedOrder);
      });

      const storageHandler = (e: StorageEvent) => {
        if (e.key === 'foodflow_customer_orders') {
          orderService.getOrder(orderId).then((order) => {
            if (order) emit(order);
          }).catch(() => {});
        }
      };
      if (typeof window !== 'undefined') {
        window.addEventListener('storage', storageHandler);
      }

      const stopPoller = createAdaptivePoller(
        async () => {
          const order = await orderService.getOrder(orderId);
          if (order) emit(order);
        },
        3500,
        () => isSupabaseConfigured && realtimeSubscribed && this.isConnected
      );

      shared = {
        listeners,
        cleanup: () => {
          unsubLocal();
          unsubSupabase();
          stopPoller();
          if (typeof window !== 'undefined') {
            window.removeEventListener('storage', storageHandler);
          }
        },
      };
      this.orderChannels.set(orderId, shared);
    }

    shared.listeners.add(onOrderUpdate);

    return () => {
      const entry = this.orderChannels.get(orderId);
      if (!entry) return;
      entry.listeners.delete(onOrderUpdate);
      if (entry.listeners.size === 0) {
        entry.cleanup();
        this.orderChannels.delete(orderId);
      }
    };
  }

  public subscribeToCustomer(
    customerId: string | undefined,
    onOrdersUpdate: OrdersListCallback,
    customerPhone?: string
  ): () => void {
    const phoneDigits = String(customerPhone || '').replace(/\D/g, '').slice(-10);
    const channelKey = `${customerId || '__anonymous_customer__'}:${phoneDigits || 'no-phone'}`;
    let shared = this.customerChannels.get(channelKey);

    if (!shared) {
      const listeners = new Set<OrdersListCallback>();
      let realtimeSubscribed = false;

      const emit = (orders: Order[]) => {
        listeners.forEach((cb) => {
          try {
            cb(orders);
          } catch (err) {
            console.error('[OrderRealtime] Customer listener error:', err);
          }
        });
      };

      const refreshNow = async () => {
        const orders = await orderService.getCustomerOrders(customerId, customerPhone);
        emit(orders);
      };

      let realtimeChannel: ReturnType<typeof supabase.channel> | null = null;
      if (isSupabaseConfigured && customerId) {
        try {
          realtimeChannel = supabase
            .channel(`customer-orders-${customerId}-${Date.now()}`)
            .on(
              'postgres_changes',
              {
                event: '*',
                schema: 'public',
                table: 'orders',
                filter: `customer_id=eq.${customerId}`,
              },
              () => {
                refreshNow().catch(() => {});
              }
            )
            .subscribe((status) => {
              realtimeSubscribed = status === 'SUBSCRIBED';
            });
        } catch {
          realtimeSubscribed = false;
        }
      }

      const unsubCommitted = orderService.onOrderCommitted(() => {
        refreshNow().catch(() => {});
      });

      const storageHandler = (e: StorageEvent) => {
        if (e.key === 'foodflow_customer_orders') {
          refreshNow().catch(() => {});
        }
      };
      if (typeof window !== 'undefined') {
        window.addEventListener('storage', storageHandler);
      }

      // Immediate initial fetch
      refreshNow().catch(() => {});

      const stopPoller = createAdaptivePoller(
        refreshNow,
        6000,
        () => isSupabaseConfigured && realtimeSubscribed && this.isConnected
      );

      shared = {
        listeners,
        cleanup: () => {
          unsubCommitted();
          stopPoller();
          if (realtimeChannel) {
            try {
              supabase.removeChannel(realtimeChannel);
            } catch {
              // ignore
            }
          }
          if (typeof window !== 'undefined') {
            window.removeEventListener('storage', storageHandler);
          }
        },
      };
      this.customerChannels.set(channelKey, shared);
    }

    shared.listeners.add(onOrdersUpdate);

    return () => {
      const entry = this.customerChannels.get(channelKey);
      if (!entry) return;
      entry.listeners.delete(onOrdersUpdate);
      if (entry.listeners.size === 0) {
        entry.cleanup();
        this.customerChannels.delete(channelKey);
      }
    };
  }

  public setConnectionStatus(online: boolean): void {
    this.isConnected = online;
    this.connectionListeners.forEach((fn) => fn(online));
  }

  public getConnectionStatus(): boolean {
    return this.isConnected;
  }

  public onConnectionChange(listener: (status: boolean) => void): () => void {
    this.connectionListeners.add(listener);
    return () => this.connectionListeners.delete(listener);
  }

  public async simulateIncomingOrder(shopId: string = 'sharma-vada-pav'): Promise<Order> {
    return orderService.simulateIncomingOrder(shopId);
  }
}

export const orderRealtimeService = new OrderRealtimeService();
