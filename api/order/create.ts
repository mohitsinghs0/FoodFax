import type { IncomingMessage, ServerResponse } from 'http';
import {
  getSupabaseServer,
  handleCorsPreflight,
  readJsonBody,
  rejectIfDisallowedOrigin,
  sendJson,
} from '../_lib/apiSecurity.js';

export default async function handler(req: IncomingMessage & { body?: any }, res: ServerResponse) {
  if (handleCorsPreflight(req, res, 'POST, OPTIONS', 'Content-Type, Authorization')) return;
  if (rejectIfDisallowedOrigin(req, res)) return;

  if (req.method !== 'POST') {
    sendJson(res, 405, { success: false, message: 'Method not allowed. Use POST.' }, req);
    return;
  }

  try {
    const body = await readJsonBody(req);
    const { order, dbOrder } = body || {};

    const targetShopId = String(dbOrder?.shop_id || order?.shopId || '').trim();
    const orderId = String(order?.id || dbOrder?.id || '').trim();

    if (!order || !orderId || !targetShopId) {
      sendJson(res, 400, { success: false, message: 'Missing order payload or shop_id' }, req);
      return;
    }

    const supabase = getSupabaseServer();

    // 1. Validate Shop: must exist, be active, not suspended, and open
    const { data: shop, error: shopErr } = await supabase
      .from('shops')
      .select('id, name, is_active, is_open, is_suspended, accepts_delivery')
      .eq('id', targetShopId)
      .maybeSingle();

    if (shopErr || !shop || !shop.is_active || shop.is_suspended) {
      sendJson(res, 422, { success: false, message: 'Shop is inactive or does not exist.' }, req);
      return;
    }

    if (shop.is_open === false) {
      sendJson(res, 422, { success: false, message: 'Shop is currently closed and not accepting orders.' }, req);
      return;
    }

    // 2. Security: Server-side Line Item Price Verification (never trust client prices/totals)
    if (!order.items || !Array.isArray(order.items) || order.items.length === 0) {
      sendJson(res, 400, { success: false, message: 'Order must contain at least one item.' }, req);
      return;
    }

    const itemIds = Array.from(
      new Set(order.items.map((it: any) => String(it.menuItemId || it.id || '').trim()).filter(Boolean))
    );

    if (itemIds.length === 0) {
      sendJson(res, 400, { success: false, message: 'Order items must reference valid menu item IDs.' }, req);
      return;
    }

    const { data: catalogItems, error: catalogErr } = await supabase
      .from('menu_items')
      .select('id, name, price, is_available, is_active, is_veg')
      .eq('shop_id', targetShopId)
      .in('id', itemIds);

    if (catalogErr || !catalogItems || catalogItems.length === 0) {
      sendJson(res, 422, { success: false, message: 'Could not verify items in shop menu.' }, req);
      return;
    }

    const catalogMap = new Map(catalogItems.map((c: any) => [c.id, c]));
    let verifiedSubtotal = 0;
    const sanitizedOrderItems: any[] = [];
    const nowIso = new Date().toISOString();

    for (let idx = 0; idx < order.items.length; idx++) {
      const it = order.items[idx];
      const itemId = String(it.menuItemId || it.id || '').trim();
      const catalogItem = catalogMap.get(itemId);

      if (!catalogItem || catalogItem.is_active === false) {
        sendJson(res, 422, { success: false, message: `Item ${it.name || itemId} does not belong to this shop.` }, req);
        return;
      }

      if (catalogItem.is_available === false) {
        sendJson(res, 422, { success: false, message: `Item ${catalogItem.name} is currently sold out.` }, req);
        return;
      }

      const rawQty = Number(it.quantity);
      if (!Number.isFinite(rawQty) || rawQty < 1 || rawQty > 50) {
        sendJson(res, 400, { success: false, message: `Invalid quantity for ${catalogItem.name}.` }, req);
        return;
      }

      const qty = Math.floor(rawQty);
      const itemPrice = Number(catalogItem.price);
      if (!Number.isFinite(itemPrice) || itemPrice < 0) {
        sendJson(res, 422, { success: false, message: `Invalid catalog price for ${catalogItem.name}.` }, req);
        return;
      }

      verifiedSubtotal = Math.round((verifiedSubtotal + itemPrice * qty) * 100) / 100;

      sanitizedOrderItems.push({
        id: `${orderId}-item-${idx}`,
        order_id: orderId,
        menu_item_id: catalogItem.id,
        name: catalogItem.name,
        price: itemPrice,
        quantity: qty,
        is_veg: catalogItem.is_veg ?? it.isVeg ?? true,
        created_at: nowIso,
      });
    }

    // 3. Generate unique 6-digit token on server (never resets to #101 daily)
    let resolvedToken: string | null = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const candidateNum = 100000 + Math.floor(Math.random() * 900000);
      const candidateStr = `#${candidateNum}`;
      const { data: existingTok } = await supabase
        .from('orders')
        .select('id')
        .eq('shop_id', targetShopId)
        .eq('token_number', candidateStr)
        .limit(1)
        .maybeSingle();
      if (!existingTok) {
        resolvedToken = candidateStr;
        break;
      }
    }

    const tokenNumber =
      resolvedToken ||
      (dbOrder?.token_number && String(dbOrder.token_number) !== '#101'
        ? String(dbOrder.token_number)
        : `#${100000 + (Date.now() % 900000)}`);
    const paymentMethod =
      order.paymentMethod === 'PAY_ONLINE' || dbOrder?.payment_method === 'PAY_ONLINE'
        ? 'PAY_ONLINE'
        : 'CASH_AT_COUNTER';
    const rawOrderType = String(order.orderType || dbOrder?.order_type || 'TAKEAWAY').toUpperCase();
    if (rawOrderType === 'DELIVERY' && shop.accepts_delivery === false) {
      sendJson(
        res,
        422,
        { success: false, message: 'This stall does not provide home delivery. Please choose Takeaway or Dine-In.' },
        req
      );
      return;
    }
    const orderType =
      rawOrderType === 'DELIVERY'
        ? 'DELIVERY'
        : rawOrderType === 'DINE_IN'
        ? 'DINE_IN'
        : 'TAKEAWAY';

    // 4. Explicit schema whitelist (prevents mass-assignment & forged payment_status)
    const finalOrder = {
      id: orderId,
      shop_id: targetShopId,
      shop_name: shop.name || String(dbOrder?.shop_name || order.shopName || 'Food Stall'),
      shop_image: dbOrder?.shop_image || order.shopImage || null,
      shop_location: dbOrder?.shop_location || order.shopLocation || '',
      customer_id: dbOrder?.customer_id || order.customerId || null,
      customer_name: String(dbOrder?.customer_name || order.customerName || 'Customer').slice(0, 120),
      customer_phone: String(dbOrder?.customer_phone || order.customerPhone || '').slice(0, 32),
      token_number: tokenNumber,
      order_type: orderType,
      table_number: orderType === 'DINE_IN' ? String(dbOrder?.table_number || order.tableNumber || '').slice(0, 40) : null,
      payment_method: paymentMethod,
      payment_status: paymentMethod === 'PAY_ONLINE' ? 'PENDING' : 'COLLECT_ON_DELIVERY',
      order_status: 'PENDING',
      subtotal: verifiedSubtotal,
      total: verifiedSubtotal,
      estimated_preparation_minutes: String(
        dbOrder?.estimated_preparation_minutes || order.estimatedPreparationMinutes || '5-10'
      ).slice(0, 20),
      instructions: dbOrder?.instructions ? String(dbOrder.instructions).slice(0, 250) : null,
      is_demo: false,
      created_at: nowIso,
      updated_at: nowIso,
    };

    // 5. Insert order (insert-only so anon fallback also passes RLS cleanly)
    const { error: orderError } = await supabase.from('orders').insert(finalOrder);
    if (orderError && orderError.code !== '23505') {
      console.error('[API Order Create] Error inserting order:', orderError);
      sendJson(res, 500, { success: false, message: orderError.message }, req);
      return;
    }

    // 6. Insert verified line items
    if (sanitizedOrderItems.length > 0) {
      const { error: itemsErr } = await supabase.from('order_items').insert(sanitizedOrderItems);
      if (itemsErr && itemsErr.code !== '23505') {
        console.warn('[API Order Create] Line items insert note:', itemsErr.message);
      }
    }

    sendJson(
      res,
      200,
      {
        success: true,
        orderId,
        tokenNumber: finalOrder.token_number,
        total: finalOrder.total,
      },
      req
    );
  } catch (err: any) {
    sendJson(res, 500, { success: false, message: err?.message || 'Internal server error' }, req);
  }
}
