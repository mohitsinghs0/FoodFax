import React, { useState } from 'react';
import { X, BadgePercent, Bike, Tag, ChevronDown, ChevronUp, Sparkles, Check, Copy } from 'lucide-react';
import { ShopOffer } from '../../types';
import { formatOfferBadgeText } from '../../utils/cartOffers';

interface ShopOffersSheetProps {
  isOpen: boolean;
  shopName: string;
  offers: ShopOffer[];
  onClose: () => void;
}

/**
 * Zomato-style "Offers at <Shop Name>" bottom sheet rendering ONLY real active offers
 * fetched from Supabase `public.shop_offers`.
 */
export const ShopOffersSheet: React.FC<ShopOffersSheetProps> = ({
  isOpen,
  shopName,
  offers,
  onClose,
}) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  if (!isOpen || offers.length === 0) return null;

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      setTimeout(() => setCopiedCode(null), 2000);
    } catch {
      // ignore
    }
  };

  const renderIcon = (offer: ShopOffer) => {
    if (offer.offerType === 'FREE_DELIVERY') {
      return (
        <div className="w-8 h-8 rounded-full bg-rose-50 text-rose-500 flex items-center justify-center flex-shrink-0 border border-rose-100">
          <Bike className="w-4 h-4" />
        </div>
      );
    }
    if (offer.offerType === 'FESTIVAL_SPECIAL') {
      return (
        <div className="w-8 h-8 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center flex-shrink-0 border border-amber-100">
          <Sparkles className="w-4 h-4" />
        </div>
      );
    }
    return (
      <div className="w-8 h-8 rounded-full bg-blue-50 text-blue-600 flex items-center justify-center flex-shrink-0 border border-blue-100">
        <BadgePercent className="w-4 h-4" />
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/55 backdrop-blur-[2px] animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shop-offers-title"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md relative animate-in slide-in-from-bottom-6 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close offers"
          className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-slate-800/95 text-white shadow-lg hover:bg-slate-900 transition-colors cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="bg-slate-50 rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200/80 max-h-[80vh] flex flex-col overflow-hidden">
          <div className="bg-white px-5 py-4 border-b border-slate-100 flex-shrink-0">
            <h2 id="shop-offers-title" className="text-lg font-black text-slate-900 tracking-tight">
              Offers at {shopName}
            </h2>
          </div>

          <div className="p-4 overflow-y-auto space-y-3">
            <p className="text-xs font-extrabold text-slate-700 px-0.5">
              Stall offers & coupons
            </p>

            {offers.map((offer) => {
              const isExpanded = expandedId === offer.id;
              const badgeText = formatOfferBadgeText(offer);
              const subtitleText =
                offer.subtitle ||
                (offer.minOrderAmount > 0
                  ? `Valid on orders above ₹${offer.minOrderAmount}`
                  : 'Valid on all orders');

              return (
                <div
                  key={offer.id}
                  className="bg-white rounded-2xl border border-slate-200/90 shadow-2xs overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : offer.id)}
                    className="w-full p-3.5 text-left flex items-start gap-3 hover:bg-slate-50/70 transition-colors cursor-pointer"
                  >
                    {renderIcon(offer)}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-extrabold text-slate-900 leading-snug">
                          {offer.title}
                        </h3>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-50 text-rose-600 border border-rose-100 flex-shrink-0 whitespace-nowrap">
                          {badgeText}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {offer.couponCode ? `Use code ${offer.couponCode}` : subtitleText}
                      </p>

                      {offer.couponCode && (
                        <span className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 border border-dashed border-slate-300 text-[11px] font-mono font-bold text-slate-800">
                          <Tag className="w-3 h-3 text-slate-400" />
                          {offer.couponCode}
                        </span>
                      )}
                    </div>
                    <span className="text-slate-400 pt-1 flex-shrink-0">
                      {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                    </span>
                  </button>

                  {isExpanded && (
                    <div className="px-4 pb-3.5 pt-2 border-t border-slate-100 bg-slate-50/50 text-[11px] text-slate-600 space-y-2">
                      <p>{subtitleText}</p>
                      {offer.offerType === 'PERCENT_OFF' && offer.maxDiscountCap ? (
                        <p>Maximum discount: ₹{offer.maxDiscountCap} per order.</p>
                      ) : null}
                      {offer.endsAt && (
                        <p>Valid till: {new Date(offer.endsAt).toLocaleDateString('en-IN')}</p>
                      )}
                      {offer.couponCode && (
                        <button
                          type="button"
                          onClick={() => handleCopyCode(offer.couponCode!)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-bold text-[11px] transition-colors cursor-pointer"
                        >
                          {copiedCode === offer.couponCode ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                              <span>Copied!</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              <span>Copy {offer.couponCode}</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
