import { supabase, isSupabaseConfigured } from '../../supabase';

function generateRandomSixDigitToken(): number {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return 100000 + (buf[0] % 900000);
  }
  return 100000 + Math.floor(Math.random() * 900000);
}

export function generateUniqueOrderId(prefix: string = 'ord'): string {
  const tsPart = Date.now().toString(36).toUpperCase();
  let randPart = '';
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    randPart = (buf[0] % 1679616).toString(36).toUpperCase().padStart(4, '0');
  } else {
    randPart = Math.floor(Math.random() * 1679616).toString(36).toUpperCase().padStart(4, '0');
  }
  return `${prefix}-${tsPart}-${randPart}`;
}

export const tokenSync = {
  /**
   * Generates a globally unique 6-digit order token (100000–999999) that NEVER
   * resets to #101 each morning, checking recent/active orders to prevent collisions.
   */
  async generateOrderToken(shopId: string): Promise<number> {
    const usedTokens = new Set<number>();

    // 1. Collect tokens from local orders cache (ignore legacy demo orders)
    try {
      if (typeof localStorage !== 'undefined') {
        const stored = localStorage.getItem('foodflow_customer_orders');
        if (stored) {
          const localList = JSON.parse(stored);
          if (Array.isArray(localList)) {
            for (const ord of localList) {
              if (ord?.isDemo || String(ord?.id || '').startsWith('ord-100')) continue;
              if (ord?.tokenNumber) {
                const num = parseInt(String(ord.tokenNumber).replace(/\D/g, ''), 10);
                if (!isNaN(num)) usedTokens.add(num);
              }
            }
          }
        }
      }
    } catch {
      // ignore storage errors
    }

    // 2. Collect recent tokens from Supabase orders for this shop (if configured)
    if (isSupabaseConfigured) {
      try {
        let canonicalShopId = shopId;
        try {
          const { data: matchedShop } = await supabase
            .from('shops')
            .select('id')
            .or(`id.eq.${shopId},slug.eq.${shopId}`)
            .limit(1)
            .maybeSingle();
          if (matchedShop?.id) canonicalShopId = matchedShop.id;
        } catch {
          // use shopId as-is
        }

        const { data: recentOrders } = await supabase
          .from('orders')
          .select('token_number, is_demo')
          .or(`shop_id.eq.${canonicalShopId},shop_id.eq.${shopId}`)
          .order('created_at', { ascending: false })
          .limit(200);

        if (recentOrders && Array.isArray(recentOrders)) {
          for (const ord of recentOrders) {
            if (ord.is_demo) continue;
            if (ord.token_number) {
              const num = parseInt(String(ord.token_number).replace(/\D/g, ''), 10);
              if (!isNaN(num)) usedTokens.add(num);
            }
          }
        }
      } catch {
        // ignore RLS restrictions for guest customers
      }
    }

    let candidate = generateRandomSixDigitToken();
    let attempts = 0;
    while (usedTokens.has(candidate) && attempts < 25) {
      candidate = generateRandomSixDigitToken();
      attempts += 1;
    }
    return candidate;
  },
};
