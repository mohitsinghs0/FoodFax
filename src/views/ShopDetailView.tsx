import React, { useState, useEffect, useMemo } from 'react';
import { useRouter } from '../context/RouterContext';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { shopService } from '../services/shopService';
import { menuService } from '../services/menuService';
import { offerService } from '../services/offerService';
import { Shop, MenuItem, ShopCategory, ShopOffer } from '../types';
import { MenuItemCard } from '../components/shop/MenuItemCard';
import { FarDistanceNoticeModal, resolveShopEntryNoticeFlags } from '../components/shop/FarDistanceNoticeModal';
import { ShopOffersSheet } from '../components/shop/ShopOffersSheet';
import {
  ArrowLeft,
  MapPin,
  Clock,
  Star,
  Phone,
  Heart,
  Share2,
  AlertCircle,
  Check,
  Bike,
  AlertTriangle,
  Navigation,
  ExternalLink,
  BadgePercent,
  ChevronDown,
  ChevronUp,
  Sparkles,
  Utensils,
  SlidersHorizontal,
  EyeOff,
  RotateCw,
  X,
} from 'lucide-react';
import {
  calculateDistanceKm,
  DEFAULT_CUSTOMER_LOCATION,
  MAX_VISIBLE_RADIUS_KM,
  PRIMARY_NEARBY_RADIUS_KM,
  resolveShopCoordinates,
  buildGoogleMapsDirectionsUrl,
} from '../services/geoService';

interface ShopDetailViewProps {
  shopId: string;
}

interface MenuSection {
  id: string;
  title: string;
  subtitle?: string;
  items: MenuItem[];
}

export const ShopDetailView: React.FC<ShopDetailViewProps> = ({ shopId }) => {
  const { navigate, goBack } = useRouter();
  const { isAuthenticated } = useAuth();
  const { totalItems } = useCart();

  const [shop, setShop] = useState<Shop | null>(null);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [categories, setCategories] = useState<ShopCategory[]>([]);
  const [offers, setOffers] = useState<ShopOffer[]>([]);
  const [onlyVeg, setOnlyVeg] = useState(false);
  const [onlyRecommended, setOnlyRecommended] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [loading, setLoading] = useState(true);
  const [copiedLink, setCopiedLink] = useState(false);

  const [isOffersSheetOpen, setIsOffersSheetOpen] = useState(false);
  const [isMenuSheetOpen, setIsMenuSheetOpen] = useState(false);
  const [isFarNoticeDismissed, setIsFarNoticeDismissed] = useState(false);
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setIsFarNoticeDismissed(false);
    setCollapsedSections({});
    setIsOffersSheetOpen(false);
    setIsMenuSheetOpen(false);
  }, [shopId]);

  useEffect(() => {
    let isMounted = true;
    setLoading(true);

    const safetyTimer = setTimeout(() => {
      if (isMounted) setLoading(false);
    }, 8000);

    const loadShopData = async () => {
      let instantFound: Shop | null = null;
      try {
        const localShops = shopService.getStoredShops();
        const cleanTargetId = decodeURIComponent(String(shopId || '')).toLowerCase().trim();
        const cleanAlpha = cleanTargetId.replace(/[^a-z0-9]/g, '');
        instantFound =
          localShops.find(
            (s) =>
              (s.id && s.id.toLowerCase() === cleanTargetId) ||
              (s.slug && s.slug.toLowerCase() === cleanTargetId) ||
              (s.name && s.name.toLowerCase() === cleanTargetId) ||
              (cleanAlpha && s.id && s.id.toLowerCase().replace(/[^a-z0-9]/g, '') === cleanAlpha) ||
              (cleanAlpha && s.slug && s.slug.toLowerCase().replace(/[^a-z0-9]/g, '') === cleanAlpha) ||
              (cleanAlpha && s.name && s.name.toLowerCase().replace(/[^a-z0-9]/g, '') === cleanAlpha)
          ) || null;

        if (instantFound && isMounted) {
          setShop(instantFound);
          setLoading(false);
          const shopIdLower = instantFound.id.toLowerCase();
          const shopSlugLower = (instantFound.slug || '').toLowerCase();
          const cachedMenu = menuService.getStoredItems().filter((i) => {
            const sid = (i.shopId || '').toLowerCase().trim();
            return sid === shopIdLower || (shopSlugLower && sid === shopSlugLower);
          });
          if (cachedMenu.length > 0) setMenuItems(cachedMenu);
          setCategories(menuService.getStoredCategories());
          setIsSaved(shopService.isShopSaved(instantFound.id));
        }
      } catch {
        // ignore cache error
      }

      try {
        let foundShop = await shopService.getShopById(shopId);
        if (!foundShop && instantFound) foundShop = instantFound;

        if (foundShop && isMounted) {
          setShop(foundShop);
          const [items, cats, liveOffers] = await Promise.all([
            menuService.getMenuItems(foundShop.id, foundShop.slug).catch(() => []),
            shopService.getCategories().catch(() => []),
            offerService.getShopOffers(foundShop.id).catch(() => []),
          ]);
          if (isMounted) {
            setMenuItems(items || []);
            setCategories(cats || []);
            setOffers(liveOffers || []);
            setIsSaved(shopService.isShopSaved(foundShop.id));
          }
        }
      } catch (err) {
        console.error('Failed to load shop details:', err);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    loadShopData();

    const unsubscribeShops = shopService.subscribeToShops((updatedShops) => {
      if (!isMounted) return;
      const cleanId = String(shopId || '').trim().toLowerCase();
      const matched = updatedShops.find(
        (s) =>
          String(s.id || '').trim().toLowerCase() === cleanId ||
          String(s.slug || '').trim().toLowerCase() === cleanId
      );
      if (matched) {
        setShop(matched);
      }
    });

    return () => {
      isMounted = false;
      clearTimeout(safetyTimer);
      unsubscribeShops();
    };
  }, [shopId]);

  const handleToggleSaved = () => {
    if (!shop) return;
    if (!isAuthenticated) {
      navigate(`/login?redirect=${encodeURIComponent(`/shop/${shop.slug}`)}`);
      return;
    }
    const saved = shopService.toggleSaveShop(shop.id);
    setIsSaved(saved);
  };

  const handleShare = () => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    }
  };

  const distanceKm = useMemo(() => {
    if (!shop) return undefined;
    let customerLoc = DEFAULT_CUSTOMER_LOCATION;
    try {
      const saved = localStorage.getItem('foodfax_active_location');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.latitude && parsed.longitude) customerLoc = parsed;
      }
    } catch {
      // ignore
    }

    const sLat = shop.latitude || shop.location?.latitude;
    const sLng = shop.longitude || shop.location?.longitude;
    if (customerLoc.latitude && customerLoc.longitude && sLat && sLng) {
      return calculateDistanceKm(customerLoc.latitude, customerLoc.longitude, sLat, sLng);
    }
    return shop.location?.distanceKm;
  }, [shop]);

  const entryNotice = useMemo(
    () =>
      resolveShopEntryNoticeFlags({
        distanceKm,
        acceptsDelivery: shop?.acceptsDelivery,
        primaryRadiusKm: PRIMARY_NEARBY_RADIUS_KM,
        maxRadiusKm: MAX_VISIBLE_RADIUS_KM,
      }),
    [distanceKm, shop?.acceptsDelivery]
  );

  const isEntryNoticeVisible =
    !loading && Boolean(shop) && !isFarNoticeDismissed && entryNotice.shouldShow;

  const shopCoords = useMemo(() => resolveShopCoordinates(shop), [shop]);

  const directionsUrl = useMemo(() => {
    if (!shop) return 'https://maps.google.com';
    return buildGoogleMapsDirectionsUrl(shopCoords.latitude, shopCoords.longitude, shop.name);
  }, [shop, shopCoords]);

  const filteredItems = useMemo(() => {
    return menuItems.filter((item) => {
      if (onlyVeg && !item.isVeg) return false;
      if (onlyRecommended && !item.isBestseller) return false;
      return true;
    });
  }, [menuItems, onlyVeg, onlyRecommended]);

  // Build clean flat accordion sections strictly from real Supabase menu items
  const menuSections = useMemo<MenuSection[]>(() => {
    if (filteredItems.length === 0) return [];
    const sections: MenuSection[] = [];

    // 1. Recommended for you (real bestseller items)
    const recommended = filteredItems.filter((item) => item.isBestseller);
    if (recommended.length > 0) {
      sections.push({
        id: 'recommended',
        title: 'Recommended for you',
        items: recommended,
      });
    }

    // 2. Items starting at ₹99 (real items priced <= ₹99)
    const under99 = filteredItems.filter((item) => Number(item.price) > 0 && Number(item.price) <= 99);
    if (under99.length > 0) {
      sections.push({
        id: 'under-99',
        title: 'Items starting at ₹99',
        items: under99,
      });
    }

    // 3. Seasonal / Special Tags (only if shop owner set real `specialTag`)
    const specialMap = new Map<string, MenuItem[]>();
    for (const item of filteredItems) {
      const tag = item.specialTag ? String(item.specialTag).trim() : '';
      if (!tag) continue;
      if (!specialMap.has(tag)) specialMap.set(tag, []);
      specialMap.get(tag)!.push(item);
    }
    specialMap.forEach((items, tag) => {
      sections.push({
        id: `special-${tag.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        title: tag,
        items,
      });
    });

    // 4. Real Category Sections
    const categoryNameMap = new Map<string, string>();
    categories.forEach((c) => categoryNameMap.set(c.id, c.name));

    const byCategory = new Map<string, MenuItem[]>();
    for (const item of filteredItems) {
      const catId = item.categoryId || 'menu';
      if (!byCategory.has(catId)) byCategory.set(catId, []);
      byCategory.get(catId)!.push(item);
    }

    byCategory.forEach((items, catId) => {
      const formattedName =
        categoryNameMap.get(catId) ||
        catId
          .replace(/^cat[_-]/i, '')
          .replace(/[_-]/g, ' ')
          .replace(/\b\w/g, (l) => l.toUpperCase()) ||
        'Menu';
      sections.push({
        id: `cat-${catId}`,
        title: formattedName,
        subtitle: shop?.isPureVeg ? `Veg ${formattedName}` : undefined,
        items,
      });
    });

    return sections;
  }, [filteredItems, categories, shop?.isPureVeg]);

  const toggleSection = (sectionId: string) => {
    setCollapsedSections((prev) => ({
      ...prev,
      [sectionId]: !prev[sectionId],
    }));
  };

  const jumpToSection = (sectionId: string) => {
    setCollapsedSections((prev) => ({ ...prev, [sectionId]: false }));
    setIsMenuSheetOpen(false);
    setTimeout(() => {
      const el = document.getElementById(`shop-section-${sectionId}`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-white py-24 text-center text-slate-400">
        <div className="w-8 h-8 border-3 border-emerald-600 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
        <p className="text-sm font-medium">Opening stall menu...</p>
      </div>
    );
  }

  if (!shop) {
    return (
      <div className="min-h-screen bg-white py-16 px-4 max-w-md mx-auto text-center">
        <AlertCircle className="w-12 h-12 text-amber-500 mx-auto mb-3" />
        <h2 className="text-lg font-bold text-slate-900 mb-1">Stall Not Available</h2>
        <p className="text-xs text-slate-500 mb-6">
          The stall you are looking for might be temporarily unavailable or closed.
        </p>
        <button
          onClick={() => navigate('/')}
          className="w-full py-3 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold shadow-xs transition-colors cursor-pointer"
        >
          Explore Nearby Food Spots
        </button>
      </div>
    );
  }

  const primaryOffer = offers[0] || null;
  const hasRealRating = typeof shop.rating === 'number' && shop.rating > 0;
  const activeFilterCount = (onlyVeg ? 1 : 0) + (onlyRecommended ? 1 : 0);

  return (
    <div className="min-h-screen bg-white pb-36">
      <div className="max-w-3xl mx-auto bg-white min-h-screen">
        {/* Restored Shop Hero Banner Photo with Floating Top Controls */}
        <div className="relative h-52 sm:h-64 w-full bg-slate-900 overflow-hidden">
          <img
            src={
              shop.bannerImage && shop.bannerImage.trim() !== ''
                ? shop.bannerImage.trim()
                : shop.image && shop.image.trim() !== ''
                ? shop.image.trim()
                : 'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&w=1200&q=80'
            }
            alt={shop.name}
            className="w-full h-full object-cover opacity-90"
            loading="lazy"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/30 to-black/20" />

          <div className="absolute top-3.5 inset-x-4 flex items-center justify-between">
            <button
              type="button"
              onClick={goBack}
              className="w-9 h-9 rounded-full bg-black/45 hover:bg-black/65 text-white backdrop-blur-md flex items-center justify-center transition-colors cursor-pointer"
              aria-label="Back"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleShare}
                className="w-9 h-9 rounded-full bg-black/45 hover:bg-black/65 text-white backdrop-blur-md flex items-center justify-center transition-colors cursor-pointer"
                aria-label="Share"
              >
                {copiedLink ? <Check className="w-4 h-4 text-emerald-400" /> : <Share2 className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={handleToggleSaved}
                className="w-9 h-9 rounded-full bg-black/45 hover:bg-black/65 text-white backdrop-blur-md flex items-center justify-center transition-colors cursor-pointer"
                aria-label="Save"
              >
                <Heart className={`w-4 h-4 ${isSaved ? 'fill-rose-500 text-rose-500' : 'text-white'}`} />
              </button>
            </div>
          </div>

          <div className="absolute bottom-3.5 inset-x-4 text-white">
            <div className="flex items-center gap-1.5 flex-wrap mb-1">
              <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-orange-500 text-white uppercase tracking-wider">
                {shop.stallType}
              </span>
              {shop.acceptsDelivery ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-50 text-blue-800 border border-blue-200/70 text-[11px] font-semibold">
                <Bike className="w-3.5 h-3.5 text-blue-600" />
                <span>Delivery Available</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-orange-50 text-orange-800 border border-orange-200/70 text-[11px] font-semibold">
                <span>Pickup Only (No Delivery)</span>
              </span>
            )}
            {shop.isPureVeg && (
                <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-emerald-600 text-white uppercase tracking-wider flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-white" /> Pure Veg
                </span>
              )}
              <span
                className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider ${
                  shop.isOpen ? 'bg-emerald-500 text-white' : 'bg-rose-600 text-white'
                }`}
              >
                {shop.isOpen ? 'Open Now' : 'Closed'}
              </span>
            </div>
          </div>
        </div>

        {/* Clean Flat Shop Identity Header */}
        <div className="px-4 pt-4 pb-3 bg-white space-y-2.5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-[22px] sm:text-2xl font-black text-slate-900 tracking-tight leading-tight">
                  {shop.name}
                </h1>
                {!shop.isOpen && (
                  <span className="px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-extrabold uppercase">
                    Closed
                  </span>
                )}
              </div>

              {!shop.isOpen && (
                <div className="mt-2 px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>This stall is currently closed and not accepting orders right now.</span>
                </div>
              )}

              <div className="flex items-center gap-1.5 text-xs text-slate-600 mt-1 flex-wrap">
                <MapPin className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
                {distanceKm !== undefined && (
                  <span className="font-semibold text-slate-800">{distanceKm.toFixed(1)} km</span>
                )}
                <span className="text-slate-300">•</span>
                <span className="truncate max-w-[200px] sm:max-w-sm">
                  {shop.area || shop.location?.address || shop.city || 'Vasai-Virar'}
                </span>
              </div>

              <div className="flex items-center gap-1.5 text-xs text-slate-600 mt-1">
                <Clock className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
                <span className="font-medium text-slate-700">{shop.preparationTimeMinutes} mins</span>
                {shop.contactPhone && (
                  <>
                    <span className="text-slate-300">•</span>
                    <a
                      href={`tel:${shop.contactPhone}`}
                      className="inline-flex items-center gap-1 font-semibold text-slate-700 hover:text-emerald-700"
                    >
                      <Phone className="w-3 h-3" />
                      <span>Call</span>
                    </a>
                  </>
                )}
                <span className="text-slate-300">•</span>
                <a
                  href={directionsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 font-semibold text-emerald-700 hover:underline"
                >
                  <Navigation className="w-3 h-3" />
                  <span>Directions</span>
                  <ExternalLink className="w-2.5 h-2.5" />
                </a>
              </div>
            </div>

            {/* Zomato-style Green Rating Box */}
            {hasRealRating && (
              <div className="flex flex-col items-end flex-shrink-0">
                <div className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#1A6B37] text-white text-xs font-black">
                  <span>{shop.rating.toFixed(1)}</span>
                  <Star className="w-3 h-3 fill-white text-white" />
                </div>
                {shop.totalReviews > 0 && (
                  <span className="text-[11px] text-slate-500 underline decoration-dotted mt-1">
                    {shop.totalReviews}+ orders
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Info Chip Row */}
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 text-[11px] font-semibold">
              <Check className="w-3.5 h-3.5 text-emerald-600" />
              <span>{shop.stallType}</span>
            </span>
            {shop.acceptsDelivery ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-50 text-blue-800 border border-blue-200/70 text-[11px] font-semibold">
                <Bike className="w-3.5 h-3.5 text-blue-600" />
                <span>Delivery Available</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-orange-50 text-orange-800 border border-orange-200/70 text-[11px] font-semibold">
                <span>Pickup Only (No Delivery)</span>
              </span>
            )}
            {shop.isPureVeg && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200/70 text-[11px] font-semibold">
                <span className="w-2 h-2 rounded-full bg-emerald-600" />
                <span>Pure Veg</span>
              </span>
            )}
          </div>

          {/* Far Distance Inline Notice (>2 km) */}
          {distanceKm !== undefined && distanceKm > PRIMARY_NEARBY_RADIUS_KM && (
            <div
              className={`rounded-xl px-3 py-2 text-[11px] flex items-center justify-between gap-2 border ${
                distanceKm <= MAX_VISIBLE_RADIUS_KM
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-rose-50 border-rose-200 text-rose-900'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {distanceKm <= MAX_VISIBLE_RADIUS_KM ? (
                  <Bike className="w-3.5 h-3.5 text-amber-600 flex-shrink-0" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-600 flex-shrink-0" />
                )}
                <span className="truncate font-semibold">
                  {distanceKm <= MAX_VISIBLE_RADIUS_KM
                    ? `Far away (${distanceKm.toFixed(1)} km) • Longer prep/delivery time`
                    : `Beyond 3 km range (${distanceKm.toFixed(1)} km)`}
                </span>
              </div>
              {distanceKm <= MAX_VISIBLE_RADIUS_KM && (
                <button
                  type="button"
                  onClick={() => setIsFarNoticeDismissed(false)}
                  className="font-bold underline flex-shrink-0 cursor-pointer"
                >
                  Info
                </button>
              )}
            </div>
          )}

          {/* Single Offers Strip (Strictly real Supabase `shop_offers` only) */}
          {primaryOffer && (
            <button
              type="button"
              onClick={() => setIsOffersSheetOpen(true)}
              className="w-full pt-3 border-t border-slate-100 flex items-center justify-between gap-3 text-left cursor-pointer group"
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                {primaryOffer.offerType === 'FREE_DELIVERY' ? (
                  <Bike className="w-4 h-4 text-rose-500 flex-shrink-0" />
                ) : primaryOffer.offerType === 'FESTIVAL_SPECIAL' ? (
                  <Sparkles className="w-4 h-4 text-amber-500 flex-shrink-0" />
                ) : (
                  <BadgePercent className="w-4 h-4 text-blue-600 flex-shrink-0" />
                )}
                <span className="text-[13px] font-bold text-slate-800 truncate group-hover:text-emerald-700 transition-colors">
                  {primaryOffer.title}
                </span>
              </div>

              <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 flex-shrink-0">
                <span>
                  {offers.length} {offers.length === 1 ? 'offer' : 'offers'}
                </span>
                <ChevronDown className="w-3.5 h-3.5" />
              </span>
            </button>
          )}
        </div>

        {/* Sticky Filter Chips Bar (Matches Zomato Screenshot Pattern) */}
        <div className="sticky top-[61px] z-10 bg-white border-y border-slate-100 px-4 py-2.5">
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => {
                if (activeFilterCount > 0) {
                  setOnlyVeg(false);
                  setOnlyRecommended(false);
                }
              }}
              className="px-3 py-1.5 rounded-xl border border-slate-300/90 bg-white text-xs font-bold text-slate-800 flex items-center gap-1.5 whitespace-nowrap flex-shrink-0 cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-slate-600" />
              <span>{activeFilterCount > 0 ? `Filters (${activeFilterCount})` : 'Filters'}</span>
            </button>

            <button
              type="button"
              onClick={() => setOnlyVeg((v) => !v)}
              className={`px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 whitespace-nowrap flex-shrink-0 transition-colors cursor-pointer ${
                onlyVeg
                  ? 'bg-emerald-50 border-emerald-700/60 text-slate-900'
                  : 'bg-white border-slate-300/90 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <EyeOff className="w-3.5 h-3.5 text-slate-700" />
              <span>Hide non-veg</span>
              {onlyVeg && <X className="w-3 h-3 text-slate-600" />}
            </button>

            <button
              type="button"
              onClick={() => setOnlyRecommended((v) => !v)}
              className={`px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 whitespace-nowrap flex-shrink-0 transition-colors cursor-pointer ${
                onlyRecommended
                  ? 'bg-emerald-50 border-emerald-700/60 text-emerald-900'
                  : 'bg-white border-slate-300/90 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <RotateCw className="w-3.5 h-3.5 text-emerald-600" />
              <span>Highly reordered</span>
              {onlyRecommended && <X className="w-3 h-3 text-emerald-700" />}
            </button>
          </div>
        </div>

        {/* Flat Full-Width Accordion Sections Separated by Soft Gray Bands */}
        {menuSections.length > 0 ? (
          <div>
            {menuSections.map((section, idx) => {
              const isCollapsed = Boolean(collapsedSections[section.id]);
              return (
                <React.Fragment key={section.id}>
                  {idx > 0 && <div className="h-2.5 bg-slate-100/90 w-full" />}

                  <section
                    id={`shop-section-${section.id}`}
                    className="bg-white scroll-mt-28"
                  >
                    <button
                      type="button"
                      onClick={() => toggleSection(section.id)}
                      className="w-full px-4 pt-4 pb-2 flex items-center justify-between gap-2 text-left cursor-pointer"
                      aria-expanded={!isCollapsed}
                    >
                      <div className="min-w-0">
                        <h2 className="text-[19px] sm:text-xl font-black text-slate-900 tracking-tight leading-snug">
                          {section.title}
                        </h2>
                        {section.subtitle && (
                          <p className="text-xs font-semibold text-slate-500 mt-0.5">
                            {section.subtitle}
                          </p>
                        )}
                      </div>
                      <span className="text-slate-700 flex-shrink-0">
                        {isCollapsed ? (
                          <ChevronDown className="w-5 h-5" />
                        ) : (
                          <ChevronUp className="w-5 h-5" />
                        )}
                      </span>
                    </button>

                    {!isCollapsed && (
                      <div className="px-4 divide-y divide-dashed divide-slate-200">
                        {section.items.map((item) => (
                          <MenuItemCard
                            key={`${section.id}-${item.id}`}
                            item={item}
                            shop={shop}
                            variant="flat"
                          />
                        ))}
                      </div>
                    )}
                  </section>
                </React.Fragment>
              );
            })}
          </div>
        ) : (
          <div className="py-16 px-4 text-center bg-white">
            <p className="text-xs font-semibold text-slate-500">
              {menuItems.length === 0
                ? 'This stall has not added menu items yet.'
                : 'No items match your active filters.'}
            </p>
            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setOnlyVeg(false);
                  setOnlyRecommended(false);
                }}
                className="mt-3 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer"
              >
                Clear filters
              </button>
            )}
          </div>
        )}
      </div>

      {/* Floating Dark "Menu" Jump Button (Matches Zomato Screenshot Bottom-Right Pill) */}
      {menuSections.length > 0 && (
        <button
          type="button"
          onClick={() => setIsMenuSheetOpen(true)}
          className={`fixed right-4 z-30 bg-slate-900 hover:bg-slate-800 active:scale-95 text-white px-4 py-2.5 rounded-2xl shadow-xl flex items-center gap-2 text-sm font-bold transition-all cursor-pointer ${
            totalItems > 0
              ? 'bottom-[calc(9.75rem+env(safe-area-inset-bottom,0px))] md:bottom-24'
              : 'bottom-[calc(5rem+env(safe-area-inset-bottom,0px))] md:bottom-6'
          }`}
        >
          <Utensils className="w-4 h-4" />
          <span>Menu</span>
        </button>
      )}

      {/* Menu Sections Jump Sheet */}
      {isMenuSheetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-[1px] animate-in fade-in duration-150"
          role="dialog"
          aria-modal="true"
          onClick={() => setIsMenuSheetOpen(false)}
        >
          <div
            className="w-full sm:max-w-sm bg-white rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl border border-slate-200 max-h-[70vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-base font-black text-slate-900">Browse Menu</h3>
              <button
                type="button"
                onClick={() => setIsMenuSheetOpen(false)}
                className="p-1.5 rounded-full hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="divide-y divide-slate-100 mt-1">
              {menuSections.map((sec) => (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => jumpToSection(sec.id)}
                  className="w-full py-3 flex items-center justify-between text-left hover:text-emerald-700 cursor-pointer"
                >
                  <span className="text-sm font-bold text-slate-800">{sec.title}</span>
                  <span className="text-xs font-extrabold text-slate-500">{sec.items.length}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Combined No-Delivery & Far-Distance Notice Bottom Sheet */}
      <FarDistanceNoticeModal
        isOpen={isEntryNoticeVisible}
        distanceKm={distanceKm ?? 0}
        shopName={shop.name}
        isFarAway={entryNotice.isFarAway}
        noDelivery={entryNotice.noDelivery}
        tableServiceAvailable={Boolean(shop.tableServiceAvailable)}
        onDismiss={() => setIsFarNoticeDismissed(true)}
      />

      {/* Real Active Offers Bottom Sheet */}
      <ShopOffersSheet
        isOpen={isOffersSheetOpen}
        shopName={shop.name}
        offers={offers}
        onClose={() => setIsOffersSheetOpen(false)}
      />
    </div>
  );
};
