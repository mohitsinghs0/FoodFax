import { MenuItem, Order, Shop } from '../../types';
import { MOCK_SHOPS } from '../../data/mockData';

/**
 * Lean public column projections to obey the Anti-Egress Policy and protect
 * internal merchant secrets (never expose upiqrpay_api_key / upiqrpay_webhook_secret / password_hash).
 */
export const SHOP_PUBLIC_COLUMNS = [
  'id',
  'owner_id',
  'name',
  'slug',
  'stall_type',
  'tagline',
  'description',
  'image',
  'banner_image',
  'phone',
  'contact_phone',
  'address',
  'area',
  'city',
  'state',
  'pincode',
  'latitude',
  'longitude',
  'upi_id',
  'opening_time',
  'closing_time',
  'opening_hours',
  'is_open',
  'is_active',
  'kyc_status',
  'is_pure_veg',
  'rating',
  'total_reviews',
  'preparation_time_minutes',
  'featured_item',
  'is_rush_hour',
  'table_service_available',
  'accepts_delivery',
  'delivery_radius_km',
  'delivery_fee_type',
  'delivery_fee_amount',
  'categories',
  'is_online_payment_enabled',
  'merchant_provider',
  'is_demo',
  'created_at',
  'updated_at',
].join(', ');

export const MENU_ITEM_COLUMNS = [
  'id',
  'shop_id',
  'category_id',
  'name',
  'description',
  'price',
  'image',
  'is_veg',
  'is_available',
  'is_bestseller',
  'preparation_time_min',
  'preparation_minutes',
  'display_order',
  'customization_options',
  'is_active',
  'created_at',
  'updated_at',
].join(', ');

export const ORDER_COLUMNS = [
  'id',
  'shop_id',
  'shop_name',
  'shop_image',
  'shop_location',
  'customer_id',
  'customer_name',
  'customer_phone',
  'token_number',
  'order_type',
  'table_number',
  'payment_method',
  'payment_status',
  'order_status',
  'subtotal',
  'total',
  'estimated_preparation_minutes',
  'instructions',
  'cancellation_reason',
  'cancelled_at',
  'cancelled_by',
  'ready_at',
  'completed_at',
  'rating',
  'review_text',
  'reviewed_at',
  'feedback_tags',
  'items',
  'is_demo',
  'created_at',
  'updated_at',
].join(', ');

export const USER_PROFILE_COLUMNS = [
  'id',
  'phone',
  'email',
  'full_name',
  'role',
  'shop_id',
  'latitude',
  'longitude',
  'area',
  'city',
  'photo_url',
  'profile_completed',
  'is_active',
  'created_at',
  'updated_at',
].join(', ');

/**
 * Normalizes a database row or legacy document into standard frontend Shop interface.
 */
export function normalizeShopDoc(data: any): Shop {
  if (!data) {
    return MOCK_SHOPS[0];
  }

  const shopId = data.id || data.slug || 'shop-registered';
  const rawName = (data.name || data.shop_name || data.shopName || data.business_name || data.businessName || '').trim();

  let name = rawName;
  if (!name) {
    if (data.description) {
      name = data.description.split('.')[0].trim();
      name = name.charAt(0).toUpperCase() + name.slice(1);
    } else {
      name = 'Registered Food Stall';
    }
  }

  const desc = data.description || data.tagline || 'Fresh street food made to order';
  const area = data.area || 'Andheri West';
  const city = data.city || 'Mumbai';
  const address = data.address || data.location?.address || 'Street Counter';

  let lat = Number(data.latitude || data.location?.latitude || 19.1197);
  let lng = Number(data.longitude || data.location?.longitude || 72.8464);

  if (!lat || isNaN(lat)) lat = 19.1197;
  if (!lng || isNaN(lng)) lng = 72.8464;

  const image =
    data.image ||
    data.banner_image ||
    data.bannerImage ||
    'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&w=800&q=80';

  return {
    ...data,
    id: shopId,
    slug: data.slug || shopId,
    name,
    stallType: data.stall_type || data.stallType || 'Thela / Food Stall',
    tagline: data.tagline || desc,
    description: desc,
    image,
    bannerImage: data.banner_image || data.bannerImage || image,
    latitude: lat,
    longitude: lng,
    phone: data.phone || data.contact_phone || data.contactPhone || '+91 98200 12345',
    contactPhone: data.contact_phone || data.contactPhone || data.phone || '+91 98200 12345',
    address,
    area,
    city,
    location: {
      address,
      landmark: data.location?.landmark || `${area}, ${city}`,
      distanceKm: Number(data.location?.distanceKm ?? data.distance_km ?? 0.5),
      latitude: lat,
      longitude: lng,
    },
    isOpen: data.is_open !== false && data.isOpen !== false,
    openingTime: data.opening_time || data.openingTime || '8:00 AM',
    closingTime: data.closing_time || data.closingTime || '10:00 PM',
    openingHours: data.opening_hours || data.openingHours || `${data.opening_time || data.openingTime || '8:00 AM'} – ${data.closing_time || data.closingTime || '10:00 PM'}`,
    rating: Number(data.rating) || 4.8,
    totalReviews: Number(data.total_reviews ?? data.totalReviews ?? 24),
    categories: Array.isArray(data.categories) && data.categories.length > 0 ? data.categories : ['fast-food', 'snacks'],
    preparationTimeMinutes: data.preparation_time_minutes || data.preparationTimeMinutes || '5–10',
    isPureVeg: data.is_pure_veg !== undefined ? Boolean(data.is_pure_veg) : (data.isPureVeg !== undefined ? Boolean(data.isPureVeg) : true),
    tableServiceAvailable: Boolean(data.table_service_available ?? data.tableServiceAvailable),
    acceptsDelivery: data.accepts_delivery !== undefined ? Boolean(data.accepts_delivery) : Boolean(data.acceptsDelivery),
    deliveryFeeType: data.delivery_fee_type || data.deliveryFeeType || 'free',
    deliveryFeeAmount: Number(data.delivery_fee_amount ?? data.deliveryFeeAmount ?? 0),
    deliveryRadiusKm: data.delivery_radius_km !== undefined ? Number(data.delivery_radius_km) : (data.deliveryRadiusKm !== undefined ? Number(data.deliveryRadiusKm) : 3.0),
    featuredItem: data.featured_item || data.featuredItem || `${name} Special`,
    isDemo: Boolean(data.is_demo ?? data.isDemo),
    isActive: data.is_active !== undefined ? Boolean(data.is_active) : (data.isActive !== undefined ? Boolean(data.isActive) : true),
    isSuspended: Boolean(data.is_suspended ?? data.isSuspended),
    kycStatus: data.kyc_status || data.kycStatus || (data.status === 'pending_kyc' ? 'pending' : 'approved'),
    status: data.status || (Boolean(data.is_suspended ?? data.isSuspended) ? 'suspended' : 'active'),
    upiId: data.upi_id || data.upiId || undefined,
    isOnlinePaymentEnabled: data.is_online_payment_enabled !== undefined ? Boolean(data.is_online_payment_enabled) : (data.isOnlinePaymentEnabled !== undefined ? Boolean(data.isOnlinePaymentEnabled) : true),
    merchantProvider: data.merchant_provider || data.merchantProvider || 'bharatpe',
  };
}

/**
 * Normalizes a database row into standard frontend Order interface.
 */
export function normalizeOrderDoc(data: any): Order {
  const paymentRow = Array.isArray(data.payments) ? data.payments[0] : data.payments;
  const utrNumber =
    data.utr_number ||
    data.utrNumber ||
    paymentRow?.utr_number ||
    paymentRow?.transaction_id ||
    undefined;

  const rawItems = Array.isArray(data.items) && data.items.length > 0
    ? data.items
    : Array.isArray(data.order_items)
    ? data.order_items.map((it: any) => ({
        id: it.id,
        menuItemId: it.menu_item_id || it.menuItemId || it.id,
        name: it.name,
        price: Number(it.price || 0),
        quantity: Number(it.quantity || 1),
        isVeg: it.is_veg !== undefined ? Boolean(it.is_veg) : Boolean(it.isVeg ?? true),
      }))
    : [];

  return {
    id: data.id,
    shopId: data.shop_id || data.shopId,
    shopName: data.shop_name || data.shopName || 'Food Stall',
    shopImage: data.shop_image || data.shopImage,
    shopLocation: data.shop_location || data.shopLocation || '',
    customerId: data.customer_id || data.customerId || '',
    customerName: data.customer_name || data.customerName || 'Customer',
    customerPhone: data.customer_phone || data.customerPhone || '',
    tokenNumber: data.token_number || data.tokenNumber || '#101',
    orderType: data.order_type || data.orderType || 'TAKEAWAY',
    tableNumber: data.table_number || data.tableNumber,
    deliveryAddress: data.delivery_address || data.deliveryAddress || undefined,
    deliveryLandmark: data.delivery_landmark || data.deliveryLandmark || undefined,
    deliveryOtp: data.delivery_otp || data.deliveryOtp || undefined,
    deliveryStatus: data.delivery_status || data.deliveryStatus || undefined,
    riderId: data.rider_id || data.riderId || undefined,
    riderName: data.rider_name || data.riderName || undefined,
    riderPhone: data.rider_phone || data.riderPhone || undefined,
    paymentMethod: data.payment_method || data.paymentMethod || 'CASH_AT_COUNTER',
    paymentMode: data.payment_mode || data.paymentMode || data.payment_method || 'CASH_AT_COUNTER',
    paymentStatus: data.payment_status || data.paymentStatus || 'PENDING',
    utrNumber,
    orderStatus: data.order_status || data.orderStatus || 'PENDING',
    items: rawItems,
    subtotal: Number(data.subtotal || 0),
    total: Number(data.total || 0),
    estimatedPreparationMinutes: data.estimated_preparation_minutes || data.estimatedPreparationMinutes || '5-10',
    createdAt: data.created_at || data.createdAt || new Date().toISOString(),
    updatedAt: data.updated_at || data.updatedAt,
    readyAt: data.ready_at || data.readyAt,
    completedAt: data.completed_at || data.completedAt,
    instructions: data.instructions,
    cancellationReason: data.cancellation_reason || data.cancellationReason,
    cancelledAt: data.cancelled_at || data.cancelledAt,
    cancelledBy: data.cancelled_by || data.cancelledBy,
    refundStatus: data.refund_status || data.refundStatus,
    refundAmount: data.refund_amount !== undefined ? Number(data.refund_amount) : data.refundAmount,
    refundReason: data.refund_reason || data.refundReason,
    refundUtr: data.refund_utr || data.refundUtr,
    refundRequestedAt: data.refund_requested_at || data.refundRequestedAt,
    refundCompletedAt: data.refund_completed_at || data.refundCompletedAt,
    rating: data.rating ? Number(data.rating) : undefined,
    reviewText: data.review_text || data.reviewText,
    reviewedAt: data.reviewed_at || data.reviewedAt,
    feedbackTags: Array.isArray(data.feedback_tags || data.feedbackTags) ? (data.feedback_tags || data.feedbackTags) : [],
    isDemo: Boolean(data.is_demo ?? data.isDemo),
  };
}

/**
 * Normalizes a database row into standard MenuItem interface.
 */
export function normalizeMenuItemDoc(data: any): MenuItem {
  let catId = String(data.category_id || data.categoryId || '').toLowerCase().trim();
  if (!catId || catId === 'cat-1' || catId === 'default') {
    const name = String(data.name || '').toLowerCase();
    if (name.includes('chai') || name.includes('tea') || name.includes('coffee')) catId = 'tea-coffee';
    else if (name.includes('vada') || name.includes('pav')) catId = 'vada-pav';
    else if (name.includes('sandwich') || name.includes('toast')) catId = 'sandwich';
    else if (name.includes('juice') || name.includes('shake')) catId = 'juice';
    else if (name.includes('dosa') || name.includes('idli') || name.includes('poha')) catId = 'breakfast';
    else if (name.includes('paneer') || name.includes('roti') || name.includes('rice') || name.includes('dal') || name.includes('thali') || name.includes('curry') || name.includes('bhaji') || name.includes('maggi') || name.includes('noodle')) catId = 'fast-food';
    else catId = 'snacks';
  }

  let img = data.image || '';
  if (!img || typeof img !== 'string' || img.trim() === '') {
    img = 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?auto=format&fit=crop&w=600&q=80';
  }

  return {
    id: data.id,
    shopId: data.shop_id || data.shopId,
    categoryId: catId,
    name: data.name,
    description: data.description || '',
    price: Number(data.price || 0),
    image: img,
    isAvailable: data.is_available !== false && data.isAvailable !== false,
    isVeg: data.is_veg !== false && data.isVeg !== false,
    isBestseller: Boolean(data.is_bestseller || data.isBestseller),
    specialTag: data.special_tag || data.specialTag || undefined,
    preparationTimeMin: Number(data.preparation_time_min ?? data.preparationTimeMin ?? 5),
    preparationMinutes: data.preparation_minutes || data.preparationMinutes || '5-10',
    customizationOptions: data.customization_options || data.customizationOptions || [],
    isDemo: Boolean(data.is_demo ?? data.isDemo),
  } as MenuItem & { isDemo: boolean };
}

/**
 * Generates signature street food menu items for offline / unconfigured demo mode only.
 */
export function generateDefaultShopMenu(shopId: string, slug?: string): MenuItem[] {
  const sid = shopId || slug || 'shop';
  return [
    {
      id: `${sid}-item-1`,
      shopId: sid,
      categoryId: 'fast-food',
      name: 'Special Amul Butter Pav Bhaji',
      description: 'Slow-cooked spiced mashed vegetable bhaji loaded with pure Amul butter. Served with soft toasted buttery pavs and onion lemon salad.',
      price: 120,
      image: 'https://images.unsplash.com/photo-1626777552726-4a6b54c97e46?auto=format&fit=crop&w=600&q=80',
      isAvailable: true,
      isVeg: true,
      isBestseller: true,
      preparationTimeMin: 10,
      preparationMinutes: '8-12',
      customizationOptions: [],
    },
    {
      id: `${sid}-item-2`,
      shopId: sid,
      categoryId: 'vada-pav',
      name: 'Mumbai Cheese Vada Pav',
      description: 'Golden fried spicy potato dumpling coated in chickpea batter with melted Amul cheese slice and fiery garlic thecha.',
      price: 35,
      image: 'https://images.unsplash.com/photo-1601050690597-df0568f70950?auto=format&fit=crop&w=600&q=80',
      isAvailable: true,
      isVeg: true,
      isBestseller: true,
      preparationTimeMin: 5,
      preparationMinutes: '3-5',
      customizationOptions: [],
    },
    {
      id: `${sid}-item-3`,
      shopId: sid,
      categoryId: 'sandwich',
      name: 'Bombay Veg Grilled Cheese Sandwich',
      description: 'Layered toast with sliced potatoes, cucumber, tomatoes, spicy green chutney and shredded cheddar cheese, grilled till golden crisp.',
      price: 90,
      image: 'https://images.unsplash.com/photo-1528735602780-2552fd46c7af?auto=format&fit=crop&w=600&q=80',
      isAvailable: true,
      isVeg: true,
      isBestseller: false,
      preparationTimeMin: 8,
      preparationMinutes: '7-10',
      customizationOptions: [],
    },
    {
      id: `${sid}-item-4`,
      shopId: sid,
      categoryId: 'tea-coffee',
      name: 'Adrak Elaichi Cutting Chai',
      description: 'Special kadak cutting chai boiled with freshly pounded ginger, crushed green cardamom pods, and creamy buffalo milk.',
      price: 15,
      image: 'https://images.unsplash.com/photo-1561336313-0bd5e0b27ec8?auto=format&fit=crop&w=600&q=80',
      isAvailable: true,
      isVeg: true,
      isBestseller: true,
      preparationTimeMin: 3,
      preparationMinutes: '3-5',
      customizationOptions: [],
    },
    {
      id: `${sid}-item-5`,
      shopId: sid,
      categoryId: 'snacks',
      name: 'Crispy Samosa Chaat Plate (2 Pcs)',
      description: 'Crispy Punjabi samosas crushed and smothered with hot chole ragda, chilled sweet yogurt, spicy mint chutney, and sev.',
      price: 60,
      image: 'https://images.unsplash.com/photo-1601050690597-df0568f70950?auto=format&fit=crop&w=600&q=80',
      isAvailable: true,
      isVeg: true,
      isBestseller: false,
      preparationTimeMin: 5,
      preparationMinutes: '5-8',
      customizationOptions: [],
    },
    {
      id: `${sid}-item-6`,
      shopId: sid,
      categoryId: 'juice',
      name: 'Fresh Mosambi Citrus Juice',
      description: 'Pure freshly squeezed sweet lime juice with black salt and roasted jeera. Refreshing and nutritious with no added water.',
      price: 50,
      image: 'https://images.unsplash.com/photo-1613478223719-2ab802602423?auto=format&fit=crop&w=600&q=80',
      isAvailable: true,
      isVeg: true,
      isBestseller: false,
      preparationTimeMin: 4,
      preparationMinutes: '3-5',
      customizationOptions: [],
    },
  ];
}
