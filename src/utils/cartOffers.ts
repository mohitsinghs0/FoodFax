import { OrderType, Shop, ShopOffer } from '../types';

export interface CartPricingBreakdown {
  subtotal: number;
  baseDeliveryFee: number;
  deliveryFee: number;
  discountAmount: number;
  grandTotal: number;
  appliedOffer: ShopOffer | null;
  appliedFreeDeliveryOffer: ShopOffer | null;
  nextOfferHint: string | null;
  freeDeliveryProgress: {
    targetAmount: number;
    remainingAmount: number;
    unlocked: boolean;
    percent: number;
  } | null;
}

const roundMoney = (val: number): number => Math.round((Number(val) || 0) * 100) / 100;

export function isOfferCurrentlyValid(offer: ShopOffer, nowMs: number = Date.now()): boolean {
  if (!offer || !offer.isActive) return false;
  if (offer.startsAt) {
    const startMs = new Date(offer.startsAt).getTime();
    if (Number.isFinite(startMs) && nowMs < startMs) return false;
  }
  if (offer.endsAt) {
    const endMs = new Date(offer.endsAt).getTime();
    if (Number.isFinite(endMs) && nowMs > endMs) return false;
  }
  return true;
}

export function computeOfferDiscount(offer: ShopOffer, subtotal: number): number {
  const safeSubtotal = Math.max(0, roundMoney(subtotal));
  if (safeSubtotal < Number(offer.minOrderAmount || 0)) return 0;

  if (offer.offerType === 'FLAT_OFF') {
    const flat = Math.max(0, Number(offer.discountValue || 0));
    return Math.min(safeSubtotal, roundMoney(flat));
  }

  if (offer.offerType === 'PERCENT_OFF') {
    const pct = Math.max(0, Math.min(100, Number(offer.discountValue || 0)));
    const raw = (safeSubtotal * pct) / 100;
    const cap = offer.maxDiscountCap !== undefined && offer.maxDiscountCap !== null && Number(offer.maxDiscountCap) > 0
      ? Number(offer.maxDiscountCap)
      : raw;
    return Math.min(safeSubtotal, roundMoney(Math.min(raw, cap)));
  }

  return 0;
}

export function formatOfferBadgeText(offer: ShopOffer): string {
  if (offer.badgeLabel && offer.badgeLabel.trim()) return offer.badgeLabel.trim();
  if (offer.offerType === 'FREE_DELIVERY') return 'Free Delivery';
  if (offer.offerType === 'FLAT_OFF') return `₹${offer.discountValue} OFF`;
  if (offer.offerType === 'PERCENT_OFF') return `${offer.discountValue}% OFF`;
  return 'Special Offer';
}

export function calculateCartPricing(
  subtotalInput: number,
  shop: Partial<Shop> | null | undefined,
  offers: ShopOffer[] = [],
  options?: {
    orderType?: OrderType;
    selectedOfferId?: string | null;
    couponCode?: string | null;
    nowMs?: number;
  }
): CartPricingBreakdown {
  const subtotal = Math.max(0, roundMoney(subtotalInput));
  const nowMs = options?.nowMs ?? Date.now();
  const activeOffers = (Array.isArray(offers) ? offers : []).filter((o) => isOfferCurrentlyValid(o, nowMs));

  const isDeliveryOrder = options?.orderType === 'DELIVERY';
  const hasFixedDelivery =
    isDeliveryOrder &&
    shop?.acceptsDelivery &&
    shop?.deliveryFeeType === 'fixed' &&
    Number(shop?.deliveryFeeAmount || 0) > 0;
  const baseDeliveryFee = hasFixedDelivery ? roundMoney(Number(shop?.deliveryFeeAmount || 0)) : 0;

  // Evaluate FREE_DELIVERY offers only for delivery orders
  const freeDeliveryOffers = isDeliveryOrder
    ? activeOffers
        .filter((o) => o.offerType === 'FREE_DELIVERY')
        .sort((a, b) => Number(a.minOrderAmount || 0) - Number(b.minOrderAmount || 0))
    : [];

  let appliedFreeDeliveryOffer: ShopOffer | null = null;
  let deliveryFee = baseDeliveryFee;
  let freeDeliveryProgress: CartPricingBreakdown['freeDeliveryProgress'] = null;

  if (freeDeliveryOffers.length > 0) {
    const primaryFree = freeDeliveryOffers[0];
    const target = Math.max(0, roundMoney(Number(primaryFree.minOrderAmount || 0)));
    const unlocked = subtotal >= target;
    if (unlocked) {
      appliedFreeDeliveryOffer = primaryFree;
      deliveryFee = 0;
    }
    freeDeliveryProgress = {
      targetAmount: target,
      remainingAmount: unlocked ? 0 : roundMoney(target - subtotal),
      unlocked,
      percent: target > 0 ? Math.min(100, Math.round((subtotal / target) * 100)) : 100,
    };
  }

  // Evaluate discount offers (FLAT_OFF / PERCENT_OFF)
  const discountOffers = activeOffers.filter(
    (o) => o.offerType === 'FLAT_OFF' || o.offerType === 'PERCENT_OFF'
  );

  let appliedOffer: ShopOffer | null = null;
  let discountAmount = 0;

  const cleanCode = (options?.couponCode || '').trim().toUpperCase();
  const selectedId = options?.selectedOfferId || null;

  if (selectedId) {
    const found = discountOffers.find((o) => o.id === selectedId);
    if (found) {
      const disc = computeOfferDiscount(found, subtotal);
      if (disc > 0) {
        appliedOffer = found;
        discountAmount = disc;
      }
    }
  } else if (cleanCode) {
    const found = discountOffers.find(
      (o) => o.couponCode && o.couponCode.trim().toUpperCase() === cleanCode
    );
    if (found) {
      const disc = computeOfferDiscount(found, subtotal);
      if (disc > 0) {
        appliedOffer = found;
        discountAmount = disc;
      }
    }
  } else {
    // Auto-apply best eligible non-code (or auto) offer giving maximum real savings
    for (const offer of discountOffers) {
      const disc = computeOfferDiscount(offer, subtotal);
      if (disc > discountAmount) {
        discountAmount = disc;
        appliedOffer = offer;
      }
    }
  }

  // Helpful nudge toward the nearest locked offer
  let nextOfferHint: string | null = null;
  if (freeDeliveryProgress && !freeDeliveryProgress.unlocked && freeDeliveryProgress.remainingAmount > 0) {
    nextOfferHint = `Add ₹${freeDeliveryProgress.remainingAmount} more to unlock Free Delivery`;
  } else if (!appliedOffer) {
    const lockedDiscount = discountOffers
      .filter((o) => Number(o.minOrderAmount || 0) > subtotal)
      .sort((a, b) => Number(a.minOrderAmount || 0) - Number(b.minOrderAmount || 0))[0];
    if (lockedDiscount) {
      const rem = roundMoney(Number(lockedDiscount.minOrderAmount || 0) - subtotal);
      nextOfferHint = `Add ₹${rem} more to unlock ${lockedDiscount.title}`;
    }
  }

  const grandTotal = Math.max(0, roundMoney(subtotal - discountAmount + deliveryFee));

  return {
    subtotal,
    baseDeliveryFee,
    deliveryFee,
    discountAmount,
    grandTotal,
    appliedOffer,
    appliedFreeDeliveryOffer,
    nextOfferHint,
    freeDeliveryProgress,
  };
}
