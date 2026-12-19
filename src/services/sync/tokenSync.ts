import { supabase, isSupabaseConfigured } from '../../supabase';

export const tokenSync = {
  async generateOrderToken(shopId: string): Promise<number> {
    const todayStr = new Date().toLocaleDateString('en-CA'); // 'YYYY-MM-DD'
    const dailyTokensKey = `foodflow_daily_tokens_${shopId}_${todayStr}`;
    const usedToday = new Set<number>();

    // 1. Try atomic database RPC first when Supabase is configured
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

        const { data: rpcToken, error: rpcErr } = await supabase.rpc('generate_daily_shop_token', {
          p_shop_id: canonicalShopId,
        });
        if (!rpcErr && typeof rpcToken === 'number' && Number.isFinite(rpcToken) && rpcToken > 0) {
          return rpcToken;
        }
      } catch {
        // Fall through to deterministic local + remote orders fallback
      }
    }

    // 2. Check daily tokens reservation cache
    try {
      const storedDaily = localStorage.getItem(dailyTokensKey);
      if (storedDaily) {
        const parsed = JSON.parse(storedDaily);
        if (Array.isArray(parsed)) {
          parsed.forEach((t) => {
            const num = parseInt(String(t), 10);
            if (!isNaN(num)) usedToday.add(num);
          });
        }
      }
    } catch {
      // ignore
    }

    // 3. Check local orders created TODAY for this shop (ignore demo/mock orders)
    try {
      const stored = localStorage.getItem('foodflow_customer_orders');
      if (stored) {
        const localList = JSON.parse(stored);
        if (Array.isArray(localList)) {
          for (const ord of localList) {
            if (ord.isDemo || ord.id?.startsWith('ord-100')) continue;
            if (ord.shopId === shopId && ord.tokenNumber && ord.createdAt) {
              const ordDate = new Date(ord.createdAt).toLocaleDateString('en-CA');
              if (ordDate === todayStr) {
                const num = parseInt(String(ord.tokenNumber).replace(/\D/g, ''), 10);
                if (!isNaN(num)) usedToday.add(num);
              }
            }
          }
        }
      }
    } catch {
      // ignore
    }

    // 4. Check remote orders created TODAY for this shop in database (if session permits)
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
          // ignore
        }

        const startOfDay = new Date();
        startOfDay.setHours(0, 0, 0, 0);
        const { data: todayOrders } = await supabase
          .from('orders')
          .select('token_number, created_at, is_demo')
          .or(`shop_id.eq.${canonicalShopId},shop_id.eq.${shopId}`)
          .gte('created_at', startOfDay.toISOString())
          .limit(200);

        if (todayOrders && Array.isArray(todayOrders)) {
          for (const ord of todayOrders) {
            if (ord.is_demo) continue;
            if (ord.token_number) {
              const num = parseInt(String(ord.token_number).replace(/\D/g, ''), 10);
              if (!isNaN(num)) usedToday.add(num);
            }
          }
        }
      } catch {
        // ignore RLS restrictions for guest customers
      }
    }

    // 5. Check persistent last token counter for today
    try {
      const lastTokenToday = localStorage.getItem(`foodflow_last_token_${shopId}_${todayStr}`);
      if (lastTokenToday) {
        const lastNum = parseInt(lastTokenToday, 10);
        if (!isNaN(lastNum)) {
          for (let i = 101; i <= lastNum; i++) {
            usedToday.add(i);
          }
        }
      }
    } catch {
      // ignore
    }

    let nextToken = 101;
    while (usedToday.has(nextToken)) {
      nextToken += 1;
    }

    usedToday.add(nextToken);
    try {
      localStorage.setItem(dailyTokensKey, JSON.stringify(Array.from(usedToday)));
      localStorage.setItem(`foodflow_last_token_${shopId}_${todayStr}`, String(nextToken));
    } catch {
      // ignore
    }

    return nextToken;
  },
};
