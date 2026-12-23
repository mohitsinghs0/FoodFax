import { supabase, isSupabaseConfigured } from '../supabase';
import { AuthUser, RecentLocation, SavedAddress } from '../types';

const GUEST_RECENT_KEY = 'foodfax_guest_recent_locations';
const MAX_RECENT_LOCATIONS = 5;
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const ALLOWED_PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export interface AreaSearchResult {
  id: string;
  area: string;
  fullAddress: string;
  city: string;
  pincode?: string;
  latitude: number;
  longitude: number;
}

export interface SaveAddressInput {
  id?: string;
  label: string;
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
}

function isMissingColumnError(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  return code === '42703' || code === 'PGRST204' || msg.includes('does not exist') || msg.includes('schema cache');
}

export function sanitizeSavedAddresses(raw: unknown): SavedAddress[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((entry): entry is Record<string, any> => Boolean(entry && typeof entry === 'object'))
    .map((entry) => ({
      id: String(entry.id || `addr_${Date.now()}`),
      label: String(entry.label || 'Home').trim() || 'Home',
      flatNumber: String(entry.flatNumber || '').trim(),
      buildingStreet: entry.buildingStreet ? String(entry.buildingStreet).trim() : '',
      area: String(entry.area || '').trim(),
      fullAddress: String(entry.fullAddress || entry.area || '').trim(),
      city: String(entry.city || 'Vasai-Virar').trim(),
      pincode: entry.pincode ? String(entry.pincode).trim() : undefined,
      latitude: Number(entry.latitude) || 0,
      longitude: Number(entry.longitude) || 0,
      receiverName: String(entry.receiverName || '').trim(),
      receiverPhone: String(entry.receiverPhone || '').trim(),
      useAccountDetails: entry.useAccountDetails !== false,
      instructions: entry.instructions ? String(entry.instructions).trim() : undefined,
      photoUrl: entry.photoUrl ? String(entry.photoUrl).trim() : undefined,
      isDefault: Boolean(entry.isDefault),
      createdAt: String(entry.createdAt || new Date().toISOString()),
      updatedAt: String(entry.updatedAt || new Date().toISOString()),
    }))
    .filter((a) => Boolean(a.area || a.flatNumber || a.fullAddress));
}

export function sanitizeRecentLocations(raw: unknown): RecentLocation[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((entry): entry is Record<string, any> => Boolean(entry && typeof entry === 'object'))
    .map((entry) => ({
      id: String(entry.id || `rec_${Date.now()}`),
      area: String(entry.area || '').trim(),
      fullAddress: String(entry.fullAddress || entry.area || '').trim(),
      city: String(entry.city || '').trim(),
      pincode: entry.pincode ? String(entry.pincode).trim() : undefined,
      latitude: Number(entry.latitude) || 0,
      longitude: Number(entry.longitude) || 0,
      searchedAt: String(entry.searchedAt || new Date().toISOString()),
    }))
    .filter((r) => Boolean(r.area && Number.isFinite(r.latitude) && Number.isFinite(r.longitude)))
    .slice(0, MAX_RECENT_LOCATIONS);
}

export function formatAddressSummary(addr: Pick<SavedAddress, 'flatNumber' | 'buildingStreet' | 'fullAddress' | 'area'>): string {
  const parts = [
    addr.flatNumber?.trim(),
    addr.buildingStreet?.trim(),
    addr.fullAddress?.trim() || addr.area?.trim(),
  ].filter(Boolean);
  return parts.join(', ');
}

export function mergeRecentLocations(
  existing: RecentLocation[],
  incoming: Omit<RecentLocation, 'id' | 'searchedAt'>
): RecentLocation[] {
  const normArea = incoming.area.trim().toLowerCase();
  const latKey = incoming.latitude.toFixed(3);
  const lngKey = incoming.longitude.toFixed(3);

  const next: RecentLocation = {
    id: `rec_${latKey}_${lngKey}`,
    area: incoming.area.trim(),
    fullAddress: (incoming.fullAddress || incoming.area).trim(),
    city: incoming.city.trim(),
    pincode: incoming.pincode?.trim() || undefined,
    latitude: incoming.latitude,
    longitude: incoming.longitude,
    searchedAt: new Date().toISOString(),
  };

  const deduped = existing.filter((item) => {
    const sameArea = item.area.trim().toLowerCase() === normArea;
    const sameCoords =
      Math.abs(item.latitude - incoming.latitude) < 0.002 &&
      Math.abs(item.longitude - incoming.longitude) < 0.002;
    return !(sameArea && sameCoords);
  });

  return [next, ...deduped].slice(0, MAX_RECENT_LOCATIONS);
}

export function formatNominatimResult(item: any): AreaSearchResult | null {
  const lat = Number(item?.lat);
  const lon = Number(item?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  const addr = item?.address || {};
  const area = String(
    addr.suburb ||
      addr.neighbourhood ||
      addr.residential ||
      addr.quarter ||
      addr.road ||
      addr.village ||
      addr.town ||
      item?.name ||
      String(item?.display_name || '').split(',')[0] ||
      'Selected Area'
  ).trim();

  const city = String(
    addr.city ||
      addr.town ||
      addr.municipality ||
      addr.county ||
      addr.state_district ||
      addr.state ||
      'Local Area'
  ).trim();

  const pincode = addr.postcode ? String(addr.postcode).trim() : undefined;
  const fullAddress = String(item?.display_name || `${area}, ${city}`).trim();

  return {
    id: `osm_${item?.place_id || `${lat.toFixed(4)}_${lon.toFixed(4)}`}`,
    area,
    fullAddress,
    city,
    pincode,
    latitude: lat,
    longitude: lon,
  };
}

export function buildRequestAddressWhatsAppUrl(senderName?: string): string {
  const who = senderName?.trim() || 'I';
  const msg = `${who === 'I' ? 'Hey! Could you' : `Hey! ${who} is asking you to`} share your current delivery location / full address (Flat no., building, landmark & Google Maps pin) so we can order food on FoodFax?`;
  return `https://wa.me/?text=${encodeURIComponent(msg)}`;
}

export function getGuestRecentLocations(): RecentLocation[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(GUEST_RECENT_KEY);
    return raw ? sanitizeRecentLocations(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

function setGuestRecentLocations(recents: RecentLocation[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(GUEST_RECENT_KEY, JSON.stringify(recents.slice(0, MAX_RECENT_LOCATIONS)));
  } catch {
    // ignore storage quota errors
  }
}

export function isRealSupabaseUser(user?: AuthUser | null): boolean {
  return Boolean(
    user?.id &&
      !user.isDemo &&
      user.id !== 'demo-customer-001' &&
      user.id !== 'demo-owner-001'
  );
}

export const addressService = {
  async searchAreasNominatim(query: string, signal?: AbortSignal): Promise<AreaSearchResult[]> {
    const q = query.trim();
    if (q.length < 2) return [];

    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=in&addressdetails=1&limit=6&q=${encodeURIComponent(q)}`;
    const res = await fetch(url, {
      signal,
      headers: { 'Accept-Language': 'en' },
    });
    if (!res.ok) return [];
    const data = await res.json();
    if (!Array.isArray(data)) return [];
    return data.map(formatNominatimResult).filter((r): r is AreaSearchResult => Boolean(r));
  },

  async reverseGeocodeArea(latitude: number, longitude: number): Promise<AreaSearchResult> {
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${latitude}&lon=${longitude}&zoom=17&addressdetails=1`,
        { headers: { 'Accept-Language': 'en' } }
      );
      if (res.ok) {
        const data = await res.json();
        const parsed = formatNominatimResult({ ...data, lat: latitude, lon: longitude });
        if (parsed) return parsed;
      }
    } catch {
      // ignore network reverse-geocode failure
    }
    return {
      id: `gps_${latitude.toFixed(4)}_${longitude.toFixed(4)}`,
      area: 'Detected Location',
      fullAddress: `Lat ${latitude.toFixed(4)}, Lng ${longitude.toFixed(4)}`,
      city: 'Local Area',
      latitude,
      longitude,
    };
  },

  async loadUserLocationData(user: AuthUser | null): Promise<{
    savedAddresses: SavedAddress[];
    recentLocations: RecentLocation[];
  }> {
    if (!isSupabaseConfigured || !isRealSupabaseUser(user) || !user) {
      return { savedAddresses: [], recentLocations: getGuestRecentLocations() };
    }

    // Prefer public.users (exists for every authenticated account), merge with public.customers
    const readTable = async (table: 'users' | 'customers') => {
      const { data, error } = await supabase
        .from(table)
        .select('address, area, city, pincode, latitude, longitude, saved_addresses, recent_locations')
        .eq('id', user.id)
        .maybeSingle();
      if (error) {
        if (isMissingColumnError(error)) return null;
        return null;
      }
      return data as any;
    };

    const [custRow, userRow] = await Promise.all([readTable('customers'), readTable('users')]);

    const savedAddresses = sanitizeSavedAddresses(
      (custRow?.saved_addresses?.length ? custRow.saved_addresses : userRow?.saved_addresses) ?? []
    );

    const dbRecents = sanitizeRecentLocations(
      (custRow?.recent_locations?.length ? custRow.recent_locations : userRow?.recent_locations) ?? []
    );

    return {
      savedAddresses,
      recentLocations: dbRecents.length > 0 ? dbRecents : getGuestRecentLocations(),
    };
  },

  async saveAddress(
    user: AuthUser,
    input: SaveAddressInput,
    existing: SavedAddress[]
  ): Promise<SavedAddress[]> {
    if (!isSupabaseConfigured || !isRealSupabaseUser(user)) {
      throw new Error('Please sign in to save addresses to your account.');
    }

    const now = new Date().toISOString();
    const targetId = input.id || `addr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const existingItem = existing.find((a) => a.id === targetId);

    const normalized: SavedAddress = {
      id: targetId,
      label: input.label.trim() || 'Home',
      flatNumber: input.flatNumber.trim(),
      buildingStreet: input.buildingStreet?.trim() || '',
      area: input.area.trim(),
      fullAddress: input.fullAddress.trim() || input.area.trim(),
      city: input.city.trim() || 'Vasai-Virar',
      pincode: input.pincode?.trim() || undefined,
      latitude: input.latitude,
      longitude: input.longitude,
      receiverName: input.receiverName.trim(),
      receiverPhone: input.receiverPhone.trim(),
      useAccountDetails: input.useAccountDetails,
      instructions: input.instructions?.trim() || undefined,
      photoUrl: input.photoUrl?.trim() || undefined,
      isDefault: true,
      createdAt: existingItem?.createdAt || now,
      updatedAt: now,
    };

    const nextList = [
      normalized,
      ...existing
        .filter((a) => a.id !== targetId)
        .map((a) => ({ ...a, isDefault: false })),
    ];

    await this.persistAddressesAndPrimary(user, nextList, normalized);
    return nextList;
  },

  async deleteAddress(
    user: AuthUser,
    addressId: string,
    existing: SavedAddress[]
  ): Promise<SavedAddress[]> {
    if (!isSupabaseConfigured || !isRealSupabaseUser(user)) {
      throw new Error('Please sign in to manage saved addresses.');
    }

    const remaining = existing.filter((a) => a.id !== addressId);
    const hasDefault = remaining.some((a) => a.isDefault);
    const nextList =
      remaining.length > 0 && !hasDefault
        ? remaining.map((a, idx) => ({ ...a, isDefault: idx === 0 }))
        : remaining;

    const primary = nextList.find((a) => a.isDefault) || nextList[0] || null;
    await this.persistAddressesAndPrimary(user, nextList, primary);
    return nextList;
  },

  async setDefaultAddress(
    user: AuthUser,
    addressId: string,
    existing: SavedAddress[]
  ): Promise<SavedAddress[]> {
    if (!isSupabaseConfigured || !isRealSupabaseUser(user)) {
      return existing;
    }

    const nextList = existing.map((a) => ({ ...a, isDefault: a.id === addressId }));
    const primary = nextList.find((a) => a.id === addressId) || null;
    if (primary) {
      await this.persistAddressesAndPrimary(user, nextList, primary);
    }
    return nextList;
  },

  async persistAddressesAndPrimary(
    user: AuthUser,
    addresses: SavedAddress[],
    primary: SavedAddress | null
  ): Promise<void> {
    const now = new Date().toISOString();
    const formattedAddress = primary ? formatAddressSummary(primary) : null;

    const userRichPayload: Record<string, any> = {
      saved_addresses: addresses,
      address: formattedAddress,
      area: primary?.area ?? null,
      city: primary?.city ?? null,
      pincode: primary?.pincode ?? null,
      latitude: primary?.latitude ?? null,
      longitude: primary?.longitude ?? null,
      updated_at: now,
    };

    const userLegacyPayload: Record<string, any> = {
      area: primary?.area ?? null,
      city: primary?.city ?? null,
      latitude: primary?.latitude ?? null,
      longitude: primary?.longitude ?? null,
      updated_at: now,
    };

    let { error: userErr } = await supabase
      .from('users')
      .update(userRichPayload)
      .eq('id', user.id);

    if (userErr && isMissingColumnError(userErr)) {
      const retry = await supabase.from('users').update(userLegacyPayload).eq('id', user.id);
      userErr = retry.error;
    }

    // Mirror to public.customers row so Customer/Delivery/Admin apps share the exact same address columns
    const customerRichPayload: Record<string, any> = {
      id: user.id,
      phone: user.phone || '',
      full_name: user.fullName || user.name || 'Customer',
      email: user.email || null,
      address: formattedAddress,
      area: primary?.area ?? null,
      city: primary?.city ?? null,
      pincode: primary?.pincode ?? null,
      latitude: primary?.latitude ?? null,
      longitude: primary?.longitude ?? null,
      preferred_location: primary?.area ?? null,
      saved_addresses: addresses,
      updated_at: now,
    };

    const customerLegacyPayload: Record<string, any> = {
      id: user.id,
      phone: user.phone || '',
      full_name: user.fullName || user.name || 'Customer',
      email: user.email || null,
      address: formattedAddress,
      area: primary?.area ?? null,
      city: primary?.city ?? null,
      pincode: primary?.pincode ?? null,
      latitude: primary?.latitude ?? null,
      longitude: primary?.longitude ?? null,
      preferred_location: primary?.area ?? null,
      updated_at: now,
    };

    let { error: custErr } = await supabase
      .from('customers')
      .upsert(customerRichPayload, { onConflict: 'id' });

    if (custErr && isMissingColumnError(custErr)) {
      const retry = await supabase
        .from('customers')
        .upsert(customerLegacyPayload, { onConflict: 'id' });
      custErr = retry.error;
    }

    if (userErr && custErr) {
      throw new Error(custErr.message || userErr.message || 'Could not save address to database.');
    }
  },

  async recordRecentLocation(
    user: AuthUser | null,
    loc: Omit<RecentLocation, 'id' | 'searchedAt'>,
    existing: RecentLocation[]
  ): Promise<RecentLocation[]> {
    const merged = mergeRecentLocations(existing, loc);
    setGuestRecentLocations(merged);

    if (isSupabaseConfigured && isRealSupabaseUser(user) && user) {
      const now = new Date().toISOString();
      const [uRes, cRes] = await Promise.all([
        supabase
          .from('users')
          .update({
            recent_locations: merged,
            area: loc.area,
            city: loc.city,
            latitude: loc.latitude,
            longitude: loc.longitude,
            updated_at: now,
          })
          .eq('id', user.id),
        supabase
          .from('customers')
          .update({
            recent_locations: merged,
            area: loc.area,
            city: loc.city,
            latitude: loc.latitude,
            longitude: loc.longitude,
            preferred_location: loc.area,
            updated_at: now,
          })
          .eq('id', user.id),
      ]);
      if (uRes.error && !isMissingColumnError(uRes.error)) {
        console.warn('[addressService] users recent_locations sync warning:', uRes.error.message);
      }
      if (cRes.error && !isMissingColumnError(cRes.error)) {
        console.warn('[addressService] customers recent_locations sync warning:', cRes.error.message);
      }
    }

    return merged;
  },

  async uploadAddressPhoto(user: AuthUser, file: File): Promise<string> {
    if (!isSupabaseConfigured || !isRealSupabaseUser(user)) {
      throw new Error('Please sign in to upload a door/building photo.');
    }
    if (!ALLOWED_PHOTO_TYPES.has(file.type)) {
      throw new Error('Only JPG, PNG, or WebP images are supported.');
    }
    if (file.size > MAX_PHOTO_BYTES) {
      throw new Error('Photo must be smaller than 5 MB.');
    }

    const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const path = `${user.id}/${Date.now()}_${Math.random().toString(36).slice(2, 6)}.${ext}`;

    const { error } = await supabase.storage
      .from('address_photos')
      .upload(path, file, { contentType: file.type, upsert: true });

    if (error) {
      throw new Error(error.message || 'Failed to upload building photo.');
    }

    const { data } = supabase.storage.from('address_photos').getPublicUrl(path);
    return data.publicUrl;
  },
};
