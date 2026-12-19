import { supabase, isSupabaseConfigured } from '../../supabase';
import { AuthUser, OwnerBusinessContext, UserRole } from '../../types';
import { cookieService, DEFAULT_SESSION_DAYS } from '../cookieService';

export const AUTH_USER_KEY = 'foodflow_auth_user';
export const AUTH_BUSINESS_KEY = 'foodflow_auth_business';
export const LOCAL_USERS_REGISTRY_KEY = 'foodfax_registered_users_registry';

/**
 * Safe column projections that strictly exclude password & password_hash
 * (which are column-revoked in PostgreSQL RLS).
 */
export const SAFE_USER_COLUMNS =
  'id, phone, email, full_name, role, shop_id, latitude, longitude, area, city, photo_url, profile_completed, is_active, created_at, updated_at';

export const SAFE_CUSTOMER_COLUMNS =
  'id, phone, email, full_name, photo_url, area, city, latitude, longitude, profile_completed, is_active, created_at, updated_at';

export const SAFE_OWNER_SHOP_COLUMNS =
  'id, owner_id, name, description, phone, contact_phone, address, area, city, state, pincode, latitude, longitude, stall_type, opening_time, closing_time, upi_id, is_open, is_active, image, rating';

export interface StoredLocalUser {
  user: AuthUser;
  passwordHash?: string;
  business?: OwnerBusinessContext | null;
}

export function getLocalUsersRegistry(): StoredLocalUser[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(LOCAL_USERS_REGISTRY_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function saveLocalUserToRegistry(
  user: AuthUser,
  passwordHash?: string,
  business?: OwnerBusinessContext | null
): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const registry = getLocalUsersRegistry();
    const filtered = registry.filter(
      (u) =>
        u.user.id !== user.id &&
        u.user.email?.toLowerCase() !== user.email?.toLowerCase() &&
        u.user.phone !== user.phone
    );
    // SECURITY: Never persist plaintext passwords in browser localStorage; only optional SHA-256 hash for offline demo mode
    filtered.push({
      user,
      ...(passwordHash ? { passwordHash } : {}),
      business,
    });
    localStorage.setItem(LOCAL_USERS_REGISTRY_KEY, JSON.stringify(filtered));
  } catch {
    // ignore storage errors
  }
}

export function mapDbUserToAuthUser(u: any, fallbackInput: string): AuthUser {
  return {
    id: u.id,
    fullName: u.full_name || 'User',
    name: u.full_name || 'User',
    phone: u.phone || (!fallbackInput.includes('@') ? fallbackInput : ''),
    email: u.email || (fallbackInput.includes('@') ? fallbackInput : ''),
    role: (u.role as UserRole) || 'customer',
    shopId: u.shop_id,
    isActive: u.is_active !== false,
    latitude: u.latitude,
    longitude: u.longitude,
    area: u.area,
    city: u.city,
    photoUrl: u.photo_url,
    avatarUrl: u.photo_url,
    profileCompleted: u.profile_completed ?? true,
    createdAt: u.created_at || new Date().toISOString(),
  };
}

export function mapCustomerRowToAuthUser(c: any, fallbackInput: string): AuthUser {
  return {
    id: c.id,
    fullName: c.full_name || 'Customer',
    name: c.full_name || 'Customer',
    phone: c.phone || (!fallbackInput.includes('@') ? fallbackInput : ''),
    email: c.email || (fallbackInput.includes('@') ? fallbackInput : ''),
    role: 'customer',
    shopId: undefined,
    isActive: c.is_active !== false,
    latitude: c.latitude,
    longitude: c.longitude,
    area: c.area,
    city: c.city,
    photoUrl: c.photo_url || undefined,
    avatarUrl: c.photo_url || undefined,
    profileCompleted: c.profile_completed ?? false,
    createdAt: c.created_at || new Date().toISOString(),
  };
}

class SessionAuthManager {
  public currentUser: AuthUser | null = null;
  public currentBusiness: OwnerBusinessContext | null = null;
  private listeners = new Set<(user: AuthUser | null, business: OwnerBusinessContext | null) => void>();
  private authSubscription: { unsubscribe: () => void } | null = null;

  constructor() {
    this.restoreCachedSession();
    this.initSupabaseAuthListener();
  }

  private restoreCachedSession(): void {
    try {
      const cookieSession = cookieService.getAuthSession();
      if (cookieSession && cookieSession.cachedUser) {
        this.currentUser = cookieSession.cachedUser;
        this.currentBusiness = cookieSession.cachedBusiness;
        return;
      }
      if (cookieSession && cookieSession.payload) {
        this.currentUser = {
          id: cookieSession.payload.userId,
          fullName: cookieSession.payload.fullName,
          name: cookieSession.payload.fullName,
          email: cookieSession.payload.email,
          phone: cookieSession.payload.phone,
          role: cookieSession.payload.role,
          shopId: cookieSession.payload.shopId,
          isActive: true,
          profileCompleted: true,
          isDemo: cookieSession.payload.isDemo,
        };
        this.currentBusiness = null;
        return;
      }

      if (typeof localStorage !== 'undefined') {
        const storedUser = localStorage.getItem(AUTH_USER_KEY);
        const storedBusiness = localStorage.getItem(AUTH_BUSINESS_KEY);
        if (storedUser) {
          const parsed = JSON.parse(storedUser);
          if (parsed && parsed.id) {
            this.currentUser = parsed;
            if (storedBusiness) {
              this.currentBusiness = JSON.parse(storedBusiness);
            }
            cookieService.saveAuthSession(this.currentUser!, this.currentBusiness, DEFAULT_SESSION_DAYS);
          }
        }
      }
    } catch {
      this.currentUser = null;
      this.currentBusiness = null;
    }
  }

  public persistSession(user: AuthUser | null, business: OwnerBusinessContext | null): void {
    this.currentUser = user;
    this.currentBusiness = business;

    if (user) {
      cookieService.saveAuthSession(user, business, DEFAULT_SESSION_DAYS);
    } else {
      cookieService.clearAuthSession();
    }

    this.notifyListeners();
  }

  private initSupabaseAuthListener(): void {
    if (!isSupabaseConfigured) return;
    try {
      const { data } = supabase.auth.onAuthStateChange(async (_event, session) => {
        const spUser = session?.user;

        if (!spUser) {
          const activeCookie = cookieService.getAuthSession();
          if (activeCookie?.cachedUser || this.currentUser?.isDemo || this.currentUser?.id) {
            return;
          }
          this.persistSession(null, null);
          return;
        }

        try {
          const { data: dbUser } = await supabase
            .from('users')
            .select(SAFE_USER_COLUMNS)
            .eq('id', spUser.id)
            .maybeSingle();

          let userProfile: AuthUser;
          let business: OwnerBusinessContext | null = null;
          const row = dbUser as any;

          if (row) {
            userProfile = {
              id: spUser.id,
              fullName: row.full_name || spUser.user_metadata?.full_name || 'User',
              name: row.full_name || spUser.user_metadata?.full_name || 'User',
              phone: row.phone || spUser.phone || '',
              email: spUser.email || row.email || '',
              role: (row.role as UserRole) || 'customer',
              shopId: row.shop_id,
              isActive: row.is_active !== false,
              latitude: row.latitude,
              longitude: row.longitude,
              area: row.area,
              city: row.city,
              photoUrl: row.photo_url || spUser.user_metadata?.avatar_url,
              profileCompleted: row.profile_completed ?? true,
              createdAt: row.created_at || new Date().toISOString(),
            };

            if (userProfile.role === 'owner') {
              business = await this.fetchOwnerShop(spUser.id, userProfile.shopId);
            }
          } else {
            const meta = spUser.user_metadata || {};
            const safeRole: UserRole = meta.role === 'owner' ? 'owner' : 'customer';
            userProfile = {
              id: spUser.id,
              fullName: meta.full_name || meta.name || spUser.email?.split('@')[0] || 'FoodFax User',
              name: meta.full_name || meta.name || spUser.email?.split('@')[0] || 'FoodFax User',
              phone: spUser.phone || '',
              email: spUser.email || '',
              role: safeRole,
              isActive: true,
              profileCompleted: false,
              photoUrl: meta.avatar_url,
              createdAt: new Date().toISOString(),
            };

            await supabase.from('users').upsert({
              id: spUser.id,
              full_name: userProfile.fullName,
              phone: userProfile.phone,
              email: userProfile.email,
              role: userProfile.role,
              is_active: true,
              profile_completed: false,
              photo_url: userProfile.photoUrl,
              created_at: userProfile.createdAt,
              updated_at: new Date().toISOString(),
            });
          }

          this.persistSession(userProfile, business);
        } catch (err) {
          console.warn('[AuthService] Error fetching user profile on Supabase auth change:', err);
          this.notifyListeners();
        }
      });

      this.authSubscription = data?.subscription || null;
    } catch (e) {
      console.warn('[AuthService] Could not initialize Supabase auth listener:', e);
    }
  }

  public async fetchOwnerShop(ownerId: string, shopId?: string): Promise<OwnerBusinessContext | null> {
    if (!isSupabaseConfigured) return null;
    try {
      if (shopId) {
        const { data } = await supabase
          .from('shops')
          .select(SAFE_OWNER_SHOP_COLUMNS)
          .eq('id', shopId)
          .maybeSingle();

        const s = data as any;
        if (s) {
          return {
            id: s.id,
            name: s.name,
            ownerId: s.owner_id || ownerId,
            description: s.description,
            phone: s.contact_phone || s.phone,
            address: s.address,
            area: s.area,
            city: s.city,
            state: s.state,
            pincode: s.pincode,
            latitude: s.latitude,
            longitude: s.longitude,
            stallType: s.stall_type,
            openingTime: s.opening_time,
            closingTime: s.closing_time,
            upiId: s.upi_id,
            isOpen: s.is_open,
            isActive: s.is_active,
            image: s.image,
            rating: Number(s.rating) || 4.5,
          };
        }
      }

      const { data: list } = await supabase
        .from('shops')
        .select(SAFE_OWNER_SHOP_COLUMNS)
        .eq('owner_id', ownerId)
        .limit(1);

      if (list && list.length > 0) {
        const s = list[0] as any;
        return {
          id: s.id,
          name: s.name,
          ownerId: s.owner_id || ownerId,
          description: s.description,
          phone: s.contact_phone || s.phone,
          address: s.address,
          area: s.area,
          city: s.city,
          state: s.state,
          pincode: s.pincode,
          latitude: s.latitude,
          longitude: s.longitude,
          stallType: s.stall_type,
          openingTime: s.opening_time,
          closingTime: s.closing_time,
          upiId: s.upi_id,
          isOpen: s.is_open,
          isActive: s.is_active,
          image: s.image,
          rating: Number(s.rating) || 4.5,
        };
      }
    } catch (err) {
      console.warn('[AuthService] Error querying owner shop:', err);
    }
    return null;
  }

  public subscribe(callback: (user: AuthUser | null, business: OwnerBusinessContext | null) => void): () => void {
    this.listeners.add(callback);
    callback(this.currentUser, this.currentBusiness);
    return () => {
      this.listeners.delete(callback);
    };
  }

  public notifyListeners(): void {
    this.listeners.forEach((fn) => {
      try {
        fn(this.currentUser, this.currentBusiness);
      } catch (err) {
        console.error('[AuthService] Listener error:', err);
      }
    });
  }

  public isAuthenticated(): boolean {
    return this.currentUser !== null;
  }

  public getCurrentUser(): AuthUser | null {
    return this.currentUser;
  }

  public getCurrentBusiness(): OwnerBusinessContext | null {
    return this.currentBusiness;
  }

  public async refreshSession(): Promise<{ user: AuthUser | null; business: OwnerBusinessContext | null }> {
    if (isSupabaseConfigured) {
      const { data: { session } } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      const uid = session?.user?.id || this.currentUser?.id;

      if (uid && session?.user && !this.currentUser?.isDemo) {
        try {
          const { data } = await supabase
            .from('users')
            .select(SAFE_USER_COLUMNS)
            .eq('id', uid)
            .maybeSingle();

          const dbUser = data as any;
          if (dbUser) {
            this.currentUser = {
              ...this.currentUser,
              id: uid,
              fullName: dbUser.full_name || this.currentUser?.fullName || 'User',
              name: dbUser.full_name || this.currentUser?.fullName || 'User',
              phone: dbUser.phone || this.currentUser?.phone || '',
              email: dbUser.email || this.currentUser?.email || '',
              role: (dbUser.role as UserRole) || 'customer',
              shopId: dbUser.shop_id,
              isActive: dbUser.is_active !== false,
              latitude: dbUser.latitude,
              longitude: dbUser.longitude,
              area: dbUser.area,
              city: dbUser.city,
              photoUrl: dbUser.photo_url || this.currentUser?.photoUrl,
              profileCompleted: dbUser.profile_completed ?? true,
            } as AuthUser;

            if (this.currentUser.role === 'owner') {
              this.currentBusiness = await this.fetchOwnerShop(uid, this.currentUser.shopId);
            }
            this.persistSession(this.currentUser, this.currentBusiness);
          }
        } catch (err) {
          console.warn('[AuthService] Error during session refresh:', err);
        }
      }
    }

    if (this.currentUser) {
      cookieService.saveAuthSession(this.currentUser, this.currentBusiness, DEFAULT_SESSION_DAYS);
    }

    return { user: this.currentUser, business: this.currentBusiness };
  }

  public async logout(): Promise<void> {
    try {
      if (isSupabaseConfigured) {
        await supabase.auth.signOut();
      }
    } catch (err) {
      console.warn('[AuthService] Supabase signOut notice:', err);
    }
    cookieService.clearAuthSession();
    this.persistSession(null, null);
  }
}

export const sessionAuth = new SessionAuthManager();
