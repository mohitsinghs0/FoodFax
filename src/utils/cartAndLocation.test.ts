import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  bucketByShopRadius,
  MAX_VISIBLE_RADIUS_KM,
  PRIMARY_NEARBY_RADIUS_KM,
} from '../services/geoService';
import { calculateCartPricing, isOfferCurrentlyValid } from './cartOffers';
import { ShopOffer } from '../types';

describe('Location Radius Rules (0–2 km primary, 2–3 km extended, >3 km hidden)', () => {
  it('enforces 2 km primary and 3 km ceiling constants', () => {
    assert.equal(PRIMARY_NEARBY_RADIUS_KM, 2.0);
    assert.equal(MAX_VISIBLE_RADIUS_KM, 3.0);
  });

  it('buckets shops accurately and hides any shop strictly beyond 3 km', () => {
    const shops = [
      { id: 's1', calculatedDistance: 0.4 },
      { id: 's2', calculatedDistance: 2.0 },
      { id: 's3', calculatedDistance: 2.4 },
      { id: 's4', calculatedDistance: 3.0 },
      { id: 's5', calculatedDistance: 3.1 },
      { id: 's6', calculatedDistance: 8.5 },
    ];

    const buckets = bucketByShopRadius(shops);
    assert.deepEqual(
      buckets.within2Km.map((s) => s.id),
      ['s1', 's2']
    );
    assert.deepEqual(
      buckets.between2And3Km.map((s) => s.id),
      ['s3', 's4']
    );
    assert.deepEqual(
      buckets.visible.map((s) => s.id),
      ['s1', 's2', 's3', 's4']
    );
  });
});

describe('Cart Offers & Pricing Engine', () => {
  const baseShop = {
    acceptsDelivery: true,
    deliveryFeeType: 'fixed' as const,
    deliveryFeeAmount: 30,
  };

  const offers: ShopOffer[] = [
    {
      id: 'off-free-200',
      shopId: 'shop-1',
      offerType: 'FREE_DELIVERY',
      title: 'Free Delivery above ₹200',
      minOrderAmount: 200,
      discountValue: 0,
      isActive: true,
    },
    {
      id: 'off-flat-25',
      shopId: 'shop-1',
      offerType: 'FLAT_OFF',
      title: 'Flat ₹25 OFF above ₹149',
      couponCode: 'SAVE25',
      minOrderAmount: 149,
      discountValue: 25,
      isActive: true,
    },
    {
      id: 'off-pct-50',
      shopId: 'shop-1',
      offerType: 'PERCENT_OFF',
      title: '50% OFF up to ₹60 above ₹250',
      couponCode: 'MEGA50',
      minOrderAmount: 250,
      discountValue: 50,
      maxDiscountCap: 60,
      isActive: true,
    },
    {
      id: 'off-expired',
      shopId: 'shop-1',
      offerType: 'FLAT_OFF',
      title: 'Expired ₹100 OFF',
      minOrderAmount: 50,
      discountValue: 100,
      isActive: true,
      endsAt: '2020-01-01T00:00:00.000Z',
    },
  ];

  it('shows remaining amount nudge before Free Delivery unlocks', () => {
    const pricing = calculateCartPricing(160, baseShop, offers, {
      orderType: 'DELIVERY',
      nowMs: new Date('2026-12-22T12:00:00.000Z').getTime(),
    });
    assert.equal(pricing.deliveryFee, 30);
    assert.equal(pricing.discountAmount, 25); // auto-applies FLAT_OFF above ₹149
    assert.equal(pricing.grandTotal, 165);
    assert.equal(pricing.freeDeliveryProgress?.unlocked, false);
    assert.equal(pricing.freeDeliveryProgress?.remainingAmount, 40);
    assert.equal(pricing.nextOfferHint, 'Add ₹40 more to unlock Free Delivery');
  });

  it('unlocks Free Delivery at ₹200 and caps PERCENT_OFF cleanly at maxDiscountCap', () => {
    const pricing = calculateCartPricing(300, baseShop, offers, {
      orderType: 'DELIVERY',
      couponCode: 'MEGA50',
      nowMs: new Date('2026-12-22T12:00:00.000Z').getTime(),
    });
    assert.equal(pricing.deliveryFee, 0);
    assert.equal(pricing.freeDeliveryProgress?.unlocked, true);
    assert.equal(pricing.discountAmount, 60); // 50% of 300 = 150, capped at 60
    assert.equal(pricing.grandTotal, 240);
    assert.equal(pricing.appliedOffer?.couponCode, 'MEGA50');
  });

  it('ignores expired and inactive offers completely', () => {
    const nowMs = new Date('2026-12-22T12:00:00.000Z').getTime();
    assert.equal(isOfferCurrentlyValid(offers[3], nowMs), false);
    assert.equal(isOfferCurrentlyValid({ ...offers[0], isActive: false }, nowMs), false);
    const pricing = calculateCartPricing(100, baseShop, [offers[3]], { orderType: 'DELIVERY', nowMs });
    assert.equal(pricing.discountAmount, 0);
    assert.equal(pricing.grandTotal, 130);
  });
});
