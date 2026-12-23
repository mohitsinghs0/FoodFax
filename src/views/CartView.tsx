import React, { useEffect, useMemo, useState } from 'react';
import { useRouter } from '../context/RouterContext';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { shopService } from '../services/shopService';
import { offerService } from '../services/offerService';
import { Shop, ShopOffer } from '../types';
import { calculateCartPricing } from '../utils/cartOffers';
import { VegBadge } from '../components/common/VegBadge';
import {
  ShoppingBag,
  ArrowLeft,
  Trash2,
  Plus,
  Minus,
  ArrowRight,
  BadgePercent,
  Bike,
  Tag,
  CheckCircle2,
} from 'lucide-react';

export const CartView: React.FC = () => {
  const { navigate, goBack } = useRouter();
  const { currentUser, isAuthenticated } = useAuth();
  const { items, shopId, shopName, subtotal, updateQuantity, clearCart } = useCart();

  const [shopDetails, setShopDetails] = useState<Shop | null>(null);
  const [offers, setOffers] = useState<ShopOffer[]>([]);
  const [selectedOfferId, setSelectedOfferId] = useState<string | null>(null);
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<string | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!shopId) {
      setShopDetails(null);
      setOffers([]);
      return;
    }

    Promise.all([
      shopService.getShopById(shopId).catch(() => null),
      offerService.getShopOffers(shopId).catch(() => []),
    ]).then(([shopRes, offerRes]) => {
      if (!active) return;
      setShopDetails(shopRes);
      setOffers(offerRes || []);
    });

    const unsubscribeShops = shopService.subscribeToShops((updatedShops) => {
      if (!active) return;
      const cleanId = String(shopId || '').trim().toLowerCase();
      const matched = updatedShops.find(
        (s) =>
          String(s.id || '').trim().toLowerCase() === cleanId ||
          String(s.slug || '').trim().toLowerCase() === cleanId
      );
      if (matched) {
        setShopDetails(matched);
      }
    });

    return () => {
      active = false;
      unsubscribeShops();
    };
  }, [shopId]);

  const pricing = useMemo(
    () =>
      calculateCartPricing(subtotal, shopDetails, offers, {
        selectedOfferId,
        couponCode: appliedCoupon,
      }),
    [subtotal, shopDetails, offers, selectedOfferId, appliedCoupon]
  );

  if (items.length === 0) {
    return (
      <div className="py-20 px-4 max-w-md mx-auto text-center">
        <div className="w-20 h-20 bg-orange-50 text-orange-500 rounded-3xl flex items-center justify-center mx-auto mb-4 border border-orange-100 shadow-xs">
          <ShoppingBag className="w-10 h-10" />
        </div>
        <h2 className="text-xl font-black text-slate-900 mb-1">Your cart is empty</h2>
        <p className="text-xs text-slate-500 mb-6 max-w-xs mx-auto">
          Explore delicious local street food counters, tapris, and college canteens nearby.
        </p>
        <button
          onClick={() => navigate('/shops')}
          className="px-6 py-3 bg-orange-500 hover:bg-orange-600 text-white rounded-2xl text-xs font-bold shadow-md shadow-orange-500/20 transition-all cursor-pointer"
        >
          Explore Stalls
        </button>
      </div>
    );
  }

  const handleApplyCoupon = (e: React.FormEvent) => {
    e.preventDefault();
    const code = couponInput.trim().toUpperCase();
    if (!code) return;
    const match = offers.find(
      (o) => o.couponCode && o.couponCode.trim().toUpperCase() === code
    );
    if (!match) {
      setCouponError(`Coupon "${code}" is not valid for this stall.`);
      return;
    }
    if (subtotal < Number(match.minOrderAmount || 0)) {
      setCouponError(`Minimum order ₹${match.minOrderAmount} required for ${code}.`);
      return;
    }
    setCouponError(null);
    setSelectedOfferId(match.id);
    setAppliedCoupon(code);
  };

  const discountOffers = offers.filter(
    (o) => o.offerType === 'FLAT_OFF' || o.offerType === 'PERCENT_OFF'
  );

  return (
    <div className="py-4 sm:py-6 px-3 sm:px-6 max-w-3xl mx-auto space-y-4 sm:space-y-5 pb-28 overflow-x-hidden min-w-0">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button
            onClick={goBack}
            className="p-2.5 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-600 transition-colors cursor-pointer"
            aria-label="Go back"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <h1 className="text-xl font-black text-slate-900 flex items-center gap-2">
              <ShoppingBag className="w-5 h-5 text-orange-500" />
              Your Cart
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Single-stall order from <strong className="text-slate-800">{shopName}</strong>
            </p>
          </div>
        </div>

        <button
          onClick={clearCart}
          className="text-xs font-bold text-rose-600 hover:text-rose-700 hover:underline flex items-center gap-1 cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Clear Cart
        </button>
      </div>

      {/* Free Delivery / Next Offer Progress Banner (only when shop has real offers) */}
      {(pricing.freeDeliveryProgress || pricing.nextOfferHint) && (
        <div
          className={`rounded-2xl p-3.5 border text-xs space-y-2 ${
            pricing.freeDeliveryProgress?.unlocked
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-orange-50/70 border-orange-200 text-orange-950'
          }`}
        >
          <div className="flex items-center gap-2 font-bold">
            {pricing.freeDeliveryProgress?.unlocked ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                <span>Free Delivery unlocked on this order!</span>
              </>
            ) : (
              <>
                <Bike className="w-4 h-4 text-orange-600 flex-shrink-0" />
                <span>{pricing.nextOfferHint}</span>
              </>
            )}
          </div>
          {pricing.freeDeliveryProgress && (
            <div className="w-full h-1.5 rounded-full bg-white/80 overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${
                  pricing.freeDeliveryProgress.unlocked ? 'bg-emerald-500' : 'bg-orange-500'
                }`}
                style={{ width: `${pricing.freeDeliveryProgress.percent}%` }}
              />
            </div>
          )}
        </div>
      )}

      {/* Cart Items List */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs divide-y divide-slate-100 overflow-hidden">
        {items.map(({ menuItem, quantity }) => (
          <div key={menuItem.id} className="p-3 sm:p-5 flex items-center justify-between gap-2.5 sm:gap-4 min-w-0">
            <div className="flex items-start gap-2 sm:gap-3 min-w-0 flex-1">
              <VegBadge isVeg={menuItem.isVeg} size="sm" />
              <div className="min-w-0 flex-1">
                <h3 className="font-bold text-xs sm:text-sm text-slate-900 truncate">{menuItem.name}</h3>
                <p className="text-[11px] sm:text-xs text-slate-500 font-medium mt-0.5">
                  ₹{menuItem.price} each
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 sm:gap-4 flex-shrink-0">
              <div className="flex items-center bg-slate-100 rounded-xl p-0.5 sm:p-1 gap-0.5 sm:gap-1">
                <button
                  onClick={() => updateQuantity(menuItem.id, -1)}
                  className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-white shadow-2xs flex items-center justify-center text-slate-700 hover:text-orange-600 font-bold transition-colors active:scale-90 cursor-pointer"
                  aria-label="Decrease quantity"
                >
                  <Minus className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                </button>
                <span className="w-5 sm:w-7 text-center font-bold text-xs text-slate-900">
                  {quantity}
                </span>
                <button
                  onClick={() => updateQuantity(menuItem.id, 1)}
                  className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-white shadow-2xs flex items-center justify-center text-slate-700 hover:text-orange-600 font-bold transition-colors active:scale-90 cursor-pointer"
                  aria-label="Increase quantity"
                >
                  <Plus className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
                </button>
              </div>

              <span className="font-black text-xs sm:text-sm text-slate-900 w-13 sm:w-16 text-right flex-shrink-0">
                ₹{menuItem.price * quantity}
              </span>
            </div>
          </div>
        ))}

        <div className="p-3.5 bg-slate-50/70 text-center">
          <button
            onClick={() => navigate(shopId ? `/shop/${shopId}` : '/shops')}
            className="text-xs font-bold text-orange-600 hover:text-orange-700 flex items-center justify-center gap-1 mx-auto cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Add more items from {shopName || 'this stall'}
          </button>
        </div>
      </div>

      {/* Real Shop Offers & Coupon Box (only shown when stall has real active offers) */}
      {discountOffers.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-extrabold text-slate-900">
            <BadgePercent className="w-4 h-4 text-blue-600" />
            <span>Apply Stall Offer</span>
          </div>

          <form onSubmit={handleApplyCoupon} className="flex gap-2">
            <input
              type="text"
              value={couponInput}
              onChange={(e) => {
                setCouponInput(e.target.value.toUpperCase());
                setCouponError(null);
              }}
              placeholder="Enter coupon code"
              className="flex-1 px-3 py-2 rounded-xl border border-slate-200 text-xs font-mono font-bold text-slate-900 uppercase focus:outline-none focus:ring-2 focus:ring-orange-500"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
            >
              Apply
            </button>
          </form>
          {couponError && <p className="text-[11px] font-semibold text-rose-600">{couponError}</p>}

          <div className="space-y-2">
            {discountOffers.map((offer) => {
              const eligible = subtotal >= Number(offer.minOrderAmount || 0);
              const isApplied = pricing.appliedOffer?.id === offer.id;
              return (
                <button
                  key={offer.id}
                  type="button"
                  disabled={!eligible}
                  onClick={() => {
                    setCouponError(null);
                    if (isApplied) {
                      setSelectedOfferId(null);
                      setAppliedCoupon(null);
                    } else {
                      setSelectedOfferId(offer.id);
                      setAppliedCoupon(offer.couponCode || null);
                    }
                  }}
                  className={`w-full p-2.5 rounded-xl border text-left flex items-center justify-between gap-2 text-xs transition-colors ${
                    isApplied
                      ? 'bg-emerald-50 border-emerald-400 text-emerald-950'
                      : eligible
                      ? 'bg-slate-50 border-slate-200 hover:border-orange-300 text-slate-800 cursor-pointer'
                      : 'bg-slate-50/50 border-slate-100 text-slate-400 cursor-not-allowed'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <span className="font-bold block truncate">{offer.title}</span>
                    {offer.couponCode && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-mono text-slate-500">
                        <Tag className="w-2.5 h-2.5" /> {offer.couponCode}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] font-extrabold flex-shrink-0">
                    {isApplied ? 'Applied ✓' : eligible ? 'Apply' : `Min ₹${offer.minOrderAmount}`}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Bill Details */}
      <div className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-4 sm:p-5 space-y-3">
        <h3 className="font-bold text-sm text-slate-900">Bill Breakdown</h3>
        <div className="space-y-2 text-xs text-slate-600">
          <div className="flex justify-between">
            <span>Item Subtotal</span>
            <span className="font-semibold text-slate-900">₹{pricing.subtotal}</span>
          </div>
          {pricing.discountAmount > 0 && (
            <div className="flex justify-between text-emerald-700 font-semibold">
              <span>
                Offer Discount {pricing.appliedOffer?.couponCode ? `(${pricing.appliedOffer.couponCode})` : ''}
              </span>
              <span>-₹{pricing.discountAmount}</span>
            </div>
          )}
          <div className="flex justify-between">
            <span>Delivery Fee</span>
            {pricing.deliveryFee === 0 ? (
              <span className="font-semibold text-emerald-600">FREE</span>
            ) : (
              <span className="font-semibold text-slate-900">₹{pricing.deliveryFee}</span>
            )}
          </div>
          <div className="flex justify-between">
            <span>Convenience & Platform Fee</span>
            <span className="font-semibold text-emerald-600">FREE</span>
          </div>
        </div>
        <div className="pt-3 border-t border-slate-100 flex justify-between items-center text-sm font-black text-slate-900">
          <span>To Pay</span>
          <span className="text-base text-orange-600">₹{pricing.grandTotal}</span>
        </div>
      </div>

      {/* Closed Shop Warning */}
      {shopDetails && !shopDetails.isOpen && (
        <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center justify-between gap-2">
          <span>{shopDetails.name} is currently closed and not accepting orders.</span>
        </div>
      )}

      {/* Checkout CTA */}
      <div className="pt-2">
        <button
          disabled={Boolean(shopDetails && !shopDetails.isOpen)}
          onClick={() => {
            if (shopDetails && !shopDetails.isOpen) return;
            if (!isAuthenticated && !currentUser) {
              if (typeof window !== 'undefined') {
                sessionStorage.setItem('foodfax_post_login_redirect', '/checkout');
              }
              navigate('/login?redirect=/checkout');
              return;
            }
            if (pricing.appliedOffer?.couponCode) {
              sessionStorage.setItem('foodfax_applied_offer_code', pricing.appliedOffer.couponCode);
            } else {
              sessionStorage.removeItem('foodfax_applied_offer_code');
            }
            navigate('/checkout');
          }}
          className={`w-full py-4 px-6 rounded-2xl font-black text-sm shadow-lg flex items-center justify-center gap-2 transition-all ${
            shopDetails && !shopDetails.isOpen
              ? 'bg-slate-200 text-slate-500 shadow-none cursor-not-allowed'
              : 'bg-orange-600 hover:bg-orange-700 active:scale-[0.98] text-white shadow-orange-600/20 cursor-pointer'
          }`}
        >
          <span>
            {shopDetails && !shopDetails.isOpen
              ? 'Stall Closed • Ordering Paused'
              : `Proceed to Checkout • ₹${pricing.grandTotal}`}
          </span>
          <ArrowRight className="w-5 h-5" />
        </button>
      </div>
    </div>
  );
};
