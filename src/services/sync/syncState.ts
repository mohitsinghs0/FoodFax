import { Order } from '../../types';

export type SyncListener = (isSyncing: boolean) => void;
export type OrderCommitListener = (order: Order) => void;

const syncListeners = new Set<SyncListener>();
const orderCommitListeners = new Set<OrderCommitListener>();
let activeSyncCount = 0;

export function startSync(): void {
  activeSyncCount++;
  syncListeners.forEach((fn) => {
    try {
      fn(true);
    } catch {
      // ignore listener errors
    }
  });
}

export function endSync(): void {
  activeSyncCount = Math.max(0, activeSyncCount - 1);
  if (activeSyncCount === 0) {
    syncListeners.forEach((fn) => {
      try {
        fn(false);
      } catch {
        // ignore listener errors
      }
    });
  }
}

export function subscribeSyncState(listener: SyncListener): () => void {
  syncListeners.add(listener);
  listener(activeSyncCount > 0);
  return () => {
    syncListeners.delete(listener);
  };
}

export const onDatabaseOrderCommitted = (listener: OrderCommitListener): (() => void) => {
  orderCommitListeners.add(listener);
  return () => {
    orderCommitListeners.delete(listener);
  };
};

export const notifyDatabaseOrderCommitted = (order: Order): void => {
  orderCommitListeners.forEach((listener) => {
    try {
      listener(order);
    } catch (err) {
      console.error('[SupabaseSync] Error in order commit listener:', err);
    }
  });
};

export const MOCK_SHOP_IDS = new Set<string>([
  'sharma-vada-pav',
  'college-canteen',
  'mumbai-snacks-corner',
  'tapri-tea-house',
  'sandwich-station',
  'fresh-juice-point',
  'punjabi-kulcha-point',
  'pune-vada-pav',
  'delhi-chaat-hub',
  'ahmedabad-farsan-stall',
  'bengaluru-filter-coffee',
  'bangalore-tiffin',
]);

/**
 * Checks whether a shop is explicitly suspended, inactive, blocked, or rejected.
 */
export function isShopSuspendedOrKycPending(shop: any): boolean {
  if (!shop) return false;

  if (shop.isSuspended === true || shop.is_suspended === true) {
    return true;
  }

  if (shop.isActive === false || shop.is_active === false) {
    return true;
  }

  const status = String(shop.status || shop.shop_status || '').toLowerCase().trim();
  if (['suspended', 'inactive', 'blocked', 'rejected'].includes(status)) {
    return true;
  }

  const kycStatus = String(shop.kycStatus || shop.kyc_status || '').toLowerCase().trim();
  if (['rejected', 'suspended', 'blocked'].includes(kycStatus)) {
    return true;
  }

  return false;
}

export function isFakeOrDefaultMenuItem(item: any): boolean {
  if (!item || !item.id) return true;
  if (item.isDemo === true || item.is_demo === true) return true;
  return false;
}
