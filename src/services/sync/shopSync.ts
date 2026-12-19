import { supabase, isSupabaseConfigured } from '../../supabase';
import { Order, Shop, ShopCategory } from '../../types';
import { MOCK_CATEGORIES, MOCK_SHOPS } from '../../data/mockData';
import { normalizeShopDoc, SHOP_PUBLIC_COLUMNS } from './normalizers';
import { endSync, isShopSuspendedOrKycPending, MOCK_SHOP_IDS, startSync } from './syncState';

const SHOPS_CACHE_TTL_MS = 25000;
const CATEGORIES_CACHE_TTL_MS = 120000;
const CATEGORY_COLUMNS = 'id, name, icon_name, description, display_order, is_active';

let isInitialized = false;
let cachedShops: Shop[] | null = null;
let lastShopsFetchTime = 0;
let shopsInflightPromise: Promise<Shop[]> | null = null;

let cachedCategories: ShopCategory[] | null = null;
let lastCategoriesFetchTime = 0;

function matchShopByIdentifier(s: Shop, cleanLower: string, cleanAlpha: string): boolean {
  if (!s) return false;
  const sId = (s.id || '').toLowerCase().trim();
  const sSlug = (s.slug || '').toLowerCase().trim();
  const sName = (s.name || '').toLowerCase().trim();
  if (sId === cleanLower || sSlug === cleanLower || sName === cleanLower) return true;
  if (cleanAlpha) {
    if (
      sId.replace(/[^a-z0-9]/g, '') === cleanAlpha ||
      sSlug.replace(/[^a-z0-9]/g, '') === cleanAlpha ||
      sName.replace(/[^a-z0-9]/g, '') === cleanAlpha
    ) {
      return true;
    }
  }
  return false;
}

export const shopSync = {
  getCachedShopsSnapshot(): Shop[] | null {
    return cachedShops;
  },

  isShopsCacheFresh(): boolean {
    return Boolean(cachedShops && Date.now() - lastShopsFetchTime < SHOPS_CACHE_TTL_MS);
  },

  invalidateShopsCache(): void {
    cachedShops = null;
    lastShopsFetchTime = 0;
  },

  async initializeDatabase(): Promise<void> {
    if (isInitialized || !isSupabaseConfigured) return;
    if (typeof window !== 'undefined' && sessionStorage.getItem('foodflow_db_initialized')) {
      isInitialized = true;
      return;
    }
    isInitialized = true;
    startSync();

    try {
      const { data: existingCats, error } = await supabase
        .from('categories')
        .select('id')
        .limit(1);

      // Only seed default categories if authenticated or permissive dev stack allows it
      if (!error && (!existingCats || existingCats.length === 0)) {
        const { data: { session } } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
        if (session?.user) {
          for (const cat of MOCK_CATEGORIES) {
            await supabase.from('categories').upsert({
              id: cat.id,
              name: cat.name,
              icon_name: cat.iconName,
              description: cat.description,
              is_active: true,
            });
          }
        }
      }
      if (typeof window !== 'undefined') {
        sessionStorage.setItem('foodflow_db_initialized', 'true');
      }
    } catch (err) {
      console.warn('[Supabase] Initialization note:', err);
    } finally {
      endSync();
    }
  },

  async createShop(shop: Shop): Promise<void> {
    startSync();
    try {
      const dbShop = {
        id: shop.id,
        owner_id: shop.ownerId,
        name: shop.name,
        slug: shop.slug || shop.id,
        stall_type: shop.stallType,
        tagline: shop.tagline,
        description: shop.description,
        image: shop.image,
        banner_image: shop.bannerImage || shop.image,
        phone: shop.phone || shop.contactPhone,
        contact_phone: shop.contactPhone || shop.phone,
        address: shop.address || shop.location?.address,
        area: shop.area,
        city: shop.city,
        state: shop.state,
        pincode: shop.pincode,
        latitude: shop.latitude || shop.location?.latitude,
        longitude: shop.longitude || shop.location?.longitude,
        upi_id: shop.upiId,
        opening_time: shop.openingTime,
        closing_time: shop.closingTime,
        opening_hours: shop.openingHours,
        is_open: shop.isOpen,
        is_pure_veg: shop.isPureVeg,
        rating: shop.rating,
        total_reviews: shop.totalReviews,
        preparation_time_minutes: shop.preparationTimeMinutes,
        featured_item: shop.featuredItem,
        is_rush_hour: shop.isRushHour,
        table_service_available: shop.tableServiceAvailable,
        categories: shop.categories,
        is_demo: shop.isDemo || false,
        is_online_payment_enabled: shop.isOnlinePaymentEnabled !== false,
        merchant_provider: shop.merchantProvider || 'bharatpe',
        updated_at: new Date().toISOString(),
      };

      await supabase.from('shops').upsert(dbShop);
      this.invalidateShopsCache();
    } catch (err) {
      console.warn('[Supabase] Error creating shop:', err);
    } finally {
      endSync();
    }
  },

  async saveShop(shop: Shop): Promise<void> {
    return this.createShop(shop);
  },

  async getShop(shopIdOrSlug: string): Promise<Shop | null> {
    if (!shopIdOrSlug) return null;
    const clean = decodeURIComponent(String(shopIdOrSlug)).trim().replace(/^\/shop\//, '').replace(/\/$/, '');
    const cleanLower = clean.toLowerCase();
    const cleanAlpha = cleanLower.replace(/[^a-z0-9]/g, '');

    // 1. Instant check in memory cache (0ms)
    if (cachedShops && cachedShops.length > 0) {
      const cachedMatch = cachedShops.find((s) => matchShopByIdentifier(s, cleanLower, cleanAlpha));
      if (cachedMatch) return cachedMatch;
    }

    if (!isSupabaseConfigured) return null;

    startSync();
    try {
      // 2. Targeted single-row query first (avoids scanning whole shops table)
      const { data: directRow, error: directErr } = await supabase
        .from('shops')
        .select(SHOP_PUBLIC_COLUMNS)
        .or(`id.eq.${clean},slug.eq.${clean}`)
        .limit(1)
        .maybeSingle();

      if (!directErr && directRow) {
        const normalized = normalizeShopDoc(directRow);
        if (!normalized.isDemo && !MOCK_SHOP_IDS.has(normalized.id) && !isShopSuspendedOrKycPending(normalized)) {
          return normalized;
        }
      }

      // 3. Fallback to cached/bounded getShops list for case-insensitive/alphanumeric matching
      const allShops = await this.getShops();
      const matchedFromAll = allShops.find((s) => matchShopByIdentifier(s, cleanLower, cleanAlpha));
      return matchedFromAll || null;
    } catch (err) {
      console.warn('[Supabase] Error getting shop:', err);
      return null;
    } finally {
      endSync();
    }
  },

  async deleteShop(shopId: string): Promise<boolean> {
    if (!shopId) return false;
    startSync();
    try {
      if (isSupabaseConfigured) {
        await Promise.allSettled([
          supabase.from('orders').delete().eq('shop_id', shopId),
          supabase.from('menu_items').delete().eq('shop_id', shopId),
          supabase.from('categories').delete().eq('shop_id', shopId),
        ]);
        const { error } = await supabase.from('shops').delete().eq('id', shopId);
        if (error) {
          console.warn('[Supabase] Delete shop error:', error);
        }
      }
      try {
        const storedOrdersRaw = localStorage.getItem('foodflow_customer_orders');
        if (storedOrdersRaw) {
          const parsedOrders = JSON.parse(storedOrdersRaw);
          if (Array.isArray(parsedOrders)) {
            const targetLower = shopId.trim().toLowerCase();
            const filtered = parsedOrders.filter(
              (o: Order) => String(o?.shopId || '').trim().toLowerCase() !== targetLower
            );
            localStorage.setItem('foodflow_customer_orders', JSON.stringify(filtered));
          }
        }
      } catch {
        // ignore localStorage errors
      }
      this.invalidateShopsCache();
      return true;
    } catch (err) {
      console.warn('[Supabase] Exception in deleteShop:', err);
      return false;
    } finally {
      endSync();
    }
  },

  async getShops(_isRealUser?: boolean): Promise<Shop[]> {
    const deletedRaw = typeof window !== 'undefined' ? localStorage.getItem('foodflow_deleted_shops') : null;
    const deletedSet = new Set<string>(deletedRaw ? JSON.parse(deletedRaw) : []);

    if (!isSupabaseConfigured) {
      try {
        const stored = localStorage.getItem('foodflow_registered_shops');
        if (stored) {
          const list = JSON.parse(stored);
          if (Array.isArray(list) && list.length > 0) {
            const clean = list.filter((s: Shop) => !s.isDemo && !MOCK_SHOP_IDS.has(s.id) && !deletedSet.has(s.id));
            if (clean.length > 0) return clean;
          }
        }
      } catch {
        // ignore
      }
      return MOCK_SHOPS.filter((s) => !deletedSet.has(s.id) && !isShopSuspendedOrKycPending(s));
    }

    const now = Date.now();
    if (cachedShops && now - lastShopsFetchTime < SHOPS_CACHE_TTL_MS) {
      return cachedShops;
    }

    if (shopsInflightPromise) {
      return shopsInflightPromise;
    }

    shopsInflightPromise = (async () => {
      startSync();
      try {
        const { data: remoteShops, error } = await supabase
          .from('shops')
          .select(SHOP_PUBLIC_COLUMNS)
          .eq('is_active', true)
          .limit(100);

        if (!error && Array.isArray(remoteShops)) {
          const liveShops = remoteShops
            .map((d) => normalizeShopDoc(d))
            .filter(
              (s) =>
                !s.isDemo &&
                !MOCK_SHOP_IDS.has(s.id) &&
                !MOCK_SHOP_IDS.has(s.slug) &&
                !deletedSet.has(s.id) &&
                !isShopSuspendedOrKycPending(s)
            );

          cachedShops = liveShops;
          lastShopsFetchTime = Date.now();

          try {
            localStorage.setItem('foodflow_shops', JSON.stringify(liveShops));
            localStorage.setItem('foodflow_shops_list', JSON.stringify(liveShops));
            localStorage.removeItem('foodflow_registered_shops');
          } catch {
            // ignore
          }

          return liveShops;
        }

        if (cachedShops) return cachedShops;
        return [];
      } catch (err) {
        console.warn('[Supabase] Error getting shops:', err);
        if (cachedShops) return cachedShops;
        return [];
      } finally {
        shopsInflightPromise = null;
        endSync();
      }
    })();

    return shopsInflightPromise;
  },

  async updateShop(shopId: string, updates: Partial<Shop>): Promise<void> {
    startSync();
    try {
      const dbUpdates: Record<string, any> = {
        updated_at: new Date().toISOString(),
      };
      if (updates.name !== undefined) dbUpdates.name = updates.name;
      if (updates.tagline !== undefined) dbUpdates.tagline = updates.tagline;
      if (updates.description !== undefined) dbUpdates.description = updates.description;
      if (updates.isOpen !== undefined) dbUpdates.is_open = updates.isOpen;
      if (updates.isRushHour !== undefined) dbUpdates.is_rush_hour = updates.isRushHour;
      if (updates.rating !== undefined) dbUpdates.rating = updates.rating;
      if (updates.totalReviews !== undefined) dbUpdates.total_reviews = updates.totalReviews;
      if (updates.image !== undefined) dbUpdates.image = updates.image;
      if (updates.bannerImage !== undefined) dbUpdates.banner_image = updates.bannerImage;
      if (updates.contactPhone !== undefined) dbUpdates.contact_phone = updates.contactPhone;
      if (updates.phone !== undefined) dbUpdates.phone = updates.phone;
      if (updates.openingHours !== undefined) dbUpdates.opening_hours = updates.openingHours;

      await supabase.from('shops').update(dbUpdates).eq('id', shopId);
      this.invalidateShopsCache();
    } catch (err) {
      console.warn('[Supabase] Error updating shop:', err);
    } finally {
      endSync();
    }
  },

  subscribeToShopList(onChange: (shops: Shop[]) => void): () => void {
    if (!isSupabaseConfigured) {
      return () => {};
    }
    try {
      const channel = supabase
        .channel(`realtime_shops_list_${Date.now()}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'shops' },
          async () => {
            this.invalidateShopsCache();
            const liveShops = await this.getShops(true);
            onChange(liveShops);
          }
        )
        .subscribe();

      return () => {
        try {
          supabase.removeChannel(channel);
        } catch {
          // ignore
        }
      };
    } catch (err) {
      console.warn('[Supabase] Could not subscribe to shops list realtime:', err);
      return () => {};
    }
  },

  async createCategory(category: ShopCategory): Promise<void> {
    startSync();
    try {
      await supabase.from('categories').upsert({
        id: category.id,
        name: category.name,
        icon_name: category.iconName,
        description: category.description,
        is_active: true,
      });
      cachedCategories = null;
    } catch (err) {
      console.warn('[Supabase] Error creating category:', err);
    } finally {
      endSync();
    }
  },

  async getCategories(): Promise<ShopCategory[]> {
    const now = Date.now();
    if (cachedCategories && now - lastCategoriesFetchTime < CATEGORIES_CACHE_TTL_MS) {
      return cachedCategories;
    }

    if (!isSupabaseConfigured) {
      return MOCK_CATEGORIES;
    }

    startSync();
    try {
      const query = supabase
        .from('categories')
        .select(CATEGORY_COLUMNS)
        .eq('is_active', true)
        .order('display_order', { ascending: true })
        .limit(50);

      const timeoutPromise = new Promise<{ data: any; error: any }>((resolve) =>
        setTimeout(() => resolve({ data: null, error: new Error('Categories timed out') }), 3500)
      );

      const { data, error } = await Promise.race([query, timeoutPromise]);

      if (!error && Array.isArray(data)) {
        const cats = data.map((d: any) => ({
          id: d.id,
          name: d.name,
          iconName: d.icon_name || 'Utensils',
          description: d.description,
        }));
        cachedCategories = cats;
        lastCategoriesFetchTime = Date.now();
        return cats;
      }
      return cachedCategories || [];
    } catch (err) {
      console.warn('[Supabase] Error getting categories:', err);
      return cachedCategories || [];
    } finally {
      endSync();
    }
  },

  async updateCategory(categoryId: string, updates: Partial<ShopCategory>): Promise<void> {
    startSync();
    try {
      const dbUpdates: Record<string, any> = {};
      if (updates.name !== undefined) dbUpdates.name = updates.name;
      if (updates.iconName !== undefined) dbUpdates.icon_name = updates.iconName;
      if (updates.description !== undefined) dbUpdates.description = updates.description;

      await supabase.from('categories').update(dbUpdates).eq('id', categoryId);
      cachedCategories = null;
    } catch (err) {
      console.warn('[Supabase] Error updating category:', err);
    } finally {
      endSync();
    }
  },

  async deleteCategory(categoryId: string): Promise<void> {
    startSync();
    try {
      await supabase.from('categories').delete().eq('id', categoryId);
      cachedCategories = null;
    } catch (err) {
      console.warn('[Supabase] Error deleting category:', err);
    } finally {
      endSync();
    }
  },
};
