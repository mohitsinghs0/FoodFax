import { supabase, isSupabaseConfigured } from '../supabase';
import { ShopOffer } from '../types';
import { isOfferCurrentlyValid } from '../utils/cartOffers';

const OFFER_COLUMNS = [
  'id',
  'shop_id',
  'offer_type',
  'title',
  'subtitle',
  'coupon_code',
  'min_order_amount',
  'discount_value',
  'max_discount_cap',
  'badge_label',
  'is_active',
  'starts_at',
  'ends_at',
].join(', ');

const OFFERS_CACHE_TTL_MS = 2 * 60 * 1000;
const offersCache = new Map<string, { data: ShopOffer[]; timestamp: number }>();

function normalizeShopOfferRow(row: any): ShopOffer {
  return {
    id: String(row.id),
    shopId: String(row.shop_id || row.shopId),
    offerType: row.offer_type || row.offerType || 'FLAT_OFF',
    title: String(row.title || '').trim(),
    subtitle: row.subtitle ? String(row.subtitle) : undefined,
    couponCode: row.coupon_code ? String(row.coupon_code).trim().toUpperCase() : undefined,
    minOrderAmount: Number(row.min_order_amount ?? row.minOrderAmount ?? 0),
    discountValue: Number(row.discount_value ?? row.discountValue ?? 0),
    maxDiscountCap:
      row.max_discount_cap !== null && row.max_discount_cap !== undefined
        ? Number(row.max_discount_cap)
        : undefined,
    badgeLabel: row.badge_label ? String(row.badge_label) : undefined,
    isActive: row.is_active !== false,
    startsAt: row.starts_at || undefined,
    endsAt: row.ends_at || undefined,
  };
}

export const offerService = {
  clearCache(shopId?: string): void {
    if (shopId) {
      offersCache.delete(shopId.toLowerCase());
    } else {
      offersCache.clear();
    }
  },

  /**
   * Fetches strictly real, active offers from Supabase `public.shop_offers`.
   * Gracefully returns [] if the table has not been migrated yet or has no active offers
   * (zero fake/placeholder offers are ever synthesized).
   */
  async getShopOffers(shopId: string, forceRefresh = false): Promise<ShopOffer[]> {
    const cleanShopId = String(shopId || '').trim();
    if (!cleanShopId || !isSupabaseConfigured) return [];

    const cacheKey = cleanShopId.toLowerCase();
    const cached = offersCache.get(cacheKey);
    if (!forceRefresh && cached && Date.now() - cached.timestamp < OFFERS_CACHE_TTL_MS) {
      return cached.data.filter((o) => isOfferCurrentlyValid(o));
    }

    try {
      const { data, error } = await supabase
        .from('shop_offers')
        .select(OFFER_COLUMNS)
        .eq('shop_id', cleanShopId)
        .eq('is_active', true)
        .order('min_order_amount', { ascending: true })
        .limit(50);

      if (error || !Array.isArray(data)) {
        return [];
      }

      const offers = data
        .map(normalizeShopOfferRow)
        .filter((o) => o.title && isOfferCurrentlyValid(o));

      offersCache.set(cacheKey, { data: offers, timestamp: Date.now() });
      return offers;
    } catch {
      return [];
    }
  },
};
