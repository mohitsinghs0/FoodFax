import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useRouter } from '../context/RouterContext';
import { useAuth } from '../context/AuthContext';
import { shopService, isShopSuspendedOrKycPending } from '../services/shopService';
import { orderService } from '../services/orderService';
import { MOCK_CATEGORIES } from '../data/mockData';
import { 
  INDIAN_CITIES, 
  CityPreset, 
  getBrowserLocation, 
  DEFAULT_CUSTOMER_LOCATION,
  PRIMARY_NEARBY_RADIUS_KM,
  MAX_VISIBLE_RADIUS_KM,
  bucketByShopRadius,
  calculateDistanceKm 
} from '../services/geoService';
import { Shop, ShopCategory, Order } from '../types';
import { ShopCard } from '../components/shop/ShopCard';
import { LocationConsentModal } from '../components/common/LocationConsentModal';
import { LocationPickerModal, ActiveLocationSelection } from '../components/common/LocationPickerModal';
import { ImmersiveHeroStage } from '../components/home/ImmersiveHeroStage';
import { addressService } from '../services/addressService';
import { 
  Search, 
  QrCode, 
  Flame, 
  Clock, 
  ArrowRight, 
  Sparkles, 
  Store, 
  Receipt,
  Heart, 
  ChevronRight, 
  ChevronDown, 
  ChevronUp, 
  ChevronLeft,
  Compass, 
  MapPin, 
  SlidersHorizontal, 
  Navigation, 
  X, 
  Check,
  Star,
  UtensilsCrossed,
  ShoppingBag,
  Bike,
  Zap,
  Filter,
  CheckCircle2,
  Sliders,
  Mic
} from 'lucide-react';

interface HomeViewProps {
  onOpenQRScanner: () => void;
}

// Curated high-res imagery for food categories (matching street food platforms)
export function getCategoryVisual(category: { id?: string; name?: string; image?: string; imageUrl?: string }): {
  imageUrl: string;
  cleanName: string;
} {
  // If category already has an explicit custom image from database, use it
  if (category.imageUrl && category.imageUrl.trim() !== '') {
    return { imageUrl: category.imageUrl, cleanName: category.name || 'Food Category' };
  }
  if (category.image && category.image.trim() !== '') {
    return { imageUrl: category.image, cleanName: category.name || 'Food Category' };
  }

  const idStr = String(category.id || '').toLowerCase();
  const nameStr = String(category.name || '').toLowerCase();
  const combined = `${idStr} ${nameStr}`;

  // 1. Signature / Chef's Specials
  if (combined.includes('signat') || combined.includes('special') || combined.includes('chef')) {
    return {
      imageUrl: 'https://images.unsplash.com/photo-1544025162-d76694265947?auto=format&fit=crop&w=300&q=80',
      cleanName: 'Signature Specials',
    };
  }

  // 2. South Indian / Dosa / Idli / Uttapam
  if (combined.includes('south') || combined.includes('dosa') || combined.includes('idli') || combined.includes('uttapam') || combined.includes('sambar')) {
    return {
      imageUrl: 'https://images.unsplash.com/photo-1589301760014-d929f3979dbc?auto=format&fit=crop&w=300&q=80',
      cleanName: 'South Indian',
    };
  }

  // 3. Vada Pav / Batata Vada
  if (combined.includes('vada') || combined.includes('batata')) {
    return {
      imageUrl: 'https://images.unsplash.com/photo-1601050690597-df0568f70950?auto=format&fit=crop&w=300&q=80',
      cleanName: 'Vada Pav',
    };
  }

  // 4. Chaat / Sev Puri / Pani Puri / Bhel
  if (combined.includes('chaat') || combined.includes('pani puri') || combined.includes('sev puri') || combined.includes('bhel')) {
    return {
      imageUrl: 'https://images.unsplash.com/photo-1567188040759-fb8a883dc6d8?auto=format&fit=crop&w=300&q=80',
      cleanName: 'Chaat & Bhel',
    };
  }

  // 5. Chai & Hot Beverages / Tea / Coffee
  if (combined.includes('chai') || combined.includes('tea') || combined.includes('coffee') || combined.includes('kadak')) {
    return {
      imageUrl: 'https://images.unsplash.com/photo-1576092768241-dec231879fc3?auto=format&fit=crop&w=300&q=80',
      cleanName: 'Chai & Tea',
    };
  }

  // 6. Refreshing Drinks / Cold Beverages / Juices / Shakes / Coolers
  if (combined.includes('refresh') || combined.includes('drink') || combined.includes('juice') || combined.includes('cooler') || (combined.includes('beverage') && !combined.includes('chai'))) {
    return {
      imageUrl: 'https://images.unsplash.com/photo-1551024709-8f23befc6f87?auto=format&fit=crop&w=300&q=80',
      cleanName: 'Cold Drinks & Juices',
    };
  }

  // 7. Rolls & Wraps / Frankie
  if (combined.includes('roll') || combined.includes('frankie') || combined.includes('wrap')) {
    return {
      imageUrl: 'https://images.unsplash.com/photo-1626777552726-4a6b54c97e46?auto=format&fit=crop&w=300&q=80',
      cleanName: 'Rolls & Frankie',
    };
  }

  // 8. Thali & Meals / Combos / Tiffin
  if (combined.includes('thali') || combined.includes('meal') || combined.includes('tiffin')) {
    return {
      imageUrl: 'https://images.unsplash.com/photo-1546833999-b9f581a1996d?auto=format&fit=crop&w=300&q=80',
      cleanName: 'Thali & Meals',
    };
  }

  // 9. Desserts & Shakes / Sweets / Ice cream / Kulfi / Falooda
  if (combined.includes('dessert') || combined.includes('shake') || combined.includes('sweet') || combined.includes('kulfi') || combined.includes('falooda') || combined.includes('ice cream')) {
    return {
      imageUrl: 'https://images.unsplash.com/photo-1558961363-fa8fdf82db35?auto=format&fit=crop&w=300&q=80',
      cleanName: 'Desserts & Sweets',
    };
  }

  // 10. Chinese / Noodles / Manchurian / Wok
  if (combined.includes('chinese') || combined.includes('noodle') || combined.includes('manchurian') || combined.includes('wok') || combined.includes('hakka')) {
    return {
      imageUrl: 'https://images.unsplash.com/photo-1585032226651-759b368d7246?auto=format&fit=crop&w=300&q=80',
      cleanName: 'Chinese Wok',
    };
  }

  // 11. Burgers
  if (combined.includes('burger')) {
    return {
      imageUrl: 'https://images.unsplash.com/photo-1568901346375-23c9450c58cd?auto=format&fit=crop&w=300&q=80',
      cleanName: 'Burgers',
    };
  }

  // 12. Sandwiches / Toast
  if (combined.includes('sandwich') || combined.includes('toast')) {
    return {
      imageUrl: 'https://images.unsplash.com/photo-1528735602780-2552fd46c7af?auto=format&fit=crop&w=300&q=80',
      cleanName: 'Sandwiches',
    };
  }

  // 13. Pizza
  if (combined.includes('pizza')) {
    return {
      imageUrl: 'https://images.unsplash.com/photo-1513104890138-7c749659a591?auto=format&fit=crop&w=300&q=80',
      cleanName: 'Pizza',
    };
  }

  // 14. Momos / Dim Sum
  if (combined.includes('momo') || combined.includes('dim sum')) {
    return {
      imageUrl: 'https://images.unsplash.com/photo-1625246333195-78d9c38ad449?auto=format&fit=crop&w=300&q=80',
      cleanName: 'Momos',
    };
  }

  // 15. Biryani / Rice Dishes
  if (combined.includes('biryani') || combined.includes('pulao') || combined.includes('rice')) {
    return {
      imageUrl: 'https://images.unsplash.com/photo-1563379091339-03b21ab4a4f8?auto=format&fit=crop&w=300&q=80',
      cleanName: 'Biryani & Rice',
    };
  }

  // 16. Breakfast / Poha / Upma
  if (combined.includes('breakfast') || combined.includes('poha') || combined.includes('upma') || combined.includes('morning')) {
    return {
      imageUrl: 'https://images.unsplash.com/photo-1626082927389-6cd097cdc6ec?auto=format&fit=crop&w=300&q=80',
      cleanName: 'Breakfast',
    };
  }

  // 17. Fast Food / Pav Bhaji
  if (combined.includes('fast') || combined.includes('pav bhaji')) {
    return {
      imageUrl: 'https://images.unsplash.com/photo-1550547660-d9450f859349?auto=format&fit=crop&w=300&q=80',
      cleanName: 'Fast Food',
    };
  }

  // 18. Snacks / Samosa / Kachori / Starters
  if (combined.includes('snack') || combined.includes('starter') || combined.includes('treat') || combined.includes('samosa') || combined.includes('kachori')) {
    return {
      imageUrl: 'https://images.unsplash.com/photo-1601050690597-df0568f70950?auto=format&fit=crop&w=300&q=80',
      cleanName: 'Snacks & Samosa',
    };
  }

  // Default: Authentic street food plate with crispy snacks
  return {
    imageUrl: 'https://images.unsplash.com/photo-1541518763669-27fef04b14ea?auto=format&fit=crop&w=300&q=80',
    cleanName: category.name || 'Street Food',
  };
}

const CATEGORY_IMAGE_MAP: Record<string, string> = {
  'all': 'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&w=300&q=80',
  'vada-pav': 'https://images.unsplash.com/photo-1601050690597-df0568f70950?auto=format&fit=crop&w=300&q=80',
  'snacks': 'https://images.unsplash.com/photo-1601050690597-df0568f70950?auto=format&fit=crop&w=300&q=80',
  'tea-coffee': 'https://images.unsplash.com/photo-1576092768241-dec231879fc3?auto=format&fit=crop&w=300&q=80',
  'sandwich': 'https://images.unsplash.com/photo-1528735602780-2552fd46c7af?auto=format&fit=crop&w=300&q=80',
  'fast-food': 'https://images.unsplash.com/photo-1550547660-d9450f859349?auto=format&fit=crop&w=300&q=80',
  'juice': 'https://images.unsplash.com/photo-1551024709-8f23befc6f87?auto=format&fit=crop&w=300&q=80',
  'breakfast': 'https://images.unsplash.com/photo-1589301760014-d929f3979dbc?auto=format&fit=crop&w=300&q=80',
  'pizza': 'https://images.unsplash.com/photo-1513104890138-7c749659a591?auto=format&fit=crop&w=300&q=80',
  'burger': 'https://images.unsplash.com/photo-1568901346375-23c9450c58cd?auto=format&fit=crop&w=300&q=80',
  'momos': 'https://images.unsplash.com/photo-1625246333195-78d9c38ad449?auto=format&fit=crop&w=300&q=80',
  'chinese': 'https://images.unsplash.com/photo-1585032226651-759b368d7246?auto=format&fit=crop&w=300&q=80',
  'thali': 'https://images.unsplash.com/photo-1546833999-b9f581a1996d?auto=format&fit=crop&w=300&q=80',
  'rolls': 'https://images.unsplash.com/photo-1626777552726-4a6b54c97e46?auto=format&fit=crop&w=300&q=80',
};

const INITIAL_CATEGORIES: ShopCategory[] = [
  ...MOCK_CATEGORIES,
  { id: 'pizza', name: 'Pizza', iconName: 'Flame', description: 'Cheese street pizzas' },
  { id: 'burger', name: 'Burgers', iconName: 'Store', description: 'Burgers & buns' },
  { id: 'momos', name: 'Momos', iconName: 'Sparkles', description: 'Steamed & fried momos' },
  { id: 'chinese', name: 'Chinese Wok', iconName: 'Utensils', description: 'Hakka noodles & Manchurian' },
  { id: 'thali', name: 'Thali & Meals', iconName: 'Store', description: 'Desi full meal combos' },
];

// Promotional Hero Slides
interface HeroSlide {
  id: string;
  tagline: string;
  title: string;
  highlightText: string;
  description: string;
  actionText: string;
  badge: string;
  bgGradient: string;
  accentBorder: string;
  actionHandler: 'explore' | 'scan' | 'fast';
}

const HERO_SLIDES: HeroSlide[] = [
  {
    id: 'slide-queue',
    tagline: 'PRE-ORDER & TOKEN SYSTEM',
    title: 'Order Ahead.',
    highlightText: 'Skip The Queue.',
    description: 'Beat the counter rush. Order from verified food stalls & pick up freshly prepared food right when your token is ready.',
    actionText: 'Discover Stalls Near You',
    badge: '⚡ Live Queue Tokens',
    bgGradient: 'from-orange-600 via-amber-600 to-orange-700',
    accentBorder: 'border-orange-400/30',
    actionHandler: 'explore',
  },
  {
    id: 'slide-qr',
    tagline: 'CONTACTLESS AT THE COUNTER',
    title: 'Scan. Order.',
    highlightText: 'Collect Piping Hot.',
    description: 'At the canteen or food court? Simply scan the shop QR code to view the live digital menu without crowding the counter.',
    actionText: 'Scan Stall QR Code',
    badge: '📱 QR Counter Ordering',
    bgGradient: 'from-amber-600 via-orange-600 to-rose-600',
    accentBorder: 'border-amber-400/30',
    actionHandler: 'scan',
  },
  {
    id: 'slide-local',
    tagline: 'AUTHENTIC NEIGHBORHOOD FLAVORS',
    title: 'Your Local Street Food,',
    highlightText: 'Ready When You Are.',
    description: 'From iconic Mumbai Vada Pav and wok noodles to cutting chai, find counters within quick walking distance.',
    actionText: 'View Ready Fast Counters',
    badge: '🚶 Walking Distance (≤ 2 km)',
    bgGradient: 'from-slate-900 via-orange-950 to-slate-900',
    accentBorder: 'border-orange-500/40',
    actionHandler: 'fast',
  },
];

export const HomeView: React.FC<HomeViewProps> = ({ onOpenQRScanner }) => {
  const { navigate } = useRouter();
  const { currentUser } = useAuth();

  const isAuthenticated = Boolean(
    currentUser && !currentUser.isDemo && currentUser.id !== 'demo-customer-001' && currentUser.id !== 'demo-owner-001'
  );
  const isRealUser = Boolean(currentUser && !currentUser.isDemo);

  // Discovery & Filtering States
  const [categories, setCategories] = useState<ShopCategory[]>(INITIAL_CATEGORIES);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [distanceFilter, setDistanceFilter] = useState<'2km' | '4km' | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  
  // Quick Filter Chips
  const [onlyOpen, setOnlyOpen] = useState<boolean>(false);
  const [onlyVeg, setOnlyVeg] = useState<boolean>(false);
  const [onlyDineIn, setOnlyDineIn] = useState<boolean>(false);
  const [onlyReadyFast, setOnlyReadyFast] = useState<boolean>(false);
  const [onlyTopRated, setOnlyTopRated] = useState<boolean>(false);

  // Shop & Order Data (Synchronously initialized from storage/cache for 0ms initial paint)
  const [shops, setShops] = useState<Shop[]>(() => {
    try {
      return shopService.getStoredShops(isRealUser);
    } catch {
      return [];
    }
  });
  const [recentOrders, setRecentOrders] = useState<Order[]>([]);
  const [savedShopIds, setSavedShopIds] = useState<string[]>(() => {
    try {
      return shopService.getSavedShopIds();
    } catch {
      return [];
    }
  });
  const [loading, setLoading] = useState(false);

  // Promotional Banner Carousel State
  const [activeSlideIndex, setActiveSlideIndex] = useState(0);
  const heroAutoplayRef = useRef<NodeJS.Timeout | null>(null);

  // Active Location State (LocalStorage backed; NO hardcoded Naigaon East default for new users)
  const [hasConfirmedLocation, setHasConfirmedLocation] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('foodfax_active_location');
      if (saved) {
        const parsed = JSON.parse(saved);
        return Boolean(parsed.confirmed && parsed.latitude && parsed.longitude && Math.abs(parsed.latitude) > 0.01);
      }
    } catch {}
    if (currentUser?.latitude && currentUser?.longitude && currentUser?.area) {
      return true;
    }
    return false;
  });

  const [activeLocation, setActiveLocation] = useState<{
    latitude: number;
    longitude: number;
    area: string;
    city: string;
    mode?: 'live' | 'locked';
    confirmed?: boolean;
    addressId?: string;
  }>(() => {
    try {
      const saved = localStorage.getItem('foodfax_active_location');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.confirmed && parsed.latitude && parsed.longitude && Math.abs(parsed.latitude) > 0.01) {
          return parsed;
        }
      }
    } catch {}
    if (currentUser?.latitude && currentUser?.longitude && currentUser?.area) {
      return {
        latitude: currentUser.latitude,
        longitude: currentUser.longitude,
        area: currentUser.area,
        city: currentUser.city || '',
        mode: 'locked',
        confirmed: true,
      };
    }
    return {
      latitude: 0,
      longitude: 0,
      area: '',
      city: '',
      mode: 'live',
      confirmed: false,
    };
  });

  const [isCityModalOpen, setIsCityModalOpen] = useState(false);
  const [isLocationConsentOpen, setIsLocationConsentOpen] = useState(() => !hasConfirmedLocation);
  const [movedDistanceKm, setMovedDistanceKm] = useState<number | null>(null);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsMessage, setGpsMessage] = useState<string | null>(null);

  // Category horizontal scroll ref
  const categoryScrollRef = useRef<HTMLDivElement>(null);
  const popularScrollRef = useRef<HTMLDivElement>(null);

  // Listen for header location modal trigger
  useEffect(() => {
    const handleOpenModal = () => setIsCityModalOpen(true);
    window.addEventListener('foodfax:open-location-modal', handleOpenModal);
    return () => window.removeEventListener('foodfax:open-location-modal', handleOpenModal);
  }, []);

  // Persist confirmed active location to localStorage & notify Header (never persist unconfirmed defaults)
  useEffect(() => {
    if (!activeLocation.confirmed || !activeLocation.latitude || !activeLocation.longitude) {
      return;
    }
    try {
      localStorage.setItem('foodfax_active_location', JSON.stringify(activeLocation));
      window.dispatchEvent(new CustomEvent('foodfax:location-changed', { detail: activeLocation }));
    } catch {}
  }, [activeLocation]);

  // Passive travelling-user drift check (only when user already granted GPS & mode is live)
  useEffect(() => {
    if (!hasConfirmedLocation || activeLocation.mode === 'locked') {
      setMovedDistanceKm(null);
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.permissions || !navigator.geolocation) {
      return;
    }

    let cancelled = false;
    navigator.permissions
      .query({ name: 'geolocation' as PermissionName })
      .then((perm) => {
        if (cancelled || perm.state !== 'granted') return;
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            if (cancelled) return;
            const drift = calculateDistanceKm(
              activeLocation.latitude,
              activeLocation.longitude,
              pos.coords.latitude,
              pos.coords.longitude
            );
            if (Number.isFinite(drift) && drift >= 0.5) {
              setMovedDistanceKm(drift);
            }
          },
          () => {},
          { enableHighAccuracy: false, timeout: 5000, maximumAge: 60000 }
        );
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [hasConfirmedLocation, activeLocation.mode, activeLocation.latitude, activeLocation.longitude]);

  // Promotional Hero Banner Auto-Play
  useEffect(() => {
    heroAutoplayRef.current = setInterval(() => {
      setActiveSlideIndex((prev) => (prev + 1) % HERO_SLIDES.length);
    }, 6000);

    return () => {
      if (heroAutoplayRef.current) clearInterval(heroAutoplayRef.current);
    };
  }, []);

  // Fetch shops, categories & subscribe to realtime updates
  useEffect(() => {
    let isMounted = true;
    const fetchData = () => {
      // 1. Fetch shops only once the user has confirmed a real location
      if (hasConfirmedLocation && activeLocation.latitude && activeLocation.longitude) {
        shopService.getNearbyShops(
          undefined,
          undefined,
          {
            latitude: activeLocation.latitude,
            longitude: activeLocation.longitude,
          },
          isRealUser
        ).then((allShops) => {
          if (isMounted) {
            setShops(allShops || []);
          }
        }).catch((err) => {
          console.warn('Error fetching nearby shops:', err);
        }).finally(() => {
          if (isMounted) setLoading(false);
        });
      } else {
        setShops([]);
        setLoading(false);
      }

      // 2. Fetch categories asynchronously
      shopService.getCategories().then((cats) => {
        if (!isMounted) return;

        // Deduplicate categories by normalized food theme so user never sees duplicate chips
        const seenNames = new Set<string>();
        const uniqueCats: ShopCategory[] = [];

        for (const cat of cats) {
          const visual = getCategoryVisual(cat);
          const normalizedKey = visual.cleanName.toLowerCase().replace(/[^a-z]/g, '');
          if (!seenNames.has(normalizedKey)) {
            seenNames.add(normalizedKey);
            uniqueCats.push({
              ...cat,
              name: visual.cleanName,
            });
          }
        }

        // Add staple categories if not already represented in database categories
        const staples = [
          { id: 'vada-pav', name: 'Vada Pav', iconName: 'Flame', description: 'Crispy Mumbai vada pav' },
          { id: 'chaat', name: 'Chaat & Bhel', iconName: 'Sparkles', description: 'Sev puri, bhel & pani puri' },
          { id: 'tea-coffee', name: 'Chai & Tea', iconName: 'Coffee', description: 'Kadak cutting chai & coffee' },
          { id: 'rolls', name: 'Rolls & Frankie', iconName: 'Flame', description: 'Kathi rolls & frankies' },
          { id: 'south-indian', name: 'South Indian', iconName: 'Utensils', description: 'Crispy dosa, idli & vada' },
          { id: 'fast-food', name: 'Fast Food', iconName: 'Sparkles', description: 'Pav bhaji, noodles & rolls' },
          { id: 'pizza', name: 'Pizza', iconName: 'Flame', description: 'Cheese street pizzas' },
          { id: 'burger', name: 'Burgers', iconName: 'Store', description: 'Burgers & buns' },
          { id: 'sandwich', name: 'Sandwiches', iconName: 'Layers', description: 'Grilled Bombay toast' },
          { id: 'momos', name: 'Momos', iconName: 'Sparkles', description: 'Steamed & fried momos' },
          { id: 'chinese', name: 'Chinese Wok', iconName: 'Utensils', description: 'Hakka noodles & Manchurian' },
          { id: 'thali', name: 'Thali & Meals', iconName: 'Store', description: 'Desi full meal combos' },
          { id: 'dessert', name: 'Desserts & Sweets', iconName: 'Smile', description: 'Kulfi, gulab jamun & sweets' },
          { id: 'juice', name: 'Cold Drinks & Juices', iconName: 'GlassWater', description: 'Fresh fruit juices & coolers' },
        ];
        staples.forEach((s) => {
          const visual = getCategoryVisual(s);
          const normalizedKey = visual.cleanName.toLowerCase().replace(/[^a-z]/g, '');
          if (!seenNames.has(normalizedKey)) {
            seenNames.add(normalizedKey);
            uniqueCats.push({
              ...s,
              name: visual.cleanName,
            } as ShopCategory);
          }
        });

        setCategories(uniqueCats);
      }).catch(() => {});

      // 3. Fetch recent customer orders in background without delaying shops
      if (currentUser?.id) {
        orderService.getCustomerOrders(currentUser.id).then((orders) => {
          if (isMounted) {
            setRecentOrders(
              orders.filter((o) => !o.isDemo && !o.id.startsWith('ord-100')).slice(0, 3)
            );
          }
        }).catch(() => {});
      }
    };

    fetchData();

    return () => {
      isMounted = false;
    };
  }, [hasConfirmedLocation, activeLocation.latitude, activeLocation.longitude, currentUser?.id, isRealUser]);

  // Subscribe to live shop updates once on mount
  useEffect(() => {
    let isMounted = true;
    const unsubscribeShops = shopService.subscribeToShops((updatedShops) => {
      if (isMounted && Array.isArray(updatedShops)) {
        setShops(updatedShops);
        const liveIds = new Set(updatedShops.map((s) => String(s.id || '').trim().toLowerCase()));
        setRecentOrders((prev) =>
          prev.filter((o) => liveIds.has(String(o.shopId || '').trim().toLowerCase()))
        );
      }
    });

    return () => {
      isMounted = false;
      unsubscribeShops();
    };
  }, []);

  const handleToggleSaved = (shopId: string) => {
    shopService.toggleSaveShop(shopId);
    setSavedShopIds(shopService.getSavedShopIds());
  };

  const handleSelectLocation = (loc: ActiveLocationSelection) => {
    setActiveLocation({
      latitude: loc.latitude,
      longitude: loc.longitude,
      area: loc.area,
      city: loc.city,
      mode: loc.mode,
      confirmed: true,
      addressId: loc.addressId,
    });
    setHasConfirmedLocation(true);
    setMovedDistanceKm(null);
    setIsLocationConsentOpen(false);
    setIsCityModalOpen(false);
    setDistanceFilter('all');
  };

  // Pre-permission Explanatory Location Consent (direct GPS when triggered from picker button)
  const executeGpsDetection = async () => {
    setIsLocationConsentOpen(false);
    setGpsLoading(true);
    setGpsMessage(null);
    try {
      const coords = await getBrowserLocation();
      let areaName = 'Detected Location';
      let cityName = 'Local Area';

      try {
        const res = await fetch(
          `https://nominatim.openstreetmap.org/reverse?format=json&lat=${coords.latitude}&lon=${coords.longitude}&zoom=16&addressdetails=1`,
          { headers: { 'Accept-Language': 'en' } }
        );
        if (res.ok) {
          const data = await res.json();
          const addr = data.address || {};
          areaName =
            addr.suburb ||
            addr.neighbourhood ||
            addr.road ||
            addr.residential ||
            addr.village ||
            data.name ||
            'Detected Location';
          cityName = addr.city || addr.town || addr.county || addr.state_district || 'Local Area';
        }
      } catch (err) {
        console.warn('Reverse geocode fallback:', err);
      }

      const newLoc = {
        latitude: coords.latitude,
        longitude: coords.longitude,
        area: areaName,
        city: cityName,
        mode: 'live' as const,
        confirmed: true,
      };
      setActiveLocation(newLoc);
      setHasConfirmedLocation(true);
      setMovedDistanceKm(null);
      setGpsMessage(`Location set to ${areaName}, ${cityName}`);
      void addressService
        .loadUserLocationData(currentUser)
        .then(({ recentLocations }) =>
          addressService.recordRecentLocation(
            currentUser,
            {
              area: areaName,
              fullAddress: [areaName, cityName].filter(Boolean).join(', '),
              city: cityName,
              latitude: coords.latitude,
              longitude: coords.longitude,
            },
            recentLocations
          )
        )
        .catch(() => {});
      setTimeout(() => {
        setIsCityModalOpen(false);
        setGpsMessage(null);
      }, 700);
    } catch (err: any) {
      setGpsMessage(err?.message || 'Unable to access GPS. Please pick an area manually.');
      if (!hasConfirmedLocation) {
        setIsCityModalOpen(true);
      }
    } finally {
      setGpsLoading(false);
    }
  };

  const handleSearchSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (searchQuery.trim()) {
      navigate(`/search?q=${encodeURIComponent(searchQuery.trim())}`);
    } else {
      navigate('/search');
    }
  };

  const handleSlideAction = (action: HeroSlide['actionHandler']) => {
    if (action === 'scan') {
      onOpenQRScanner();
    } else if (action === 'fast') {
      setOnlyReadyFast(true);
      const spotsElem = document.getElementById('nearby-food-spots-section');
      spotsElem?.scrollIntoView({ behavior: 'smooth' });
    } else {
      const spotsElem = document.getElementById('nearby-food-spots-section');
      spotsElem?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  // Helper to parse prep time minimum
  const getPrepMin = (prepStr?: string): number => {
    if (!prepStr) return 10;
    const match = prepStr.match(/\d+/);
    return match ? parseInt(match[0], 10) : 10;
  };

  // Compute live shop distance and strictly limit visible shops to <= 3 km (0–2 km primary, 2–3 km extended)
  const processedShops = useMemo(() => {
    if (!hasConfirmedLocation || !activeLocation.latitude || !activeLocation.longitude) {
      return [];
    }
    return shops
      .filter(shop => !isShopSuspendedOrKycPending(shop))
      .map(shop => {
        let dist = shop.location?.distanceKm;
        const sLat = shop.latitude || shop.location?.latitude;
        const sLng = shop.longitude || shop.location?.longitude;
        if (activeLocation.latitude && activeLocation.longitude && sLat && sLng) {
          dist = calculateDistanceKm(activeLocation.latitude, activeLocation.longitude, sLat, sLng);
        }
        return {
          ...shop,
          calculatedDistance: dist ?? 999,
        };
      })
      .filter(shop => shop.calculatedDistance <= MAX_VISIBLE_RADIUS_KM)
      .sort((a, b) => (a.calculatedDistance ?? 999) - (b.calculatedDistance ?? 999));
  }, [shops, hasConfirmedLocation, activeLocation.latitude, activeLocation.longitude]);

  // Apply distance, category, and quick filter chips (never show shops beyond 3 km)
  const filteredShops = useMemo(() => {
    return processedShops.filter(shop => {
      // Distance filter within the 3 km ceiling
      if (distanceFilter === '2km' && shop.calculatedDistance > PRIMARY_NEARBY_RADIUS_KM) return false;
      if (distanceFilter === '4km' && shop.calculatedDistance > MAX_VISIBLE_RADIUS_KM) return false;

      // Category filter
      if (selectedCategory !== 'all') {
        const selObj = categories.find((c) => c.id === selectedCategory);
        const selVisual = selObj ? getCategoryVisual(selObj) : null;
        const selKeywords = [
          selectedCategory.toLowerCase(),
          selObj?.name?.toLowerCase() || '',
          selVisual?.cleanName.toLowerCase() || '',
        ].filter(Boolean);

        const hasCat = shop.categories && shop.categories.some((c) => {
          const cl = c.toLowerCase();
          return selKeywords.some((kw) => cl.includes(kw) || kw.includes(cl));
        });

        const nameMatch = selKeywords.some((kw) =>
          shop.name.toLowerCase().includes(kw) || shop.tagline.toLowerCase().includes(kw)
        );

        if (!hasCat && !nameMatch) return false;
      }

      // Quick filter chips
      if (onlyOpen && !shop.isOpen) return false;
      if (onlyVeg && !shop.isPureVeg) return false;
      if (onlyDineIn && !shop.tableServiceAvailable) return false;
      if (onlyReadyFast && getPrepMin(shop.preparationTimeMinutes) > 10) return false;
      if (onlyTopRated && shop.rating < 4.5) return false;

      return true;
    });
  }, [
    processedShops, 
    distanceFilter, 
    selectedCategory, 
    onlyOpen, 
    onlyVeg, 
    onlyDineIn, 
    onlyReadyFast, 
    onlyTopRated
  ]);

  const radiusBuckets = useMemo(
    () => bucketByShopRadius(filteredShops, PRIMARY_NEARBY_RADIUS_KM, MAX_VISIBLE_RADIUS_KM),
    [filteredShops]
  );

  // Distance counts for switchers
  const shopsUnder2km = useMemo(() => 
    processedShops.filter(s => s.calculatedDistance <= PRIMARY_NEARBY_RADIUS_KM).length,
    [processedShops]
  );
  const shopsUnder4km = useMemo(() => 
    processedShops.filter(s => s.calculatedDistance <= MAX_VISIBLE_RADIUS_KM).length,
    [processedShops]
  );

  // "Popular Near You" Rail: High rating within 3 km ceiling
  const popularNearYou = useMemo(() => {
    return processedShops
      .filter(s => (s.rating || 0) >= 4.0 && s.calculatedDistance <= MAX_VISIBLE_RADIUS_KM)
      .sort((a, b) => a.calculatedDistance - b.calculatedDistance)
      .slice(0, 6);
  }, [processedShops]);

  // Contextual Data-Driven Section 1: Best Vada Pav Near You (<= 3 km)
  const vadaPavNearYou = useMemo(() => {
    return processedShops.filter(s => 
      s.calculatedDistance <= MAX_VISIBLE_RADIUS_KM &&
      (s.categories?.includes('vada-pav') || 
       s.name.toLowerCase().includes('vada') || 
       s.tagline.toLowerCase().includes('vada'))
    ).slice(0, 4);
  }, [processedShops]);

  // Contextual Data-Driven Section 2: Quick Bites Near You (≤ 10 mins prep)
  const quickBitesNearYou = useMemo(() => {
    return processedShops.filter(s => 
      s.isOpen && 
      s.calculatedDistance <= 3.0 &&
      getPrepMin(s.preparationTimeMinutes) <= 10
    ).slice(0, 4);
  }, [processedShops]);

  // Active Live Token Banner check
  const activeOrder = recentOrders.find(
    (o) => o.orderStatus === 'PREPARING' || o.orderStatus === 'READY' || o.orderStatus === 'ACCEPTED'
  );

  const activeFiltersCount = [
    onlyOpen, 
    onlyVeg, 
    onlyDineIn, 
    onlyReadyFast, 
    onlyTopRated
  ].filter(Boolean).length;

  const resetAllFilters = () => {
    setSelectedCategory('all');
    setOnlyOpen(false);
    setOnlyVeg(false);
    setOnlyDineIn(false);
    setOnlyReadyFast(false);
    setOnlyTopRated(false);
    setDistanceFilter('2km');
  };

  const handleToggleVeg = () => {
    const next = !onlyVeg;
    setOnlyVeg(next);
    try {
      localStorage.setItem('foodfax_veg_mode_active', String(next));
    } catch {}
    window.dispatchEvent(new CustomEvent('foodfax:veg-mode-changed', { detail: { isVeg: next } }));
  };

  const handleVoiceSearch = () => {
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (SpeechRecognition) {
      try {
        const recognition = new SpeechRecognition();
        recognition.lang = 'en-IN';
        recognition.start();
        recognition.onresult = (event: any) => {
          const transcript = event.results?.[0]?.[0]?.transcript;
          if (transcript) {
            setSearchQuery(transcript);
            navigate(`/search?q=${encodeURIComponent(transcript)}`);
          }
        };
      } catch {
        navigate('/search');
      }
    } else {
      navigate('/search');
    }
  };

  return (
    <div className="pb-24 overflow-x-hidden">
      
      {/* 1. ZOMATO-STYLE IMMERSIVE ANIMATED HERO CANVAS */}
      <ImmersiveHeroStage
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        onSearchSubmit={handleSearchSubmit}
        onVoiceSearch={handleVoiceSearch}
        onlyVeg={onlyVeg}
        onToggleVeg={handleToggleVeg}
        onOpenQRScanner={onOpenQRScanner}
      />

      {/* Main Page Body Container */}
      <div className="max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 space-y-6 sm:space-y-8 pt-4 sm:pt-6">

        {/* Travelling-User Drift Pill */}
        {movedDistanceKm !== null && (
          <div className="rounded-2xl bg-sky-50 border border-sky-200 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs text-sky-950 shadow-2xs">
            <div className="flex items-center gap-2 min-w-0">
              <Navigation className="w-4 h-4 text-sky-600 flex-shrink-0" />
              <span className="truncate font-semibold">
                You moved ~{movedDistanceKm.toFixed(1)} km — refresh nearby stalls?
              </span>
            </div>
            <div className="flex items-center gap-1.5 flex-shrink-0">
              <button
                type="button"
                onClick={executeGpsDetection}
                className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-bold cursor-pointer"
              >
                Refresh
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveLocation((prev) => ({ ...prev, mode: 'locked' }));
                  setMovedDistanceKm(null);
                }}
                className="px-2.5 py-1 rounded-lg bg-white border border-sky-200 text-sky-800 font-bold cursor-pointer"
              >
                Lock Area
              </button>
            </div>
          </div>
        )}

        {/* Locked Area Indicator (for travelling users ordering ahead) */}
        {hasConfirmedLocation && activeLocation.mode === 'locked' && (
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-[11px] font-bold text-amber-900">
            <MapPin className="w-3.5 h-3.5 text-amber-600" />
            <span>Locked to {activeLocation.area}</span>
            <button
              type="button"
              onClick={executeGpsDetection}
              className="underline text-amber-700 hover:text-amber-950 ml-1 cursor-pointer"
            >
              Use live GPS
            </button>
          </div>
        )}
        
        {/* ACTIVE LIVE ORDER TOKEN NOTIFICATION */}
        {currentUser && activeOrder && (
          <section 
            id="active-order-banner"
            aria-label="Active order token callout"
            onClick={() => navigate(`/order/${activeOrder.id}`)}
            className="cursor-pointer bg-gradient-to-r from-orange-600 via-amber-600 to-orange-700 rounded-2xl p-3.5 sm:p-4 text-white shadow-md shadow-orange-600/20 flex items-center justify-between gap-3 hover:brightness-105 transition-all"
          >
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <div className="w-11 h-11 rounded-xl bg-white/20 backdrop-blur-xs flex flex-col items-center justify-center font-black leading-none text-white shrink-0 border border-white/20">
                <span className="text-[8px] uppercase tracking-wider text-orange-200">Token</span>
                <span className="text-sm sm:text-base mt-0.5">{activeOrder.tokenNumber}</span>
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[10px] font-black uppercase tracking-wider bg-white/25 px-2 py-0.5 rounded-md shrink-0">
                    {activeOrder.orderStatus}
                  </span>
                  <span className="text-xs sm:text-sm text-white font-bold truncate">
                    {activeOrder.shopName}
                  </span>
                </div>
                <p className="text-[11px] sm:text-xs text-orange-100 mt-0.5 font-medium truncate">
                  {activeOrder.orderStatus === 'READY'
                    ? 'Your counter order is READY! Tap to view collection code.'
                    : 'Preparing now at the counter. Tap to track queue.'}
                </p>
              </div>
            </div>
            <ChevronRight className="w-5 h-5 text-white/80 shrink-0" />
          </section>
        )}

        {/* 2. FOOD CATEGORY DISCOVERY RAIL (With Circular Visual Food Dishes) */}
      <section aria-label="Food category discovery" className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">
              Explore by Food Category
            </h2>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              Select dishes to filter nearby counters instantly
            </p>
          </div>

          {selectedCategory !== 'all' && (
            <button
              type="button"
              onClick={() => setSelectedCategory('all')}
              className="text-xs font-semibold text-orange-600 hover:text-orange-700 bg-orange-50/90 px-2.5 py-1 rounded-lg border border-orange-200/60 transition-colors"
            >
              Reset to All
            </button>
          )}
        </div>

        {/* Scrollable Category Rail */}
        <div className="relative group">
          <div 
            ref={categoryScrollRef}
            className="flex items-start gap-3 sm:gap-4 overflow-x-auto no-scrollbar pb-2 pt-1 -mx-3.5 px-3.5 sm:mx-0 sm:px-0 scroll-smooth"
          >
            {categories.map((cat) => {
              const isSelected = selectedCategory === cat.id;
              const { imageUrl, cleanName } = getCategoryVisual(cat);
              const displayName = cat.name || cleanName;

              return (
                <button
                  key={cat.id}
                  id={`cat-chip-${cat.id}`}
                  onClick={() => setSelectedCategory(selectedCategory === cat.id ? 'all' : cat.id)}
                  title={displayName}
                  className="flex flex-col items-center gap-2 shrink-0 group/cat focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 rounded-2xl transition-transform active:scale-95 cursor-pointer"
                >
                  {/* Circular Food Photo */}
                  <div className={`relative w-16 h-16 sm:w-20 sm:h-20 rounded-full overflow-hidden transition-all duration-300 ${
                    isSelected 
                      ? 'ring-2 ring-orange-500 ring-offset-2 ring-offset-white shadow-card scale-105' 
                      : 'border border-slate-200/80 shadow-subtle group-hover/cat:border-slate-300 group-hover/cat:shadow-card'
                  }`}>
                    <img
                      src={imageUrl}
                      alt={displayName}
                      className="w-full h-full object-cover group-hover/cat:scale-110 transition-transform duration-300"
                      loading="lazy"
                    />
                    {isSelected && (
                      <div className="absolute inset-0 bg-orange-600/10 pointer-events-none" />
                    )}
                  </div>

                  {/* Category Name */}
                  <span className={`text-[11px] sm:text-xs font-semibold text-center line-clamp-1 max-w-[80px] sm:max-w-[88px] transition-colors ${
                    isSelected ? 'text-orange-600 font-bold' : 'text-slate-700 group-hover/cat:text-slate-900'
                  }`}>
                    {displayName}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* 5. QUICK FILTER CHIPS (Near Me, Open Now, Dine-In, Takeaway, Fast, Pure Veg) */}
      <section aria-label="Discovery filters" className="space-y-2">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 -mx-3.5 px-3.5 sm:mx-0 sm:px-0">
          
          {/* Active Filters Clear Button */}
          {activeFiltersCount > 0 && (
            <button
              type="button"
              onClick={resetAllFilters}
              className="px-3 py-1.5 rounded-full text-xs font-bold bg-slate-900 text-white shrink-0 flex items-center gap-1.5 shadow-xs transition-colors"
            >
              <span>Clear ({activeFiltersCount})</span>
              <X className="w-3 h-3" />
            </button>
          )}

          {/* Near Me (<= 2km) */}
          <button
            type="button"
            onClick={() => setDistanceFilter(distanceFilter === '2km' ? 'all' : '2km')}
            className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-all shrink-0 flex items-center gap-1.5 border ${
              distanceFilter === '2km'
                ? 'bg-orange-50 border-orange-500 text-orange-700 shadow-2xs font-extrabold'
                : 'bg-white border-slate-200/90 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <MapPin className="w-3.5 h-3.5 text-orange-600" />
            <span>Near Me (≤ 2 km)</span>
          </button>

          {/* Open Now */}
          <button
            type="button"
            onClick={() => setOnlyOpen(!onlyOpen)}
            className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-all shrink-0 flex items-center gap-1.5 border ${
              onlyOpen
                ? 'bg-emerald-50 border-emerald-500 text-emerald-800 shadow-2xs font-extrabold'
                : 'bg-white border-slate-200/90 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${onlyOpen ? 'bg-emerald-500' : 'bg-slate-400'}`} />
            <span>Open Now</span>
          </button>

          {/* Dine-In Available */}
          <button
            type="button"
            onClick={() => setOnlyDineIn(!onlyDineIn)}
            className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-all shrink-0 flex items-center gap-1.5 border ${
              onlyDineIn
                ? 'bg-orange-50 border-orange-500 text-orange-700 shadow-2xs font-extrabold'
                : 'bg-white border-slate-200/90 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <UtensilsCrossed className="w-3.5 h-3.5 text-orange-600" />
            <span>Dine-in</span>
          </button>

          {/* Ready Fast (≤ 10 mins) */}
          <button
            type="button"
            onClick={() => setOnlyReadyFast(!onlyReadyFast)}
            className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-all shrink-0 flex items-center gap-1.5 border ${
              onlyReadyFast
                ? 'bg-amber-50 border-amber-500 text-amber-800 shadow-2xs font-extrabold'
                : 'bg-white border-slate-200/90 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Zap className="w-3.5 h-3.5 text-amber-600" />
            <span>Ready Fast (≤ 10m)</span>
          </button>

          {/* Pure Veg */}
          <button
            type="button"
            onClick={() => setOnlyVeg(!onlyVeg)}
            className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-all shrink-0 flex items-center gap-1.5 border ${
              onlyVeg
                ? 'bg-emerald-50 border-emerald-500 text-emerald-800 shadow-2xs font-extrabold'
                : 'bg-white border-slate-200/90 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <span className="w-2 h-2 rounded-xs border border-emerald-600 flex items-center justify-center p-0.2">
              <span className="w-1 h-1 rounded-full bg-emerald-600" />
            </span>
            <span>Pure Veg</span>
          </button>

          {/* Top Rated 4.5+ */}
          <button
            type="button"
            onClick={() => setOnlyTopRated(!onlyTopRated)}
            className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-all shrink-0 flex items-center gap-1.5 border ${
              onlyTopRated
                ? 'bg-amber-50 border-amber-500 text-amber-800 shadow-2xs font-extrabold'
                : 'bg-white border-slate-200/90 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
            <span>Top Rated (4.5+)</span>
          </button>
        </div>
      </section>


      {/* 9. PRIMARY DISCOVERY SECTION: NEARBY FOOD SPOTS */}
      <section id="nearby-food-spots-section" aria-label="Nearby food spots" className="space-y-4 pt-2">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg sm:text-xl md:text-2xl font-black text-slate-900 tracking-tight">
                Nearby Food Spots
              </h2>
              <span className="text-xs font-bold bg-orange-100 text-orange-800 px-2.5 py-0.5 rounded-full">
                {filteredShops.length} available
              </span>
            </div>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              Verified local restaurants, food stalls, canteens & snacks counters
            </p>
          </div>

          {/* Mode Switcher: 2 km Walking vs 4 km Bike/Car vs All */}
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-2xl text-xs font-bold self-start sm:self-auto border border-slate-200/80">
            <button
              type="button"
              onClick={() => setDistanceFilter('2km')}
              className={`px-3 py-1.5 rounded-xl transition-all flex items-center gap-1.5 ${
                distanceFilter === '2km'
                  ? 'bg-white text-orange-600 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>🚶 Walking (2 km)</span>
              {shopsUnder2km > 0 && (
                <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                  distanceFilter === '2km' ? 'bg-orange-100 text-orange-700' : 'bg-slate-200 text-slate-700'
                }`}>
                  {shopsUnder2km}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setDistanceFilter('4km')}
              className={`px-3 py-1.5 rounded-xl transition-all flex items-center gap-1.5 ${
                distanceFilter === '4km'
                  ? 'bg-white text-orange-600 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>🛵 Up to 3 km</span>
              {shopsUnder4km > 0 && (
                <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                  distanceFilter === '4km' ? 'bg-orange-100 text-orange-700' : 'bg-slate-200 text-slate-700'
                }`}>
                  {shopsUnder4km}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setDistanceFilter('all')}
              className={`px-3 py-1.5 rounded-xl transition-all ${
                distanceFilter === 'all'
                  ? 'bg-white text-orange-600 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>All ≤3 km ({processedShops.length})</span>
            </button>
          </div>
        </div>

        {/* Skeleton Loading State or Empty State or Shop Cards Grid */}
        {loading && filteredShops.length === 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="bg-white rounded-3xl border border-slate-200/80 p-4 space-y-3 animate-pulse shadow-xs">
                <div className="w-full h-44 rounded-2xl bg-slate-200" />
                <div className="space-y-2">
                  <div className="w-2/3 h-5 rounded bg-slate-200" />
                  <div className="w-1/2 h-3.5 rounded bg-slate-100" />
                </div>
                <div className="pt-2 flex justify-between">
                  <div className="w-20 h-4 rounded bg-slate-100" />
                  <div className="w-16 h-4 rounded bg-slate-100" />
                </div>
              </div>
            ))}
          </div>
        ) : filteredShops.length === 0 ? (
          <div className="bg-white rounded-3xl border border-slate-200/90 p-8 sm:p-12 text-center space-y-4 shadow-xs">
            <div className="w-16 h-16 mx-auto rounded-3xl bg-orange-50 text-orange-600 flex items-center justify-center border border-orange-100">
              <Store className="w-8 h-8" />
            </div>

            <div className="space-y-1.5 max-w-md mx-auto">
              <h3 className="text-base sm:text-lg font-bold text-slate-900">
                {distanceFilter === '2km'
                  ? 'No food stalls within 2 km walking range'
                  : 'No registered food stalls within 3 km'}
              </h3>
              <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
                {distanceFilter === '2km'
                  ? `No registered food counters found within 2 km of ${activeLocation.area || activeLocation.city}. Check up to 3 km to see slightly farther stalls.`
                  : 'FoodFax shows stalls within 3 km of your current location. Refresh your GPS or try changing area.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
              {distanceFilter === '2km' && shopsUnder4km > 0 && (
                <button
                  type="button"
                  onClick={() => setDistanceFilter('4km')}
                  className="px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold shadow-xs transition-colors flex items-center gap-1.5"
                >
                  <Bike className="w-4 h-4" />
                  <span>Check 2–3 km Range ({shopsUnder4km} stalls)</span>
                </button>
              )}

              {activeFiltersCount > 0 && (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold transition-colors"
                >
                  Reset Active Filters
                </button>
              )}

              <button
                type="button"
                onClick={() => setIsCityModalOpen(true)}
                className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition-colors flex items-center gap-1.5"
              >
                <MapPin className="w-3.5 h-3.5 text-orange-600" />
                <span>Change Area</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            {radiusBuckets.within2Km.length > 0 && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-black text-slate-800 flex items-center gap-1.5">
                    <MapPin className="w-4 h-4 text-emerald-600" />
                    <span>Within 2 km ({radiusBuckets.within2Km.length})</span>
                  </h3>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-5">
                  {radiusBuckets.within2Km.map((shop) => (
                    <ShopCard
                      key={shop.id}
                      shop={shop}
                      isSaved={savedShopIds.includes(shop.id)}
                      onToggleSaved={handleToggleSaved}
                    />
                  ))}
                </div>
              </div>
            )}

            {radiusBuckets.between2And3Km.length > 0 && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-black text-slate-800 flex items-center gap-1.5">
                    <Bike className="w-4 h-4 text-amber-600" />
                    <span>2–3 km Away ({radiusBuckets.between2And3Km.length})</span>
                  </h3>
                  <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800">
                    Slightly farther
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-5">
                  {radiusBuckets.between2And3Km.map((shop) => (
                    <ShopCard
                      key={shop.id}
                      shop={shop}
                      isSaved={savedShopIds.includes(shop.id)}
                      onToggleSaved={handleToggleSaved}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 10. SAVED SHOPS SECTION (If Authenticated or Has Favorites) */}
      {selectedCategory === 'all' && savedShopIds.length > 0 && (
        <section aria-label="Saved stalls" className="space-y-3 pt-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-xl bg-rose-100 text-rose-600 flex items-center justify-center">
                <Heart className="w-4 h-4 fill-rose-600 text-rose-600" />
              </div>
              <h2 className="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight">
                My Saved Stalls
              </h2>
            </div>
            <button
              type="button"
              onClick={() => navigate('/saved')}
              className="text-xs font-bold text-orange-600 hover:text-orange-700"
            >
              View All ({savedShopIds.length})
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {processedShops
              .filter(s => savedShopIds.includes(s.id))
              .slice(0, 3)
              .map(shop => (
                <ShopCard
                  key={`saved-${shop.id}`}
                  shop={shop}
                  isSaved={true}
                  onToggleSaved={handleToggleSaved}
                />
              ))}
          </div>
        </section>
      )}

      </div>

      {/* 11. SELECT YOUR LOCATION / ADD NEW ADDRESS / MAP PIN POPUP MODAL */}
      <LocationPickerModal
        isOpen={isCityModalOpen}
        canClose={hasConfirmedLocation}
        currentUser={currentUser}
        activeLocation={activeLocation}
        gpsLoading={gpsLoading}
        gpsMessage={gpsMessage}
        onClose={() => setIsCityModalOpen(false)}
        onTriggerGps={executeGpsDetection}
        onSelectLocation={handleSelectLocation}
        onRequireSignIn={() => {
          setIsCityModalOpen(false);
          navigate('/login?redirect=/');
        }}
      />

      {/* Pre-Permission Explanatory Location Consent Dialog (Mandatory until set) */}
      <LocationConsentModal
        isOpen={isLocationConsentOpen}
        mandatory={!hasConfirmedLocation}
        onAllow={executeGpsDetection}
        onDeny={() => {
          if (hasConfirmedLocation) setIsLocationConsentOpen(false);
        }}
        onSelectManualCity={() => {
          setIsLocationConsentOpen(false);
          setIsCityModalOpen(true);
        }}
      />

    </div>
  );
};
