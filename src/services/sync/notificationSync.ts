import { supabase, isSupabaseConfigured } from '../../supabase';
import { BusinessNotification } from '../../types';
import { endSync, startSync } from './syncState';

const NOTIFICATION_COLUMNS = 'id, shop_id, title, message, type, token_number, order_id, amount, is_read, created_at';

export const notificationSync = {
  async createNotification(notif: BusinessNotification): Promise<void> {
    if (!isSupabaseConfigured) return;
    startSync();
    try {
      await supabase.from('notifications').insert({
        id: notif.id,
        shop_id: notif.shopId,
        title: notif.title,
        message: notif.message,
        type: notif.type,
        token_number: notif.tokenNumber,
        amount: notif.amount,
        is_read: notif.isRead,
        order_id: notif.orderId,
        created_at: notif.createdAt || new Date().toISOString(),
      });
    } catch (err) {
      console.warn('[Supabase] Error creating notification:', err);
    } finally {
      endSync();
    }
  },

  async getNotificationsByShop(shopId: string): Promise<BusinessNotification[]> {
    if (!isSupabaseConfigured) return [];
    startSync();
    try {
      const { data, error } = await supabase
        .from('notifications')
        .select(NOTIFICATION_COLUMNS)
        .eq('shop_id', shopId)
        .order('created_at', { ascending: false })
        .limit(50);

      if (!error && data) {
        return data.map((d: any) => ({
          id: d.id,
          shopId: d.shop_id,
          title: d.title,
          message: d.message,
          type: d.type,
          tokenNumber: d.token_number,
          orderId: d.order_id,
          amount: d.amount ? Number(d.amount) : undefined,
          isRead: Boolean(d.is_read),
          createdAt: d.created_at,
        }));
      }
      return [];
    } catch (err) {
      console.warn('[Supabase] Error getting notifications by shop:', err);
      return [];
    } finally {
      endSync();
    }
  },

  subscribeToShopNotifications(
    shopId: string,
    onUpdate: (notifs: BusinessNotification[]) => void
  ): () => void {
    if (!isSupabaseConfigured) return () => {};
    const channelName = `shop-notifs-${shopId}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const channel = supabase.channel(channelName);
    try {
      channel.on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'notifications',
          filter: `shop_id=eq.${shopId}`,
        },
        async () => {
          const fresh = await this.getNotificationsByShop(shopId);
          onUpdate(fresh);
        }
      );
      channel.subscribe((status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn(`[Supabase] Realtime notifications unavailable for ${shopId}: ${status}`);
        }
      });
    } catch (err) {
      console.warn('[Supabase] Could not subscribe to notifications realtime:', err);
    }

    return () => {
      supabase.removeChannel(channel);
    };
  },
};
