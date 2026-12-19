import { supabase, isSupabaseConfigured } from '../../supabase';
import { MenuItem, Shop } from '../../types';
import { MENU_ITEM_COLUMNS, normalizeMenuItemDoc } from './normalizers';
import { shopSync } from './shopSync';
import { endSync, isFakeOrDefaultMenuItem, startSync } from './syncState';

export const menuSync = {
  async createMenuItem(item: MenuItem): Promise<void> {
    startSync();
    try {
      let effectiveShopId = item.shopId;
      try {
        const { data: matchedShop } = await supabase
          .from('shops')
          .select('id, slug')
          .or(`id.eq.${item.shopId},slug.eq.${item.shopId}`)
          .maybeSingle();
        if (matchedShop?.id) {
          effectiveShopId = matchedShop.id;
        }
      } catch {
        // fallback to item.shopId
      }

      const basePayload: Record<string, any> = {
        id: item.id,
        shop_id: effectiveShopId,
        category_id: item.categoryId || null,
        name: item.name,
        description: item.description || '',
        price: item.price,
        image: item.image,
        is_veg: item.isVeg,
        is_available: item.isAvailable,
        is_bestseller: item.isBestseller ?? false,
        preparation_time_min: item.preparationTimeMin ?? 5,
        is_active: true,
        updated_at: new Date().toISOString(),
      };

      const { error } = await supabase.from('menu_items').upsert({
        ...basePayload,
        preparation_minutes: item.preparationMinutes || '5-10',
        customization_options: item.customizationOptions || [],
      });

      if (error) {
        console.warn('[Supabase] Initial menu item upsert note:', error.message);
        const { error: err1 } = await supabase.from('menu_items').upsert(basePayload);
        if (err1) {
          console.warn('[Supabase] Retrying menu item upsert with category_id = null:', err1.message);
          const safePayload = { ...basePayload, category_id: null };
          const { error: err2 } = await supabase.from('menu_items').upsert(safePayload);
          if (err2) {
            console.error('[Supabase] Fatal error creating menu item in database:', err2.message);
          }
        }
      }
    } catch (err) {
      console.warn('[Supabase] Error creating menu item:', err);
    } finally {
      endSync();
    }
  },

  async getMenuItems(shopId?: string, slug?: string): Promise<MenuItem[]> {
    const cleanTargetId = (shopId || '').toLowerCase().trim();
    const cleanSlug = (slug || '').toLowerCase().trim();
    const targetAlpha = cleanTargetId.replace(/[^a-z0-9]/g, '');
    const slugAlpha = cleanSlug.replace(/[^a-z0-9]/g, '');

    let resolvedShopId = cleanTargetId;
    let resolvedSlug = cleanSlug;
    try {
      const knownShops: Shop[] = shopSync.getCachedShopsSnapshot() || [];
      let foundShop = knownShops.find(
        (s) =>
          (s.id && s.id.toLowerCase() === cleanTargetId) ||
          (s.slug && s.slug.toLowerCase() === cleanTargetId) ||
          (cleanSlug && s.id && s.id.toLowerCase() === cleanSlug) ||
          (cleanSlug && s.slug && s.slug.toLowerCase() === cleanSlug) ||
          (targetAlpha && s.id && s.id.toLowerCase().replace(/[^a-z0-9]/g, '') === targetAlpha) ||
          (targetAlpha && s.slug && s.slug.toLowerCase().replace(/[^a-z0-9]/g, '') === targetAlpha)
      );

      if (!foundShop && typeof localStorage !== 'undefined') {
        const storedRaw = localStorage.getItem('foodflow_shops') || localStorage.getItem('foodflow_shops_list');
        if (storedRaw) {
          const parsed = JSON.parse(storedRaw);
          if (Array.isArray(parsed)) {
            foundShop = parsed.find(
              (s: any) =>
                (s.id && s.id.toLowerCase() === cleanTargetId) ||
                (s.slug && s.slug.toLowerCase() === cleanTargetId) ||
                (cleanSlug && s.id && s.id.toLowerCase() === cleanSlug) ||
                (cleanSlug && s.slug && s.slug.toLowerCase() === cleanSlug) ||
                (targetAlpha && s.id && s.id.toLowerCase().replace(/[^a-z0-9]/g, '') === targetAlpha) ||
                (targetAlpha && s.slug && s.slug.toLowerCase().replace(/[^a-z0-9]/g, '') === targetAlpha)
            );
          }
        }
      }

      if (foundShop) {
        if (foundShop.id) resolvedShopId = foundShop.id.toLowerCase().trim();
        if (foundShop.slug) resolvedSlug = (foundShop.slug || '').toLowerCase().trim();
      }
    } catch {
      // ignore
    }

    const resolvedIdAlpha = resolvedShopId.replace(/[^a-z0-9]/g, '');
    const resolvedSlugAlpha = resolvedSlug.replace(/[^a-z0-9]/g, '');

    const isShopItemMatch = (itemShopId?: string): boolean => {
      if (!shopId) return true;
      const sid = (itemShopId || '').toLowerCase().trim();
      if (!sid) return false;
      const sidAlpha = sid.replace(/[^a-z0-9]/g, '');

      if (sid === cleanTargetId || (cleanSlug && sid === cleanSlug)) return true;
      if (resolvedShopId && sid === resolvedShopId) return true;
      if (resolvedSlug && sid === resolvedSlug) return true;
      if (targetAlpha && sidAlpha === targetAlpha) return true;
      if (slugAlpha && sidAlpha === slugAlpha) return true;
      if (resolvedIdAlpha && sidAlpha === resolvedIdAlpha) return true;
      if (resolvedSlugAlpha && sidAlpha === resolvedSlugAlpha) return true;
      return false;
    };

    if (isSupabaseConfigured) {
      startSync();
      try {
        let query = supabase
          .from('menu_items')
          .select(MENU_ITEM_COLUMNS)
          .eq('is_active', true)
          .order('display_order', { ascending: true })
          .limit(200);

        if (shopId) {
          query = query.eq('shop_id', shopId);
        }

        const timeoutPromise = new Promise<{ data: any; error: any }>((resolve) =>
          setTimeout(() => resolve({ data: null, error: new Error('Menu query timed out') }), 6000)
        );
        let { data, error } = await Promise.race([query, timeoutPromise]);

        if ((!data || data.length === 0) && slug && slug !== shopId) {
          const fallbackQuery = supabase
            .from('menu_items')
            .select(MENU_ITEM_COLUMNS)
            .eq('is_active', true)
            .eq('shop_id', slug)
            .order('display_order', { ascending: true })
            .limit(200);
          const fallbackRes = await Promise.race([fallbackQuery, timeoutPromise]);
          if (fallbackRes.data && fallbackRes.data.length > 0) {
            data = fallbackRes.data;
            error = null;
          }
        }

        if (!error && Array.isArray(data)) {
          const realItems = data
            .filter((row: any) => row.is_active !== false && !isFakeOrDefaultMenuItem(row))
            .map(normalizeMenuItemDoc);

          try {
            if (typeof localStorage !== 'undefined') {
              localStorage.setItem('foodflow_menu_items', JSON.stringify(realItems));
            }
          } catch {
            // ignore
          }

          return realItems;
        }

        if (error) {
          console.warn('[Supabase] Error fetching menu_items:', error.message);
        }
      } catch (err) {
        console.warn('[Supabase] Exception fetching menu_items:', err);
      } finally {
        endSync();
      }
    }

    // Offline / localStorage cache fallback
    try {
      if (typeof localStorage !== 'undefined') {
        const stored = localStorage.getItem('foodflow_menu_items');
        if (stored) {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const clean = isSupabaseConfigured
              ? parsed.filter((i) => !isFakeOrDefaultMenuItem(i))
              : parsed;
            if (shopId) {
              return clean.filter((i) => isShopItemMatch(i.shopId));
            }
            return clean;
          }
        }
      }
    } catch {
      // ignore
    }

    return [];
  },

  async getMenuItemsByShop(shopId: string, slug?: string): Promise<MenuItem[]> {
    return this.getMenuItems(shopId, slug);
  },

  async updateMenuItem(itemId: string, updates: Partial<MenuItem>): Promise<void> {
    startSync();
    try {
      const dbUpdates: Record<string, any> = {
        updated_at: new Date().toISOString(),
      };
      if (updates.name !== undefined) dbUpdates.name = updates.name;
      if (updates.description !== undefined) dbUpdates.description = updates.description;
      if (updates.price !== undefined) dbUpdates.price = updates.price;
      if (updates.image !== undefined) dbUpdates.image = updates.image;
      if (updates.isVeg !== undefined) dbUpdates.is_veg = updates.isVeg;
      if (updates.isAvailable !== undefined) dbUpdates.is_available = updates.isAvailable;
      if (updates.isBestseller !== undefined) dbUpdates.is_bestseller = updates.isBestseller;
      if (updates.preparationTimeMin !== undefined) dbUpdates.preparation_time_min = updates.preparationTimeMin;

      await supabase.from('menu_items').update(dbUpdates).eq('id', itemId);
    } catch (err) {
      console.warn('[Supabase] Error updating menu item:', err);
    } finally {
      endSync();
    }
  },

  async deleteMenuItem(itemId: string): Promise<void> {
    startSync();
    try {
      await supabase.from('menu_items').delete().eq('id', itemId);
    } catch (err) {
      console.warn('[Supabase] Error deleting menu item:', err);
    } finally {
      endSync();
    }
  },
};
