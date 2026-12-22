/**
 * supabaseSyncService (legacy name: firestoreSyncService)
 *
 * Modular facade composing focused domain sync modules:
 *  - shopSync (shops, categories, initialization, realtime shop list)
 *  - menuSync (menu items CRUD)
 *  - orderSync (orders CRUD, reviews, realtime order updates)
 *  - paymentSync (payment records, UTR anti-replay checks)
 *  - tokenSync (atomic daily counter token generation)
 *  - notificationSync (notifications CRUD & realtime)
 *  - userSync (user profile CRUD)
 *
 * All existing public exports are preserved so downstream imports continue working without change.
 */
import {
  BusinessNotification,
  DatabaseUser,
  MenuItem,
  Order,
  OrderStatus,
  PaymentRecord,
  PaymentStatus,
  Shop,
  ShopCategory,
} from '../types';
import {
  MOCK_SHOP_IDS,
  isFakeOrDefaultMenuItem,
  isShopSuspendedOrKycPending,
  notifyDatabaseOrderCommitted,
  onDatabaseOrderCommitted,
  subscribeSyncState,
  type OrderCommitListener,
  type SyncListener,
} from './sync/syncState';
import {
  generateDefaultShopMenu,
  normalizeMenuItemDoc,
  normalizeOrderDoc,
  normalizeShopDoc,
} from './sync/normalizers';
import { userSync } from './sync/userSync';
import { shopSync } from './sync/shopSync';
import { menuSync } from './sync/menuSync';
import { orderSync } from './sync/orderSync';
import { paymentSync } from './sync/paymentSync';
import { tokenSync } from './sync/tokenSync';
import { notificationSync } from './sync/notificationSync';

export {
  MOCK_SHOP_IDS,
  isFakeOrDefaultMenuItem,
  isShopSuspendedOrKycPending,
  notifyDatabaseOrderCommitted,
  onDatabaseOrderCommitted,
  generateDefaultShopMenu,
  normalizeMenuItemDoc,
  normalizeOrderDoc,
  normalizeShopDoc,
  userSync,
  shopSync,
  menuSync,
  orderSync,
  paymentSync,
  tokenSync,
  notificationSync,
};

export type { OrderCommitListener, SyncListener };

class SupabaseSyncService {
  public invalidateShopsCache(): void {
    shopSync.invalidateShopsCache();
  }

  public subscribeSyncState(listener: SyncListener): () => void {
    return subscribeSyncState(listener);
  }

  public initializeDatabase(): Promise<void> {
    return shopSync.initializeDatabase();
  }

  // Users
  public createUser(user: DatabaseUser): Promise<void> {
    return userSync.createUser(user);
  }
  public getUser(userId: string): Promise<DatabaseUser | null> {
    return userSync.getUser(userId);
  }
  public updateUser(userId: string, updates: Partial<DatabaseUser>): Promise<void> {
    return userSync.updateUser(userId, updates);
  }
  public deleteUser(userId: string): Promise<void> {
    return userSync.deleteUser(userId);
  }

  // Shops & Categories
  public createShop(shop: Shop): Promise<void> {
    return shopSync.createShop(shop);
  }
  public saveShop(shop: Shop): Promise<void> {
    return shopSync.saveShop(shop);
  }
  public getShop(shopIdOrSlug: string): Promise<Shop | null> {
    return shopSync.getShop(shopIdOrSlug);
  }
  public deleteShop(shopId: string): Promise<boolean> {
    return shopSync.deleteShop(shopId);
  }
  public getShops(isRealUser?: boolean): Promise<Shop[]> {
    return shopSync.getShops(isRealUser);
  }
  public updateShop(shopId: string, updates: Partial<Shop>): Promise<void> {
    return shopSync.updateShop(shopId, updates);
  }
  public subscribeToShopList(onChange: (shops: Shop[]) => void): () => void {
    return shopSync.subscribeToShopList(onChange);
  }
  public createCategory(category: ShopCategory): Promise<void> {
    return shopSync.createCategory(category);
  }
  public getCategories(): Promise<ShopCategory[]> {
    return shopSync.getCategories();
  }
  public updateCategory(categoryId: string, updates: Partial<ShopCategory>): Promise<void> {
    return shopSync.updateCategory(categoryId, updates);
  }
  public deleteCategory(categoryId: string): Promise<void> {
    return shopSync.deleteCategory(categoryId);
  }

  // Menu Items
  public createMenuItem(item: MenuItem): Promise<void> {
    return menuSync.createMenuItem(item);
  }
  public getMenuItems(shopId?: string, slug?: string): Promise<MenuItem[]> {
    return menuSync.getMenuItems(shopId, slug);
  }
  public getMenuItemsByShop(shopId: string, slug?: string): Promise<MenuItem[]> {
    return menuSync.getMenuItemsByShop(shopId, slug);
  }
  public updateMenuItem(itemId: string, updates: Partial<MenuItem>): Promise<void> {
    return menuSync.updateMenuItem(itemId, updates);
  }
  public deleteMenuItem(itemId: string): Promise<void> {
    return menuSync.deleteMenuItem(itemId);
  }

  // Orders & Reviews
  public saveOrder(order: Order): Promise<void> {
    return orderSync.saveOrder(order);
  }
  public getOrder(orderId: string): Promise<Order | null> {
    return orderSync.getOrder(orderId);
  }
  public getOrdersByShop(shopId: string): Promise<Order[]> {
    return orderSync.getOrdersByShop(shopId);
  }
  public getOrdersByCustomer(customerId: string, limit: number = 50, customerPhone?: string): Promise<Order[]> {
    return orderSync.getOrdersByCustomer(customerId, limit, customerPhone);
  }
  public updateOrderStatus(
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
    return orderSync.updateOrderStatus(orderId, status, details, changedBy, note);
  }
  public saveOrderReview(
    orderId: string,
    rating: number,
    reviewText: string,
    feedbackTags: string[] = []
  ): Promise<void> {
    return orderSync.saveOrderReview(orderId, rating, reviewText, feedbackTags);
  }
  public subscribeToShopOrders(shopId: string, onUpdate: (orders: Order[]) => void): () => void {
    return orderSync.subscribeToShopOrders(shopId, onUpdate);
  }
  public subscribeToSingleOrder(orderId: string, onUpdate: (order: Order) => void): () => void {
    return orderSync.subscribeToSingleOrder(orderId, onUpdate);
  }

  // Payments & UTR
  public updateOrderPaymentStatus(
    orderId: string,
    paymentStatus: 'PAID' | 'FAILED' | 'PENDING',
    utrNumber?: string
  ): Promise<void> {
    return paymentSync.updateOrderPaymentStatus(orderId, paymentStatus, utrNumber);
  }
  public isUtrAlreadyUsed(utrNumber: string, excludeOrderId?: string): Promise<boolean> {
    return paymentSync.isUtrAlreadyUsed(utrNumber, excludeOrderId);
  }
  public getPaymentForOrder(orderId: string): Promise<PaymentRecord | null> {
    return paymentSync.getPaymentForOrder(orderId);
  }
  public savePaymentRecord(payment: Partial<PaymentRecord> & { orderId: string }): Promise<void> {
    return paymentSync.savePaymentRecord(payment);
  }

  // Notifications
  public createNotification(notif: BusinessNotification): Promise<void> {
    return notificationSync.createNotification(notif);
  }
  public getNotificationsByShop(shopId: string): Promise<BusinessNotification[]> {
    return notificationSync.getNotificationsByShop(shopId);
  }
  public subscribeToShopNotifications(
    shopId: string,
    onUpdate: (notifs: BusinessNotification[]) => void
  ): () => void {
    return notificationSync.subscribeToShopNotifications(shopId, onUpdate);
  }

  // Daily Token Counter
  public generateOrderToken(shopId: string): Promise<number> {
    return tokenSync.generateOrderToken(shopId);
  }
}

export const firestoreSync = new SupabaseSyncService();
export const supabaseSync = firestoreSync;
