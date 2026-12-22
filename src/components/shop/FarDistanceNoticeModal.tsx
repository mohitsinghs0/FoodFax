import React from 'react';
import { X, Bike, Clock, IndianRupee, MapPin } from 'lucide-react';

interface FarDistanceNoticeModalProps {
  isOpen: boolean;
  distanceKm: number;
  shopName?: string;
  onDismiss: () => void;
}

/**
 * Zomato-style bottom sheet displayed immediately when opening a shop
 * in the 2–3 km extended range from the customer's location.
 */
export const FarDistanceNoticeModal: React.FC<FarDistanceNoticeModalProps> = ({
  isOpen,
  distanceKm,
  shopName,
  onDismiss,
}) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/55 backdrop-blur-[2px] animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-labelledby="far-distance-title"
      onClick={onDismiss}
    >
      <div
        className="w-full sm:max-w-md relative animate-in slide-in-from-bottom-6 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Floating Close Button Above Sheet */}
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Close distance notice"
          className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-slate-800/95 text-white shadow-lg hover:bg-slate-900 transition-colors cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>

        {/* White Bottom Sheet Card */}
        <div className="bg-white rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl border border-slate-200/80">
          {/* Scenic Distance Route Banner */}
          <div className="relative bg-gradient-to-b from-sky-50 via-blue-50/70 to-white px-6 pt-6 pb-5 border-b border-slate-100">
            <div className="flex items-center justify-between gap-2 max-w-[280px] mx-auto">
              <div className="flex flex-col items-center gap-1">
                <div className="w-12 h-12 rounded-2xl bg-rose-500 text-white flex items-center justify-center shadow-md shadow-rose-500/25">
                  <Bike className="w-6 h-6" />
                </div>
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Stall</span>
              </div>

              <div className="flex-1 flex flex-col items-center px-1">
                <span className="text-[11px] font-extrabold text-slate-700 bg-white px-2.5 py-0.5 rounded-full border border-slate-200 shadow-2xs mb-1.5">
                  {distanceKm.toFixed(1)} km away
                </span>
                <div className="w-full h-1.5 rounded-full bg-slate-900/15 overflow-hidden flex items-center">
                  <div className="w-full border-t-2 border-dashed border-slate-700/70" />
                </div>
              </div>

              <div className="flex flex-col items-center gap-1">
                <div className="w-12 h-12 rounded-2xl bg-indigo-900 text-white flex items-center justify-center shadow-md shadow-indigo-900/25">
                  <MapPin className="w-6 h-6" />
                </div>
                <span className="text-[10px] font-bold text-indigo-900 uppercase tracking-wider">You</span>
              </div>
            </div>
          </div>

          {/* Content Body */}
          <div className="px-5 sm:px-6 pt-5 pb-6 space-y-4">
            <div>
              <h2
                id="far-distance-title"
                className="text-xl font-black text-slate-900 tracking-tight leading-snug"
              >
                Your food will come from far away
              </h2>
              {shopName && (
                <p className="text-xs font-medium text-slate-500 mt-1">
                  {shopName} is {distanceKm.toFixed(1)} km from your current location
                </p>
              )}
            </div>

            <div className="space-y-3 pt-1">
              <div className="flex items-start gap-3">
                <div className="w-7 h-7 rounded-full bg-rose-50 text-rose-500 flex items-center justify-center flex-shrink-0 mt-0.5 border border-rose-100">
                  <IndianRupee className="w-3.5 h-3.5" />
                </div>
                <p className="text-xs sm:text-sm text-slate-600 font-medium leading-snug pt-1">
                  Extra distance charges may apply for delivery orders.
                </p>
              </div>

              <div className="flex items-start gap-3">
                <div className="w-7 h-7 rounded-full bg-rose-50 text-rose-500 flex items-center justify-center flex-shrink-0 mt-0.5 border border-rose-100">
                  <Clock className="w-3.5 h-3.5" />
                </div>
                <p className="text-xs sm:text-sm text-slate-600 font-medium leading-snug pt-1">
                  Pickup or delivery may take longer than expected and affect the temperature of your food.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onDismiss}
              className="w-full py-3.5 rounded-2xl bg-emerald-700 hover:bg-emerald-800 active:scale-[0.99] text-white text-sm font-extrabold shadow-sm transition-all cursor-pointer mt-2"
            >
              Okay, got it!
            </button>

            <div className="mx-auto w-24 h-1 rounded-full bg-slate-200 sm:hidden" />
          </div>
        </div>
      </div>
    </div>
  );
};
