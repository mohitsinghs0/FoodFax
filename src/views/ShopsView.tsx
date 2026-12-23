import React, { useState, useEffect, useMemo } from 'react';
import { useRouter } from '../context/RouterContext';
import { useAuth } from '../context/AuthContext';
import { shopService } from '../services/shopService';
import { bucketByShopRadius, MAX_VISIBLE_RADIUS_KM, PRIMARY_NEARBY_RADIUS_KM } from '../services/geoService';
import { Shop, StallType } from '../types';
import { ShopCard } from '../components/shop/ShopCard';
import { Store, Search, Filter, MapPin, Sparkles, ArrowLeft, Bike } from 'lucide-react';

const STALL_TYPES: (StallType | 'All')[] = [
  'All',
  'Thela / Food Stall',
  'College Canteen',
  'Tea Tapri',
  'Fast Food Counter',
  'Sandwich Cart',
  'Juice Point',
  'Chaat Cart',
  'Tiffin Cart',
];

export const ShopsView: React.FC = () => {
  const { navigate, goBack } = useRouter();
  const { currentUser } = useAuth();
  const isRealUser = Boolean(
    currentUser && !currentUser.isDemo && currentUser.id !== 'demo-customer-001' && currentUser.id !== 'demo-owner-001'
  );

  const [shops, setShops] = useState<Shop[]>(() => {
    try {
      const raw = localStorage.getItem('foodfax_active_location');
      if (raw) {
        const p = JSON.parse(raw);
        if (p.confirmed && p.latitude && p.longitude && Math.abs(p.latitude) > 0.01) {
          return shopService.getStoredShops(true);
        }
      }
      if (currentUser?.latitude && currentUser?.longitude) {
        return shopService.getStoredShops(true);
      }
    } catch {}
    return [];
  });
  const [loading, setLoading] = useState(false);
  const [selectedStallType, setSelectedStallType] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [onlyVeg, setOnlyVeg] = useState(false);

  useEffect(() => {
    const loadShops = async () => {
      setLoading(true);
      try {
        let userCoords: { latitude: number; longitude: number } | undefined;
        try {
          const raw = localStorage.getItem('foodfax_active_location');
          if (raw) {
            const p = JSON.parse(raw);
            if (p.confirmed && p.latitude && p.longitude && Math.abs(p.latitude) > 0.01) {
              userCoords = { latitude: p.latitude, longitude: p.longitude };
            }
          }
        } catch {}
        if (!userCoords && currentUser?.latitude && currentUser?.longitude) {
          userCoords = { latitude: currentUser.latitude, longitude: currentUser.longitude };
        }
        if (!userCoords) {
          setShops([]);
          return;
        }
        const loaded = await shopService.getNearbyShops(undefined, undefined, userCoords, true);
        setShops(loaded);
      } catch (err) {
        console.error('Failed to load shops:', err);
      } finally {
        setLoading(false);
      }
    };
    loadShops();

    // Live subscription: removes stall if deleted from database (only once location is confirmed)
    const unsubscribe = shopService.subscribeToShops((updated) => {
      let hasCoords = Boolean(currentUser?.latitude && currentUser?.longitude);
      if (!hasCoords) {
        try {
          const raw = localStorage.getItem('foodfax_active_location');
          if (raw) {
            const p = JSON.parse(raw);
            hasCoords = Boolean(p.confirmed && p.latitude && p.longitude && Math.abs(p.latitude) > 0.01);
          }
        } catch {}
      }
      if (hasCoords) {
        setShops(updated);
      }
    });

    return () => {
      unsubscribe();
    };
  }, [currentUser?.latitude, currentUser?.longitude]);

  const filteredShops = useMemo(() => {
    const matching = shops.filter((s) => {
      const dist = s.location?.distanceKm ?? 999;
      if (dist > MAX_VISIBLE_RADIUS_KM) return false;
      const matchType = selectedStallType === 'All' || s.stallType === selectedStallType;
      const matchSearch =
        !searchQuery ||
        (s.name && s.name.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (s.location?.address && s.location.address.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (s.location?.landmark && s.location.landmark.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (s.tagline && s.tagline.toLowerCase().includes(searchQuery.toLowerCase()));
      const matchOpen = !onlyOpen || s.isOpen;
      const matchVeg = !onlyVeg || s.isPureVeg;

      return matchType && matchSearch && matchOpen && matchVeg;
    });

    return matching.sort((a, b) => (a.location?.distanceKm ?? 999) - (b.location?.distanceKm ?? 999));
  }, [shops, selectedStallType, searchQuery, onlyOpen, onlyVeg]);

  const radiusBuckets = useMemo(
    () => bucketByShopRadius(filteredShops, PRIMARY_NEARBY_RADIUS_KM, MAX_VISIBLE_RADIUS_KM),
    [filteredShops]
  );

  return (
    <div className="py-4 sm:py-6 px-3.5 sm:px-6 max-w-6xl mx-auto space-y-5 sm:space-y-6 pb-28 sm:pb-12 min-w-0 overflow-x-hidden">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
          <button
            onClick={goBack}
            className="p-2 sm:p-2.5 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-600 transition-colors flex-shrink-0"
            aria-label="Go back"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="text-lg sm:text-2xl font-black text-slate-900 tracking-tight flex items-center gap-2 truncate">
              <Store className="w-5 h-5 sm:w-6 sm:h-6 text-orange-500 flex-shrink-0" />
              <span className="truncate">All Food Stalls</span>
            </h1>
            <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5 truncate">
              Browse authentic local thelas, tapris, college canteens & food kiosks
            </p>
          </div>
        </div>

        {/* Quick Search */}
        <div className="relative w-full sm:w-72 flex-shrink-0">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search stall name or place..."
            className="w-full pl-10 pr-4 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-500"
          />
        </div>
      </div>

      {/* Filter Chips Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 pt-1 border-t border-slate-200/80 w-full min-w-0">
        {/* Stall Types Horizontal Scroll */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 w-full min-w-0">
          {STALL_TYPES.map((t) => (
            <button
              key={t}
              onClick={() => setSelectedStallType(t)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all flex-shrink-0 ${
                selectedStallType === t
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        {/* Toggles */}
        <div className="flex items-center gap-2 flex-shrink-0">
          <button
            onClick={() => setOnlyOpen(!onlyOpen)}
            className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition-all ${
              onlyOpen
                ? 'bg-orange-50 border-orange-500 text-orange-700'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            Open Now
          </button>
          <button
            onClick={() => setOnlyVeg(!onlyVeg)}
            className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition-all flex items-center gap-1.5 ${
              onlyVeg
                ? 'bg-emerald-50 border-emerald-500 text-emerald-700'
                : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            <span className="w-2 h-2 rounded-full bg-emerald-600" />
            Pure Veg
          </button>
        </div>
      </div>

      {/* Grid of Shops (0–2 km Primary, 2–3 km Extended, >3 km Hidden) */}
      {loading ? (
        <div className="py-20 text-center text-slate-400">
          <div className="w-8 h-8 border-3 border-orange-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm font-medium">Loading food stalls...</p>
        </div>
      ) : radiusBuckets.visible.length > 0 ? (
        <div className="space-y-6">
          {radiusBuckets.within2Km.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm sm:text-base font-black text-slate-900 flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-emerald-600" />
                  <span>Within 2 km ({radiusBuckets.within2Km.length})</span>
                </h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
                {radiusBuckets.within2Km.map((shop) => (
                  <ShopCard key={shop.id} shop={shop} />
                ))}
              </div>
            </section>
          )}

          {radiusBuckets.between2And3Km.length > 0 && (
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm sm:text-base font-black text-slate-900 flex items-center gap-1.5">
                  <Bike className="w-4 h-4 text-amber-600" />
                  <span>2–3 km Away ({radiusBuckets.between2And3Km.length})</span>
                </h2>
                <span className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                  Slightly farther
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
                {radiusBuckets.between2And3Km.map((shop) => (
                  <ShopCard key={shop.id} shop={shop} />
                ))}
              </div>
            </section>
          )}
        </div>
      ) : (
        <div className="py-16 text-center bg-white rounded-2xl border border-slate-200/80 p-8 max-w-md mx-auto">
          <Store className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <h3 className="font-bold text-slate-800 text-base mb-1">No stalls within 3 km</h3>
          <p className="text-xs text-slate-500 mb-4">
            We show registered FoodFax stalls within 3 km of your location. Try clearing filters or updating your area.
          </p>
          <button
            onClick={() => {
              setSelectedStallType('All');
              setSearchQuery('');
              setOnlyOpen(false);
              setOnlyVeg(false);
            }}
            className="px-4 py-2 bg-orange-500 text-white rounded-xl text-xs font-bold shadow-xs hover:bg-orange-600"
          >
            Clear All Filters
          </button>
        </div>
      )}
    </div>
  );
};
