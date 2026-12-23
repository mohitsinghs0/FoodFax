import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { calculateCartPricing } from './cartOffers';
import { resolveShopEntryNoticeFlags } from '../components/shop/FarDistanceNoticeModal';

describe('Shop Entry Notice Rules (No-Delivery & 2–3 km Far-Away)', () => {
  it('shows noDelivery notice even when stall is within 2 km', () => {
    const res = resolveShopEntryNoticeFlags({
      distanceKm: 0.8,
      acceptsDelivery: false,
    });
    assert.equal(res.noDelivery, true);
    assert.equal(res.isFarAway, false);
    assert.equal(res.shouldShow, true);
  });

  it('combines both noDelivery and isFarAway when stall is 2–3 km and does not deliver', () => {
    const res = resolveShopEntryNoticeFlags({
      distanceKm: 2.6,
      acceptsDelivery: false,
    });
    assert.equal(res.noDelivery, true);
    assert.equal(res.isFarAway, true);
    assert.equal(res.shouldShow, true);
  });

  it('shows only far-away notice when stall delivers and is 2–3 km away', () => {
    const res = resolveShopEntryNoticeFlags({
      distanceKm: 2.4,
      acceptsDelivery: true,
    });
    assert.equal(res.noDelivery, false);
    assert.equal(res.isFarAway, true);
    assert.equal(res.shouldShow, true);
  });

  it('hides modal when stall delivers and is within 2 km', () => {
    const res = resolveShopEntryNoticeFlags({
      distanceKm: 1.5,
      acceptsDelivery: true,
    });
    assert.equal(res.shouldShow, false);
  });
});

describe('Delivery Fee OrderType Scoping', () => {
  const shop = {
    acceptsDelivery: true,
    deliveryFeeType: 'fixed' as const,
    deliveryFeeAmount: 35,
  };

  const freeOffer = {
    id: 'free-200',
    shopId: 's1',
    offerType: 'FREE_DELIVERY' as const,
    title: 'Free Delivery above ₹200',
    minOrderAmount: 200,
    discountValue: 0,
    isActive: true,
  };

  it('charges ₹0 delivery fee on TAKEAWAY and DINE_IN orders with no delivery nudge', () => {
    const takeaway = calculateCartPricing(100, shop, [freeOffer], { orderType: 'TAKEAWAY' });
    const dineIn = calculateCartPricing(100, shop, [freeOffer], { orderType: 'DINE_IN' });

    assert.equal(takeaway.deliveryFee, 0);
    assert.equal(takeaway.freeDeliveryProgress, null);
    assert.equal(dineIn.deliveryFee, 0);
    assert.equal(dineIn.freeDeliveryProgress, null);
  });

  it('applies delivery fee and Free Delivery threshold strictly on DELIVERY orders', () => {
    const under = calculateCartPricing(150, shop, [freeOffer], { orderType: 'DELIVERY' });
    const over = calculateCartPricing(220, shop, [freeOffer], { orderType: 'DELIVERY' });

    assert.equal(under.deliveryFee, 35);
    assert.equal(under.grandTotal, 185);
    assert.equal(under.freeDeliveryProgress?.remainingAmount, 50);

    assert.equal(over.deliveryFee, 0);
    assert.equal(over.grandTotal, 220);
    assert.equal(over.freeDeliveryProgress?.unlocked, true);
  });
});
