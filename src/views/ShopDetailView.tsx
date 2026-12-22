import React, { useState, useEffect, useMemo } from 'react';
import { useRouter } from '../context/RouterContext';
import { useAuth } from '../context/AuthContext';
import { shopService } from '../services/shopService';
import { menuService } from '../services/menuService';
import { offerService } from '../services/offerService';
import { Shop, MenuItem, ShopCategory, ShopOffer } from '../types';
import { MenuItemCard } from '../components/shop/MenuItemCard';
import { FarDistanceNoticeModal } from '../components/shop/FarDistanceNoticeModal';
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
  CheckCircle2,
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
  badge?: string;
  items: MenuItem[];
}

export const ShopDetailView: React.FC<ShopDetailViewProps> = ({ shopId }) => {
  const { navigate, goBack } = useRouter();
  const { isAuthenticated } = useAuth();

  const [shop, setShop] = useState<Shop | null>(null);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [categories, setCategories] = useState<ShopCategory[]>([]);
  const [offers, setOffers] = useState<ShopOffer[]>([]);
  const [onlyVeg, setOnlyVeg] = useState(false);
  const [onlyBestseller, setOnlyBestseller] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [loading, setLoading] = useState(true);
  const [copiedLink, setCopiedLink] = useState(false);

  const [isOffersSheetOpen, setIsOffersSheetOpen] = useState(false);
  const [isFarNoticeDismissed, setIsFarNoticeDismissed] = useState(false);
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setIsFarNoticeDismissed(false);
    setCollapsedSections({});
    setIsOffersSheetOpen(false);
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

    return () => {
      isMounted = false;
      clearTimeout(safetyTimer);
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

  const isFarAwayNoticeVisible =
    !loading &&
    Boolean(shop) &&
    !isFarNoticeDismissed &&
    distanceKm !== undefined &&
    distanceKm > PRIMARY_NEARBY_RADIUS_KM &&
    distanceKm <= MAX_VISIBLE_RADIUS_KM;

  const shopCoords = useMemo(() => resolveShopCoordinates(shop), [shop]);

  const directionsUrl = useMemo(() => {
    if (!shop) return 'https://maps.google.com';
    return buildGoogleMapsDirectionsUrl(shopCoords.latitude, shopCoords.longitude, shop.name);
  }, [shop, shopCoords]);

  const filteredItems = useMemo(() => {
    return menuItems.filter((item) => {
      if (onlyVeg && !item.isVeg) return false;
      if (onlyBestseller && !item.isBestseller) return false;
      return true;
    });
  }, [menuItems, onlyVeg, onlyBestseller]);

  // Build Zomato-style accordion sections strictly from real Supabase menu items (zero fake items!)
  const menuSections = useMemo<MenuSection[]>(() => {
    if (filteredItems.length === 0) return [];
    const sections: MenuSection[] = [];

    // 1. Recommended for you (real bestseller items only)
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

    // 3. Seasonal / Festival Specials (only when shop owner tags items with `specialTag`)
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
        badge: 'Special',
        items,
      });
    });

    // 4. Real category accordions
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
        items,
      });
    });

    return sections;
  }, [filteredItems, categories]);

  const toggleSection = (sectionId: string) => {
    setCollapsedSections((prev) => ({
      ...prev,
      [sectionId]: !prev[sectionId],
    }));
  };

  if (loading) {
    return (
      <div className="py-24 text-center text-slate-400">
        <div className="w-8 h-8 border-3 border-orange-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
        <p className="text-sm font-medium">Opening stall menu...</p>
      </div>
    );
  }

  if (!shop) {
    return (
      <div className="py-16 px-4 max-w-md mx-auto text-center bg-white rounded-3xl border border-slate-200 mt-6 p-8 shadow-xs">
        <AlertCircle className="w-12 h-12 text-amber-500 mx-auto mb-3" />
        <h2 className="text-lg font-bold text-slate-900 mb-1">Stall Not Available</h2>
        <p className="text-xs text-slate-500 mb-6">
          The stall you are looking for might be temporarily unavailable or closed.
        </p>
        <button
          onClick={() => navigate('/')}
          className="w-full py-3 bg-orange-600 hover:bg-orange-700 text-white rounded-xl text-xs font-bold shadow-xs transition-colors"
        >
          Explore Nearby Food Spots
        </button>
      </div>
    );
  }

  const primaryOffer = offers[0] || null;
  const hasRealRating = typeof shop.rating === 'number' && shop.rating > 0;

  return (
    <div className="pb-28 bg-[#F8F9FA] min-h-screen">
      {/* Compact Hero Cover with Floating Controls */}
      <div className="relative h-44 sm:h-60 w-full bg-slate-900 overflow-hidden">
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
        <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/25 to-black/20" />

        <div className="absolute top-3.5 inset-x-4 sm:inset-x-8 max-w-5xl mx-auto flex items-center justify-between">
          <button
            onClick={goBack}
            className="p-2.5 rounded-full bg-white/95 hover:bg-white text-slate-900 shadow-md transition-colors cursor-pointer"
            aria-label="Back"
          >
            <ArrowLeft className="w-4.5 h-4.5" />
          </button>

          <div className="flex items-center gap-2">
            <button
              onClick={handleShare}
              className="p-2.5 rounded-full bg-white/95 hover:bg-white text-slate-900 shadow-md transition-colors cursor-pointer"
              aria-label="Share"
            >
              {copiedLink ? <Check className="w-4.5 h-4.5 text-emerald-600" /> : <Share2 className="w-4.5 h-4.5" />}
            </button>
            <button
              onClick={handleToggleSaved}
              className="p-2.5 rounded-full bg-white/95 hover:bg-white text-slate-900 shadow-md transition-colors cursor-pointer"
              aria-label="Save"
            >
              <Heart className={`w-4.5 h-4.5 ${isSaved ? 'fill-rose-500 text-rose-500' : 'text-slate-800'}`} />
            </button>
          </div>
        </div>
      </div>

      {/* Zomato-Style Clean White Header Card */}
      <div className="bg-white border-b border-slate-200/80 shadow-2xs">
        <div className="max-w-5xl mx-auto px-4 sm:px-8 pt-4 pb-4 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight leading-tight">
                  {shop.name}
                </h1>
                <span
                  className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider ${
                    shop.isOpen ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-700 border border-rose-200'
                  }`}
                >
                  {shop.isOpen ? 'Open' : 'Closed'}
                </span>
              </div>

              {/* Location & Distance Line */}
              <div className="flex items-center gap-1.5 text-xs text-slate-600 mt-1 flex-wrap">
                <MapPin className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
                {distanceKm !== undefined && (
                  <span className="font-bold text-slate-800">{distanceKm.toFixed(1)} km</span>
                )}
                <span className="text-slate-300">•</span>
                <span className="truncate max-w-[200px] sm:max-w-sm">
                  {shop.area || shop.location?.address || shop.city || 'Vasai-Virar'}
                </span>
              </div>

              {/* Prep Time Line */}
              <div className="flex items-center gap-1.5 text-xs text-slate-600 mt-1">
                <Clock className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
                <span className="font-semibold text-slate-700">{shop.preparationTimeMinutes} mins</span>
                {shop.tagline && (
                  <>
                    <span className="text-slate-300">•</span>
                    <span className="truncate text-slate-500 max-w-[180px] sm:max-w-md">{shop.tagline}</span>
                  </>
                )}
              </div>
            </div>

            {/* Rating Pill Badge */}
            {hasRealRating && (
              <div className="flex flex-col items-end flex-shrink-0">
                <div className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-700 text-white text-xs font-black shadow-xs">
                  <span>{shop.rating.toFixed(1)}</span>
                  <Star className="w-3 h-3 fill-white text-white" />
                </div>
                {shop.totalReviews > 0 && (
                  <span className="text-[10px] font-semibold text-slate-500 underline decoration-dotted mt-1">
                    {shop.totalReviews}+ ratings
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Info Pills Row */}
          <div className="flex items-center gap-2 flex-wrap pt-0.5">
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 text-[11px] font-semibold">
              <CheckCircle2 className="w-3 h-3 text-emerald-600" />
              <span>{shop.stallType}</span>
            </span>

            {shop.isPureVeg && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-semibold">
                <span className="w-2 h-2 rounded-full bg-emerald-600" />
                <span>Pure Veg</span>
              </span>
            )}

            {shop.contactPhone && (
              <a
                href={`tel:${shop.contactPhone}`}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-bold transition-colors"
              >
                <Phone className="w-3 h-3 text-orange-600" />
                <span>Call</span>
              </a>
            )}

            <a
              href={directionsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-orange-50 border border-orange-200 hover:bg-orange-100 text-orange-700 text-[11px] font-bold transition-colors"
            >
              <Navigation className="w-3 h-3" />
              <span>Directions</span>
              <ExternalLink className="w-2.5 h-2.5 opacity-80" />
            </a>
          </div>

          {/* Far Distance Inline Tag (if > 2 km) */}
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
                    ? `Far away (${distanceKm.toFixed(1)} km) • Extra time or distance charges may apply`
                    : `Beyond 3 km delivery/pickup range (${distanceKm.toFixed(1)} km)`}
                </span>
              </div>
              {distanceKm <= MAX_VISIBLE_RADIUS_KM && (
                <button
                  type="button"
                  onClick={() => setIsFarNoticeDismissed(false)}
                  className="font-bold underline flex-shrink-0 cursor-pointer"
                >
                  Details
                </button>
              )}
            </div>
          )}

          {/* Zomato-Style Single Offers Strip (STRICTLY shown only if shop has real active offers) */}
          {primaryOffer && (
            <button
              type="button"
              onClick={() => setIsOffersSheetOpen(true)}
              className="w-full pt-2.5 border-t border-slate-100 flex items-center justify-between gap-3 text-left group cursor-pointer"
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                {primaryOffer.offerType === 'FREE_DELIVERY' ? (
                  <Bike className="w-4 h-4 text-rose-500 flex-shrink-0" />
                ) : primaryOffer.offerType === 'FESTIVAL_SPECIAL' ? (
                  <Sparkles className="w-4 h-4 text-amber-500 flex-shrink-0" />
                ) : (
                  <BadgePercent className="w-4 h-4 text-blue-600 flex-shrink-0" />
                )}
                <span className="text-xs sm:text-sm font-extrabold text-slate-800 truncate group-hover:text-orange-600 transition-colors">
                  {primaryOffer.title}
                </span>
              </div>

              <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-500 group-hover:text-slate-800 flex-shrink-0">
                <span>
                  {offers.length} {offers.length === 1 ? 'offer' : 'offers'}
                </span>
                <ChevronDown className="w-3.5 h-3.5" />
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Compact Filter Chips Row (No inline menu search input!) */}
      <div className="max-w-5xl mx-auto px-4 sm:px-8 pt-3.5 pb-1">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          <button
            type="button"
            onClick={() => setOnlyVeg((v) => !v)}
            className={`px-3.5 py-1.5 rounded-xl border text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap flex-shrink-0 cursor-pointer ${
              onlyVeg
                ? 'bg-emerald-50 border-emerald-500 text-emerald-800 shadow-2xs'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <span className="w-2 h-2 rounded-full bg-emerald-600" />
            <span>{onlyVeg ? 'Veg only ×' : 'Hide non-veg'}</span>
          </button>

          <button
            type="button"
            onClick={() => setOnlyBestseller((v) => !v)}
            className={`px-3.5 py-1.5 rounded-xl border text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap flex-shrink-0 cursor-pointer ${
              onlyBestseller
                ? 'bg-orange-50 border-orange-500 text-orange-800 shadow-2xs'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
            <span>{onlyBestseller ? 'Recommended ×' : 'Recommended'}</span>
          </button>
        </div>
      </div>

      {/* Zomato-Style Grouped Collapsible Accordion Sections */}
      <div className="max-w-5xl mx-auto px-4 sm:px-8 pt-2 space-y-3">
        {menuSections.length > 0 ? (
          menuSections.map((section) => {
            const isCollapsed = Boolean(collapsedSections[section.id]);
            return (
              <section
                key={section.id}
                className="bg-white rounded-2xl border border-slate-200/85 shadow-2xs overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => toggleSection(section.id)}
                  className="w-full px-4 py-3.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50/70 transition-colors cursor-pointer"
                  aria-expanded={!isCollapsed}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <h2 className="text-sm sm:text-base font-black text-slate-900 tracking-tight truncate">
                      {section.title}
                    </h2>
                    {section.badge && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-700 text-[10px] font-bold flex-shrink-0">
                        {section.badge}
                      </span>
                    )}
                    <span className="text-xs font-semibold text-slate-400 flex-shrink-0">
                      ({section.items.length})
                    </span>
                  </div>
                  <span className="text-slate-500 flex-shrink-0">
                    {isCollapsed ? <ChevronDown className="w-4.5 h-4.5" /> : <ChevronUp className="w-4.5 h-4.5" />}
                  </span>
                </button>

                {!isCollapsed && (
                  <div className="px-3.5 pb-4 pt-1 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 gap-3">
                    {section.items.map((item) => (
                      <MenuItemCard key={`${section.id}-${item.id}`} item={item} shop={shop} />
                    ))}
                  </div>
                )}
              </section>
            );
          })
        ) : (
          <div className="py-14 text-center bg-white rounded-2xl border border-slate-200/80 p-8">
            <p className="text-xs font-semibold text-slate-500">
              {menuItems.length === 0
                ? 'This stall has not added menu items yet.'
                : 'No items match your active filters.'}
            </p>
            {(onlyVeg || onlyBestseller) && (
              <button
                type="button"
                onClick={() => {
                  setOnlyVeg(false);
                  setOnlyBestseller(false);
                }}
                className="mt-3 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer"
              >
                Clear filters
              </button>
            )}
          </div>
        )}
      </div>

      {/* Far-Distance Notice Bottom Sheet (2–3 km range) */}
      <FarDistanceNoticeModal
        isOpen={isFarAwayNoticeVisible}
        distanceKm={distanceKm ?? 0}
        shopName={shop.name}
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
