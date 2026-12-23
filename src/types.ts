export type StallType = 
  | 'Thela / Food Stall'
  | 'College Canteen'
  | 'Tea Tapri'
  | 'Fast Food Counter'
  | 'Sandwich Cart'
  | 'Juice Point'
  | 'Chaat Cart'
  | 'Tiffin Cart';

export interface ShopCategory {
  id: string;
  name: string;
  iconName: string;
  description?: string;
}

export interface Shop {
  id: string;
  slug: string;
  name: string;
  stallType: StallType;
  tagline: string;
  description: string;
  image: string;
  bannerImage: string;
  contactPhone?: string;
  phone?: string;
  ownerId?: string;
  latitude?: number;
  longitude?: number;
  openingTime?: string;
  closingTime?: string;
  upiId?: string;
  enableDirectMerchant?: boolean;
  address?: string;
  area?: string;
  city?: string;
  state?: string;
  pincode?: string;
  location: {
    address: string;
    landmark: string;
    distanceKm: number;
    latitude?: number;
    longitude?: number;
  };
  isOpen: boolean;
  openingHours: string;
  rating: number;
  totalReviews: number;
  categories: string[];
  preparationTimeMinutes: string; // e.g. "5-10" or "10-15"
  isPureVeg: boolean;
  tableServiceAvailable: boolean;
  acceptsDelivery?: boolean;
  deliveryFeeType?: 'free' | 'fixed' | string;
  deliveryFeeAmount?: number;
  deliveryRadiusKm?: number;
  isRushHour?: boolean;
  featuredItem?: string;
  isDemo?: boolean;
  isActive?: boolean;
  isSuspended?: boolean;
  kycStatus?: 'pending' | 'verified' | 'approved' | 'rejected' | 'in_review' | string;
  status?: 'active' | 'suspended' | 'pending_kyc' | 'inactive' | 'blocked' | string;
  upiqrpayApiKey?: string;
  upiqrpayWebhookSecret?: string;
  isOnlinePaymentEnabled?: boolean;
  merchantProvider?: string;
}

export type ShopOfferType =
  | 'FREE_DELIVERY'
  | 'FLAT_OFF'
  | 'PERCENT_OFF'
  | 'FESTIVAL_SPECIAL';

export interface ShopOffer {
  id: string;
  shopId: string;
  offerType: ShopOfferType;
  title: string;
  subtitle?: string;
  couponCode?: string;
  minOrderAmount: number;
  discountValue: number;
  maxDiscountCap?: number;
  badgeLabel?: string;
  isActive: boolean;
  startsAt?: string;
  endsAt?: string;
}

export interface MenuItem {
  id: string;
  shopId: string;
  categoryId: string;
  name: string;
  description: string;
  price: number;
  image: string;
  isAvailable: boolean;
  isVeg: boolean;
  isBestseller?: boolean;
  specialTag?: string;
  preparationTimeMin?: number;
  preparationMinutes?: string;
  customizationOptions?: any[];
}

export interface CartItem {
  menuItem: MenuItem;
  quantity: number;
  shopId: string;
}

export interface Cart {
  items: CartItem[];
  shopId: string | null;
  shopName: string | null;
  shopImage?: string;
}

export type OrderType = 'TAKEAWAY' | 'DINE_IN' | 'DELIVERY';

export type PaymentMethod = 'CASH_AT_COUNTER' | 'PAY_ONLINE';
export type PaymentMode = PaymentMethod;

export type PaymentStatus = 
  | 'PENDING' 
  | 'INITIATED' 
  | 'PROCESSING' 
  | 'PAID' 
  | 'FAILED' 
  | 'CANCELLED' 
  | 'EXPIRED' 
  | 'REFUNDED' 
  | 'COLLECT_ON_DELIVERY';

export type OrderStatus = 
  | 'PENDING'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'READY'
  | 'COMPLETED'
  | 'CANCELLED';

export interface OrderItem {
  id: string;
  menuItemId: string;
  name: string;
  price: number;
  quantity: number;
  isVeg: boolean;
}

export interface Order {
  id: string;
  shopId: string;
  shopName: string;
  shopImage?: string;
  shopLocation: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  tokenNumber: string; // e.g. "#142"
  orderType: OrderType;
  tableNumber?: string;
  deliveryAddress?: string;
  deliveryLandmark?: string;
  deliveryOtp?: string;
  deliveryStatus?: 'WAITING_RIDER' | 'ASSIGNED' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | string;
  riderId?: string;
  riderName?: string;
  riderPhone?: string;
  paymentMethod: PaymentMethod;
  paymentMode?: PaymentMode;
  paymentStatus: PaymentStatus;
  utrNumber?: string;
  orderStatus: OrderStatus;
  items: OrderItem[];
  subtotal: number;
  discountAmount?: number;
  deliveryFee?: number;
  appliedOfferId?: string;
  appliedOfferCode?: string;
  total: number;
  estimatedPreparationMinutes: string;
  createdAt: string;
  updatedAt?: string;
  readyAt?: string;
  completedAt?: string;
  instructions?: string;
  cancellationReason?: string;
  cancelledAt?: string;
  cancelledBy?: 'customer' | 'owner' | 'system';
  refundStatus?: string;
  refundAmount?: number;
  refundReason?: string;
  refundUtr?: string;
  refundRequestedAt?: string;
  refundCompletedAt?: string;
  rating?: number;
  reviewText?: string;
  reviewedAt?: string;
  feedbackTags?: string[];
  isDemo?: boolean;
}

export interface ShopReview {
  id: string;
  orderId: string;
  shopId: string;
  shopName: string;
  customerId: string;
  customerName: string;
  rating: number;
  reviewText?: string;
  feedbackTags?: string[];
  createdAt: string;
}

export interface BusinessOwner {
  id: string;
  shopId: string;
  name: string;
  phone: string;
  email?: string;
  role: 'OWNER' | 'MANAGER' | 'STAFF';
  upiId: string;
}

export interface BusinessNotification {
  id: string;
  shopId: string;
  title: string;
  message: string;
  type: 'ORDER_NEW' | 'ORDER_READY' | 'ORDER_CANCELLED' | 'PAYMENT' | 'ALERT' | 'INFO';
  tokenNumber?: string;
  orderId?: string;
  amount?: number;
  isRead: boolean;
  createdAt: string;
}

export interface SalesSummary {
  period: 'TODAY' | 'YESTERDAY' | 'THIS_WEEK' | 'THIS_MONTH';
  totalOrders: number;
  totalSales: number;
  cashSales: number;
  onlineSales: number;
  averageOrderValue: number;
  topSellingItems: {
    name: string;
    count: number;
    revenue: number;
  }[];
}

export interface BusinessSettings {
  soundEnabled: boolean;
  notificationsEnabled: boolean;
  autoPrintReceipt: boolean;
  rushMode: boolean;
  isOnline: boolean;
}

export interface UserProfile {
  id: string;
  name: string;
  phone: string;
  email: string;
  savedShopIds: string[];
  preferredLocation: string;
}

export type UserRole = 'customer' | 'owner' | 'admin';

export type AddressLabelType = 'Home' | 'Work' | 'Other' | string;

export interface SavedAddress {
  id: string;
  label: AddressLabelType;
  flatNumber: string;
  buildingStreet?: string;
  area: string;
  fullAddress: string;
  city: string;
  pincode?: string;
  latitude: number;
  longitude: number;
  receiverName: string;
  receiverPhone: string;
  useAccountDetails: boolean;
  instructions?: string;
  photoUrl?: string;
  isDefault?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RecentLocation {
  id: string;
  area: string;
  fullAddress: string;
  city: string;
  pincode?: string;
  latitude: number;
  longitude: number;
  searchedAt: string;
}

export interface AuthUser {
  id: string;
  fullName: string;
  name?: string;
  phone: string;
  email?: string;
  role: UserRole;
  shopId?: string;
  isActive?: boolean;
  latitude?: number;
  longitude?: number;
  area?: string;
  city?: string;
  address?: string;
  pincode?: string;
  savedAddresses?: SavedAddress[];
  recentLocations?: RecentLocation[];
  photoUrl?: string;
  avatarUrl?: string;
  profileCompleted?: boolean;
  createdAt?: string;
  isDemo?: boolean;
}

export interface OwnerBusinessContext {
  id: string;
  name: string;
  ownerId: string;
  description?: string;
  phone?: string;
  address?: string;
  area?: string;
  city?: string;
  state?: string;
  pincode?: string;
  latitude?: number;
  longitude?: number;
  stallType?: string;
  openingTime?: string;
  closingTime?: string;
  upiId?: string;
  enableDirectMerchant?: boolean;
  isOpen?: boolean;
  isActive?: boolean;
  image?: string;
  rating?: number;
}

export interface DatabaseUser {
  id: string;
  phone: string;
  email?: string;
  fullName?: string;
  name?: string;
  role: UserRole;
  shopId?: string;
  latitude?: number;
  longitude?: number;
  area?: string;
  city?: string;
  photoUrl?: string;
  profileCompleted?: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerRecord {
  id: string;
  phone: string;
  password?: string;
  password_hash?: string;
  email?: string;
  full_name: string;
  photo_url?: string;
  area?: string;
  city?: string;
  pincode?: string;
  address?: string;
  latitude?: number;
  longitude?: number;
  profile_completed?: boolean;
  is_active?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface OrderStatusHistory {
  id: string;
  orderId: string;
  oldStatus: OrderStatus | null;
  newStatus: OrderStatus;
  changedBy?: string;
  note?: string;
  createdAt: string;
}

export interface PaymentRecord {
  id: string;
  orderId: string;
  shopId?: string;
  customerId?: string;
  currency?: string;
  paymentMode: 'cash' | 'upi' | 'card' | PaymentMethod;
  paymentStatus: PaymentStatus;
  amount: number;
  transactionId?: string;
  providerPaymentId?: string;
  providerOrderId?: string;
  merchantRef?: string;
  qrCodeData?: string;
  upiIntentUrl?: string;
  utrNumber?: string;
  provider?: string;
  failureReason?: string;
  rawPayload?: any;
  paidAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UPIQRPayCreateResponse {
  provider?: 'youpi' | 'upiqrpay' | string;
  paymentId: string;
  amount: number;
  orderId: string;
  qrCode: string; // Base64 data URI, SVG data URI, or QR image URL
  upiLink: string; // upi://pay?...
  signedUpiLink?: string; // Verified NPCI-signed gateway URI when available
  payUrl?: string;
  checkoutUrl?: string;
  expiresAt: string;
  status: string;
}

export interface UPIQRPayStatusResponse {
  provider?: 'youpi' | 'upiqrpay' | string;
  paymentId: string;
  orderId: string;
  amount: number;
  status: 'pending' | 'success' | 'expired' | 'cancelled' | 'PAID' | string;
  settlementState?: string;
  utrNumber?: string;
  paidAt?: string;
}

export interface FavoriteShopRecord {
  userId: string;
  shopId: string;
  createdAt: string;
}

export interface TokenCounterRecord {
  shopId: string;
  tokenDate: string;
  lastToken: number;
}
