import React, { useState } from 'react';
import { MenuItem, Shop } from '../../types';
import { useCart } from '../../context/CartContext';
import { VegBadge } from '../common/VegBadge';
import { Plus, Minus, Bookmark, Forward, Check } from 'lucide-react';

const DEFAULT_MENU_IMG =
  'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=600&q=80';

interface MenuItemCardProps {
  item: MenuItem;
  shop: Shop;
  variant?: 'flat' | 'card';
}

export const MenuItemCard: React.FC<MenuItemCardProps> = ({
  item,
  shop,
  variant = 'flat',
}) => {
  const { addItem, updateQuantity, getItemQuantity } = useCart();
  const quantity = getItemQuantity(item.id);
  const [expanded, setExpanded] = useState(false);
  const [bookmarked, setBookmarked] = useState(false);
  const [shared, setShared] = useState(false);

  const hasCustomizations =
    Array.isArray(item.customizationOptions) && item.customizationOptions.length > 0;
  const descriptionText = (item.description || '').trim();
  const canExpandDesc = descriptionText.length > 62;

  const handleShare = async () => {
    const shareText = `${item.name} — ₹${item.price} at ${shop.name}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: item.name, text: shareText, url: window.location.href });
        return;
      }
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(`${shareText} (${window.location.href})`);
      }
      setShared(true);
      setTimeout(() => setShared(false), 1800);
    } catch {
      // ignore cancel
    }
  };

  return (
    <div
      id={`menu-item-${item.id}`}
      className={
        variant === 'flat'
          ? `flex items-start justify-between gap-4 py-5 bg-white min-w-0 ${
              !item.isAvailable ? 'opacity-65' : ''
            }`
          : `flex items-start justify-between gap-4 p-4 bg-white rounded-2xl border border-slate-200/80 min-w-0 ${
              !item.isAvailable ? 'opacity-65' : ''
            }`
      }
    >
      {/* Left Details Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Veg / Non-Veg Square Badge */}
        <div className="flex items-center gap-2 mb-1.5">
          <VegBadge isVeg={item.isVeg} size="sm" />
          {!item.isAvailable && (
            <span className="text-[10px] font-bold uppercase tracking-wider text-rose-600 bg-rose-50 px-2 py-0.5 rounded-full border border-rose-200">
              Sold Out
            </span>
          )}
        </div>

        {/* Dish Title */}
        <h4
          className={`text-[16px] sm:text-[17px] font-extrabold leading-snug tracking-tight ${
            item.isAvailable ? 'text-slate-900' : 'text-slate-500 line-through'
          }`}
        >
          {item.name}
        </h4>

        {/* Real "Highly reordered" Bar (strictly driven by item.isBestseller from DB) */}
        {item.isBestseller && (
          <div className="flex items-center gap-2 mt-1.5">
            <div className="w-12 h-2 rounded-full bg-emerald-100 overflow-hidden flex-shrink-0">
              <div className="w-3/4 h-full rounded-full bg-emerald-700" />
            </div>
            <span className="text-xs font-semibold text-slate-600">Highly reordered</span>
          </div>
        )}

        {/* Price */}
        <p className="text-[15px] sm:text-base font-extrabold text-slate-900 mt-1.5 tabular-nums">
          ₹{item.price}
        </p>

        {/* Description with inline "...more" expand */}
        {descriptionText && (
          <p className="text-[13px] text-slate-500 leading-relaxed mt-1.5">
            {expanded || !canExpandDesc
              ? descriptionText
              : `${descriptionText.slice(0, 62).trim()}...`}
            {canExpandDesc && (
              <button
                type="button"
                onClick={() => setExpanded((e) => !e)}
                className="ml-0.5 font-bold text-slate-800 hover:text-slate-950 cursor-pointer"
              >
                {expanded ? ' less' : 'more'}
              </button>
            )}
          </p>
        )}

        {/* Circular Bookmark & Share Buttons */}
        <div className="flex items-center gap-2.5 mt-3.5">
          <button
            type="button"
            onClick={() => setBookmarked((b) => !b)}
            aria-label={`Bookmark ${item.name}`}
            className={`w-8.5 h-8.5 rounded-full border flex items-center justify-center transition-colors cursor-pointer ${
              bookmarked
                ? 'border-emerald-600 bg-emerald-50 text-emerald-700'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Bookmark className={`w-4 h-4 ${bookmarked ? 'fill-emerald-600' : ''}`} />
          </button>

          <button
            type="button"
            onClick={handleShare}
            aria-label={`Share ${item.name}`}
            className="w-8.5 h-8.5 rounded-full border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 flex items-center justify-center transition-colors cursor-pointer"
          >
            {shared ? (
              <Check className="w-4 h-4 text-emerald-600" />
            ) : (
              <Forward className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>

      {/* Right Image + Overlapping Mint-Green ADD+ Button */}
      <div className="w-[138px] sm:w-[152px] flex-shrink-0 flex flex-col items-center">
        <div className="relative w-[138px] h-[134px] sm:w-[152px] sm:h-[146px] rounded-2xl overflow-hidden bg-slate-100">
          <img
            src={item.image?.trim() ? item.image : DEFAULT_MENU_IMG}
            alt={item.name}
            className={`w-full h-full object-cover ${
              item.isAvailable ? '' : 'grayscale opacity-70'
            }`}
            loading="lazy"
          />
          {!item.isAvailable && (
            <div className="absolute inset-0 bg-slate-900/50 flex items-center justify-center">
              <span className="text-[10px] font-black uppercase text-white tracking-wider">
                Unavailable
              </span>
            </div>
          )}
        </div>

        {/* Overlapping ADD+ / Stepper */}
        <div className="-mt-6 relative z-10 w-[114px] flex flex-col items-center">
          {!item.isAvailable ? (
            <button
              disabled
              className="w-full h-[38px] rounded-xl bg-slate-100 border border-slate-200 text-slate-400 text-xs font-extrabold cursor-not-allowed shadow-sm"
            >
              SOLD OUT
            </button>
          ) : !shop.isOpen ? (
            <button
              id={`add-btn-${item.id}`}
              type="button"
              disabled
              className="w-full h-[40px] rounded-xl border bg-slate-100 border-slate-200 text-slate-500 text-xs font-extrabold tracking-wide cursor-not-allowed shadow-sm"
            >
              CLOSED
            </button>
          ) : quantity === 0 ? (
            <button
              id={`add-btn-${item.id}`}
              type="button"
              onClick={() => addItem(item, shop)}
              className="relative w-full h-[40px] rounded-xl border text-[15px] font-black tracking-wide transition-all shadow-[0_4px_12px_rgba(15,23,42,0.08)] active:scale-95 flex items-center justify-center touch-manipulation bg-[#ECFDF3] border-[#0E9F6E] text-[#047857] hover:bg-[#D1FAE5] cursor-pointer"
            >
              <span>ADD</span>
              <Plus className="w-3.5 h-3.5 stroke-[2.75] absolute top-1 right-1.5" />
            </button>
          ) : (
            <div className="w-full h-[40px] rounded-xl bg-[#047857] text-white border border-[#047857] shadow-[0_4px_12px_rgba(4,120,87,0.28)] flex items-center justify-between px-1.5 touch-manipulation">
              <button
                id={`decrement-${item.id}`}
                type="button"
                onClick={() => updateQuantity(item.id, -1)}
                className="w-8 h-8 rounded-lg hover:bg-emerald-800 flex items-center justify-center active:scale-90 transition-transform cursor-pointer"
                aria-label="Decrease quantity"
              >
                <Minus className="w-4 h-4 stroke-[2.75]" />
              </button>
              <span className="font-black text-sm tabular-nums">{quantity}</span>
              <button
                id={`increment-${item.id}`}
                type="button"
                onClick={() => updateQuantity(item.id, 1)}
                className="w-8 h-8 rounded-lg hover:bg-emerald-800 flex items-center justify-center active:scale-90 transition-transform cursor-pointer"
                aria-label="Increase quantity"
              >
                <Plus className="w-4 h-4 stroke-[2.75]" />
              </button>
            </div>
          )}

          {hasCustomizations && (
            <span className="text-[11px] font-medium text-slate-400 mt-1">
              customisable
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
