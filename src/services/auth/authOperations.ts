import { supabase, isSupabaseConfigured } from '../../supabase';
import { AuthUser, OwnerBusinessContext, Shop, UserRole } from '../../types';
import { shopService } from '../shopService';
import { DEMO_CUSTOMER, DEMO_OWNER, DEMO_SHOP } from './demoAccounts';
import {
  getLocalUsersRegistry,
  LOCAL_USERS_REGISTRY_KEY,
  mapCustomerRowToAuthUser,
  mapDbUserToAuthUser,
  SAFE_CUSTOMER_COLUMNS,
  SAFE_USER_COLUMNS,
  saveLocalUserToRegistry,
  sessionAuth,
} from './sessionAuth';
import { hashPassword, validateEmailOrPhoneInput, validatePasswordFormat } from './validators';

export const authOperations = {
  async signInWithGoogle(
    intendedRole: 'customer' | 'owner' = 'customer'
  ): Promise<{ user: AuthUser; isNewUser: boolean; business?: OwnerBusinessContext }> {
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: typeof window !== 'undefined' ? window.location.origin : undefined,
          queryParams: {
            role: intendedRole === 'owner' ? 'owner' : 'customer',
          },
        },
      });

      if (error) throw error;

      const user = sessionAuth.getCurrentUser() || DEMO_CUSTOMER;
      return { user, isNewUser: false };
    } catch (err: any) {
      console.warn('[AuthService] Google OAuth notice:', err?.message);
      throw new Error(err?.message || 'Google sign-in requires Google OAuth enabled in Supabase dashboard.');
    }
  },

  /**
   * Login using Supabase Auth (`signInWithPassword`) and `check_user_exists` RPC.
   * Never queries password/password_hash columns directly from public tables.
   */
  async login(credentials: {
    emailOrPhone: string;
    password?: string;
  }): Promise<{ user: AuthUser; business?: OwnerBusinessContext }> {
    const rawInput = (credentials.emailOrPhone || '').trim();
    const password = credentials.password ?? '';

    const inputValidation = validateEmailOrPhoneInput(rawInput);
    if (!inputValidation.isValid) {
      throw new Error(inputValidation.message || 'Please enter a valid email or 10-digit mobile number.');
    }

    if (!password || !password.trim()) {
      throw new Error('Please enter your password.');
    }
    if (/\s/.test(password)) {
      throw new Error('Password cannot contain spaces.');
    }
    if (password.length < 4) {
      throw new Error('Password is too short. Please enter your valid password.');
    }

    const { isEmail: isEmailInput, cleanEmail, last10 } = inputValidation;
    const cleanDigits = rawInput.replace(/\D/g, '');
    const hashedInput = await hashPassword(password);

    const localUsers = getLocalUsersRegistry();
    const matchedLocal = localUsers.find((entry) => {
      const u = entry.user;
      const emailMatches = Boolean(u.email && isEmailInput && u.email.toLowerCase() === cleanEmail);
      const phoneClean = u.phone ? u.phone.replace(/\D/g, '') : '';
      const phoneMatches = Boolean(!isEmailInput && phoneClean && last10 && phoneClean.slice(-10) === last10);
      return emailMatches || phoneMatches;
    });

    if (isSupabaseConfigured) {
      const targetEmail = isEmailInput ? cleanEmail : `${last10}@foodflow.user`;
      let authUser: any = null;
      let authError: any = null;

      try {
        const { data: authData, error } = await supabase.auth.signInWithPassword({
          email: targetEmail,
          password,
        });
        if (!error && authData?.user) {
          authUser = authData.user;
        } else {
          authError = error;
        }
      } catch (e: any) {
        authError = e;
      }

      if (!authUser && !isEmailInput && last10.length === 10) {
        const phoneVariants = [`+91${last10}`, `+91 ${last10}`, cleanDigits, rawInput];
        for (const p of phoneVariants) {
          try {
            const res = await supabase.auth.signInWithPassword({ phone: p, password });
            if (!res.error && res.data?.user) {
              authUser = res.data.user;
              break;
            }
          } catch {
            // continue variants
          }
        }
      }

      if (authUser) {
        const uid = authUser.id;
        const [{ data: freshDbUser }, { data: freshDbCust }] = await Promise.all([
          supabase.from('users').select(SAFE_USER_COLUMNS).eq('id', uid).maybeSingle(),
          supabase.from('customers').select(SAFE_CUSTOMER_COLUMNS).eq('id', uid).maybeSingle(),
        ]);

        let userProfile: AuthUser;
        let business: OwnerBusinessContext | null = null;

        if (freshDbUser) {
          userProfile = mapDbUserToAuthUser(freshDbUser, rawInput);
          if (userProfile.role === 'owner') {
            business = await sessionAuth.fetchOwnerShop(uid, userProfile.shopId);
          }
        } else if (freshDbCust) {
          userProfile = mapCustomerRowToAuthUser(freshDbCust, rawInput);
        } else {
          const safeRole: UserRole = authUser.user_metadata?.role === 'owner' ? 'owner' : 'customer';
          userProfile = {
            id: uid,
            fullName: authUser.user_metadata?.full_name || targetEmail.split('@')[0],
            name: authUser.user_metadata?.full_name || targetEmail.split('@')[0],
            phone: !isEmailInput ? `+91 ${last10}` : '',
            email: authUser.email || targetEmail,
            role: safeRole,
            isActive: true,
            profileCompleted: false,
            createdAt: new Date().toISOString(),
          };

          try {
            await supabase.from('users').upsert({
              id: uid,
              full_name: userProfile.fullName,
              phone: userProfile.phone,
              email: targetEmail,
              role: userProfile.role,
              is_active: true,
              profile_completed: false,
            });
          } catch {
            // ignore profile mirror error
          }
        }

        sessionAuth.persistSession(userProfile, business);
        return { user: userProfile, business: business || undefined };
      }

      if (authError) {
        try {
          const { data: existsResult } = await supabase.rpc('check_user_exists', { p_identifier: rawInput });
          if (existsResult && existsResult.exists) {
            throw new Error('Incorrect password! Please enter the correct password for your account.');
          }
        } catch (rpcErr: any) {
          if (rpcErr?.message?.includes('Incorrect password')) throw rpcErr;
        }
      }
    }

    // Offline / local registry fallback (uses SHA-256 hash comparison only)
    if (matchedLocal) {
      if (matchedLocal.passwordHash && matchedLocal.passwordHash === hashedInput) {
        sessionAuth.persistSession(matchedLocal.user, matchedLocal.business || null);
        return { user: matchedLocal.user, business: matchedLocal.business || undefined };
      }
      throw new Error('Incorrect password! Please enter the correct password for your account.');
    }

    throw new Error('No account found for this mobile number or email. Please Sign Up first.');
  },

  async loginAsDemoCustomer(): Promise<AuthUser> {
    sessionAuth.persistSession(DEMO_CUSTOMER, null);
    return DEMO_CUSTOMER;
  },

  async loginAsDemoOwner(): Promise<{ user: AuthUser; business: OwnerBusinessContext }> {
    sessionAuth.persistSession(DEMO_OWNER, DEMO_SHOP);
    return { user: DEMO_OWNER, business: DEMO_SHOP };
  },

  async registerCustomer(data: {
    fullName: string;
    phone: string;
    email?: string;
    password: string;
    photoUrl?: string;
  }): Promise<AuthUser> {
    const fullName = data.fullName.trim();
    const cleanPhone = data.phone.trim();
    const cleanDigits = cleanPhone.replace(/\D/g, '');
    const last10 = cleanDigits.slice(-10);
    const password = data.password;

    if (!fullName || fullName.length < 2) {
      throw new Error('Please enter your full name.');
    }
    if (cleanDigits.length < 10 || !/^[6-9]\d{9}$/.test(last10)) {
      throw new Error('Please enter a valid 10-digit Indian mobile number.');
    }
    if (data.email && data.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email.trim())) {
      throw new Error('Please enter a valid email address.');
    }

    const pwdCheck = validatePasswordFormat(password);
    if (!pwdCheck.isValid) {
      throw new Error(pwdCheck.message || 'Password must be at least 6 characters with letters and numbers.');
    }

    const formattedPhone = `+91 ${last10}`;
    const emailToUse = data.email?.trim()
      ? data.email.trim().toLowerCase()
      : `${last10}@foodflow.user`;

    if (isSupabaseConfigured) {
      try {
        const { data: phoneCheck } = await supabase.rpc('check_user_exists', { p_identifier: last10 });
        if (phoneCheck?.exists) {
          throw new Error('This mobile number is already registered. Please Sign In instead.');
        }
        if (data.email?.trim()) {
          const { data: emailCheck } = await supabase.rpc('check_user_exists', {
            p_identifier: data.email.trim().toLowerCase(),
          });
          if (emailCheck?.exists) {
            throw new Error('This email address is already registered. Please Sign In instead.');
          }
        }
      } catch (dupErr: any) {
        if (dupErr?.message?.includes('already registered')) {
          throw dupErr;
        }
      }
    }

    let uid = `c_${Date.now()}_${last10.slice(-6)}`;

    if (isSupabaseConfigured) {
      try {
        const { data: signUpData, error: signUpError } = await supabase.auth.signUp({
          email: emailToUse,
          password,
          options: {
            data: {
              full_name: fullName,
              phone: formattedPhone,
              role: 'customer',
              photo_url: data.photoUrl || null,
            },
          },
        });

        if (signUpData?.user?.id) {
          uid = signUpData.user.id;
        } else if (signUpError && !signUpError.message.includes('already registered')) {
          console.warn('[AuthService] Supabase signUp note:', signUpError.message);
        }
      } catch (e: any) {
        console.warn('[AuthService] Supabase Auth signUp exception:', e?.message);
      }

      try {
        await supabase.auth.signInWithPassword({ email: emailToUse, password });
      } catch {
        // ignore if email confirmation required
      }
    }

    const newUser: AuthUser = {
      id: uid,
      fullName,
      name: fullName,
      phone: formattedPhone,
      email: emailToUse,
      role: 'customer',
      photoUrl: data.photoUrl || undefined,
      avatarUrl: data.photoUrl || undefined,
      profileCompleted: false,
      isActive: true,
      createdAt: new Date().toISOString(),
    };

    const hashedPwd = await hashPassword(password);

    if (isSupabaseConfigured) {
      const customerRecord = {
        id: uid,
        phone: formattedPhone,
        password_hash: hashedPwd,
        email: data.email?.trim() ? data.email.trim().toLowerCase() : null,
        full_name: fullName,
        photo_url: data.photoUrl || null,
        profile_completed: false,
        is_active: true,
        created_at: newUser.createdAt,
        updated_at: new Date().toISOString(),
      };

      try {
        const { error: custErr } = await supabase.from('customers').insert(customerRecord);
        if (custErr && custErr.code !== '23505') {
          console.warn('[AuthService] Error storing in customers table:', custErr.message);
        }
      } catch (err) {
        console.warn('[AuthService] Exception storing in customers table:', err);
      }

      const customerPayload = {
        id: uid,
        full_name: fullName,
        phone: formattedPhone,
        email: emailToUse,
        role: 'customer',
        password_hash: hashedPwd,
        photo_url: data.photoUrl || null,
        profile_completed: false,
        is_active: true,
        created_at: newUser.createdAt,
        updated_at: new Date().toISOString(),
      };

      try {
        const { error: insertErr } = await supabase.from('users').upsert(customerPayload);
        if (insertErr && (insertErr.message?.includes('password') || insertErr.code === '42703')) {
          const { password_hash: _, ...fallbackPayload } = customerPayload;
          await supabase.from('users').upsert(fallbackPayload);
        }
      } catch (err) {
        console.warn('[AuthService] Error storing profile in users table:', err);
      }
    }

    saveLocalUserToRegistry(newUser, hashedPwd, null);
    sessionAuth.persistSession(newUser, null);
    return newUser;
  },

  async completeCustomerProfile(data: {
    fullName: string;
    phone: string;
    latitude: number;
    longitude: number;
    area: string;
    city: string;
    photoUrl?: string;
  }): Promise<AuthUser> {
    const current = sessionAuth.getCurrentUser();
    const uid = current?.id;
    if (!uid || !current) {
      throw new Error('You must be logged in to complete your profile.');
    }

    const updates = {
      full_name: data.fullName.trim(),
      phone: data.phone.trim(),
      latitude: Number(data.latitude),
      longitude: Number(data.longitude),
      area: data.area.trim(),
      city: data.city.trim(),
      photo_url: data.photoUrl?.trim() || null,
      profile_completed: true,
      updated_at: new Date().toISOString(),
    };

    if (isSupabaseConfigured) {
      try {
        await supabase.from('customers').update(updates).eq('id', uid);
      } catch (err) {
        console.warn('[AuthService] Error updating profile in customers table:', err);
      }

      try {
        await supabase.from('users').update(updates).eq('id', uid);
      } catch (err) {
        console.warn('[AuthService] Error updating profile in users table:', err);
      }
    }

    const updatedUser: AuthUser = {
      ...current,
      id: uid,
      fullName: updates.full_name,
      name: updates.full_name,
      phone: updates.phone,
      latitude: updates.latitude,
      longitude: updates.longitude,
      area: updates.area,
      city: updates.city,
      photoUrl: updates.photo_url || undefined,
      profileCompleted: true,
    };

    sessionAuth.persistSession(updatedUser, sessionAuth.getCurrentBusiness());
    return updatedUser;
  },

  async registerOwner(data: {
    fullName: string;
    phone: string;
    email: string;
    password: string;
    shopName?: string;
    shopAddress?: string;
    stallType?: string;
  }): Promise<{ user: AuthUser; shop: OwnerBusinessContext | null }> {
    const fullName = data.fullName.trim();
    const cleanPhone = data.phone.trim();
    const cleanDigits = cleanPhone.replace(/\D/g, '');
    const last10 = cleanDigits.slice(-10);
    const email = data.email.trim().toLowerCase();
    const password = data.password;

    if (!fullName) {
      throw new Error('Full name is required.');
    }
    if (cleanDigits.length < 10 || !/^[6-9]\d{9}$/.test(last10)) {
      throw new Error('Enter a valid 10-digit Indian mobile number.');
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error('Enter a valid email address.');
    }
    const pwdCheck = validatePasswordFormat(password);
    if (!pwdCheck.isValid) {
      throw new Error(pwdCheck.message || 'Password must be at least 6 characters with letters and numbers.');
    }

    let uid = `owner_${Date.now()}_${last10.slice(-6)}`;

    if (isSupabaseConfigured) {
      try {
        const { data: signUpData, error: signUpError } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: {
              full_name: fullName,
              phone: cleanPhone,
              role: 'owner',
            },
          },
        });

        if (signUpData?.user?.id) {
          uid = signUpData.user.id;
        } else if (signUpError) {
          console.warn('[AuthService] Supabase owner signUp note:', signUpError.message);
        }
      } catch (e: any) {
        console.warn('[AuthService] Supabase owner signUp exception:', e?.message);
      }
    }

    const newOwner: AuthUser = {
      id: uid,
      fullName,
      name: fullName,
      phone: `+91 ${last10}`,
      email,
      role: 'owner',
      profileCompleted: false,
      isActive: true,
      createdAt: new Date().toISOString(),
    };

    const ownerHashedPwd = await hashPassword(password);

    if (isSupabaseConfigured) {
      const ownerPayload = {
        id: uid,
        full_name: fullName,
        phone: newOwner.phone,
        email,
        role: 'owner',
        password_hash: ownerHashedPwd,
        profile_completed: false,
        is_active: true,
        created_at: newOwner.createdAt,
        updated_at: new Date().toISOString(),
      };

      try {
        const { error: insertErr } = await supabase.from('users').upsert(ownerPayload);
        if (insertErr && (insertErr.message?.includes('password') || insertErr.code === '42703')) {
          const { password_hash: _, ...fallbackPayload } = ownerPayload;
          await supabase.from('users').upsert(fallbackPayload);
        }
      } catch (err) {
        console.warn('[AuthService] Error storing owner in users table:', err);
      }
    }

    saveLocalUserToRegistry(newOwner, ownerHashedPwd, null);
    sessionAuth.persistSession(newOwner, null);
    return { user: newOwner, shop: null };
  },

  async setupOwnerShop(data: {
    ownerName: string;
    shopName: string;
    description: string;
    phone: string;
    address: string;
    area: string;
    city: string;
    state: string;
    pincode: string;
    latitude: number;
    longitude: number;
    openingTime: string;
    closingTime: string;
    upiId: string;
    stallType?: string;
    image?: string;
  }): Promise<{ user: AuthUser; shop: OwnerBusinessContext }> {
    const current = sessionAuth.getCurrentUser();
    const uid = current?.id;
    if (!uid || !current) {
      throw new Error('You must be logged in to set up your shop.');
    }

    const shopId = `shop-${Date.now().toString().slice(-6)}`;
    const stallType = data.stallType || 'Thela / Food Stall';
    const image =
      data.image ||
      'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&w=800&q=80';

    const dbShopRecord = {
      id: shopId,
      owner_id: uid,
      name: data.shopName.trim(),
      slug: data.shopName.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      stall_type: stallType,
      tagline: data.description.trim() || 'Fresh street food & quick counter pickup',
      description:
        data.description.trim() ||
        `Welcome to ${data.shopName}. Serving fresh items with quick digital counter tokens.`,
      image,
      banner_image: image,
      phone: data.phone.trim(),
      contact_phone: data.phone.trim(),
      address: data.address.trim(),
      area: data.area.trim(),
      city: data.city.trim(),
      state: data.state.trim(),
      pincode: data.pincode.trim(),
      latitude: Number(data.latitude),
      longitude: Number(data.longitude),
      upi_id: data.upiId.trim(),
      opening_time: data.openingTime,
      closing_time: data.closingTime,
      opening_hours: `${data.openingTime} – ${data.closingTime}`,
      is_open: true,
      is_active: true,
      is_pure_veg: true,
      rating: 5.0,
      total_reviews: 0,
      categories: ['snacks', 'fast-food'],
      preparation_time_minutes: '5–10',
      table_service_available: false,
      is_demo: false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    if (isSupabaseConfigured) {
      try {
        await supabase.from('shops').upsert(dbShopRecord);
        await supabase
          .from('users')
          .update({
            full_name: data.ownerName.trim(),
            phone: data.phone.trim(),
            shop_id: shopId,
            profile_completed: true,
            updated_at: new Date().toISOString(),
          })
          .eq('id', uid);
      } catch (err) {
        console.warn('[AuthService] Error inserting shop into Supabase:', err);
      }
    }

    const updatedUser: AuthUser = {
      ...current,
      id: uid,
      fullName: data.ownerName.trim(),
      name: data.ownerName.trim(),
      phone: data.phone.trim(),
      shopId,
      role: 'owner',
      profileCompleted: true,
    };

    const businessContext: OwnerBusinessContext = {
      id: shopId,
      name: dbShopRecord.name,
      ownerId: uid,
      description: dbShopRecord.description,
      phone: dbShopRecord.contact_phone,
      address: dbShopRecord.address,
      area: dbShopRecord.area,
      city: dbShopRecord.city,
      state: dbShopRecord.state,
      pincode: dbShopRecord.pincode,
      latitude: dbShopRecord.latitude,
      longitude: dbShopRecord.longitude,
      stallType: dbShopRecord.stall_type,
      openingTime: dbShopRecord.opening_time,
      closingTime: dbShopRecord.closing_time,
      upiId: dbShopRecord.upi_id,
      isOpen: true,
      isActive: true,
      image: dbShopRecord.image,
      rating: dbShopRecord.rating,
    };

    const createdShop: Shop = {
      id: shopId,
      slug: dbShopRecord.slug,
      name: dbShopRecord.name,
      stallType: dbShopRecord.stall_type as any,
      tagline: dbShopRecord.description,
      description: dbShopRecord.description,
      image: dbShopRecord.image,
      bannerImage: dbShopRecord.image,
      latitude: dbShopRecord.latitude,
      longitude: dbShopRecord.longitude,
      location: {
        address: dbShopRecord.address,
        landmark: `${dbShopRecord.area}, ${dbShopRecord.city}`,
        distanceKm: 0.1,
        latitude: dbShopRecord.latitude,
        longitude: dbShopRecord.longitude,
      },
      isOpen: true,
      openingHours: `${dbShopRecord.opening_time} – ${dbShopRecord.closing_time}`,
      rating: 5.0,
      totalReviews: 0,
      categories: ['snacks', 'fast-food'],
      preparationTimeMinutes: '5–10',
      isPureVeg: true,
      tableServiceAvailable: false,
      featuredItem: `${dbShopRecord.name} Special`,
      isDemo: false,
    };

    const currentShops = shopService.getStoredShops();
    shopService.saveStoredShops([createdShop, ...currentShops.filter((s) => s.id !== shopId)]);

    saveLocalUserToRegistry(updatedUser, undefined, businessContext);
    sessionAuth.persistSession(updatedUser, businessContext);
    return { user: updatedUser, shop: businessContext };
  },

  async updateUserProfile(updates: Partial<AuthUser>): Promise<AuthUser> {
    const current = sessionAuth.getCurrentUser();
    const uid = current?.id;
    if (!uid || !current) {
      throw new Error('User is not authenticated.');
    }

    const fullName = (updates.fullName ?? current.fullName ?? current.name ?? 'User').trim();
    const phone = (updates.phone ?? current.phone ?? '').trim();
    const email = (updates.email ?? current.email ?? '').trim();
    const photoUrl = updates.photoUrl ?? current.photoUrl;
    const avatarUrl = updates.avatarUrl ?? current.avatarUrl ?? photoUrl ?? undefined;

    const updatedUser: AuthUser = {
      ...current,
      ...updates,
      id: uid,
      fullName,
      name: fullName,
      phone,
      email: email || undefined,
      photoUrl: photoUrl || undefined,
      avatarUrl,
    };

    if (!current.isDemo && isSupabaseConfigured) {
      const updateData = {
        full_name: fullName,
        phone,
        email: email || null,
        photo_url: photoUrl || null,
        updated_at: new Date().toISOString(),
      };

      const { error } = await supabase.from('users').update(updateData).eq('id', uid);

      try {
        await supabase.from('customers').update(updateData).eq('id', uid);
      } catch (err) {
        console.warn('[AuthService] Error updating user in customers table:', err);
      }

      if (error) {
        console.error('[AuthService] Error updating user in Supabase:', error);
        throw new Error(error.message || 'Profile update failed.');
      }
    }

    sessionAuth.persistSession(updatedUser, sessionAuth.getCurrentBusiness());
    return updatedUser;
  },

  async updateAvatar(photoUri: string): Promise<AuthUser> {
    return this.updateUserProfile({
      photoUrl: photoUri,
      avatarUrl: photoUri,
    });
  },

  async removeAvatar(): Promise<AuthUser> {
    const current = sessionAuth.getCurrentUser();
    const uid = current?.id;
    if (!uid || !current) {
      throw new Error('User is not authenticated.');
    }

    const updatedUser: AuthUser = {
      ...current,
      photoUrl: undefined,
      avatarUrl: undefined,
      id: uid,
    };

    if (!current.isDemo && isSupabaseConfigured) {
      try {
        await supabase
          .from('users')
          .update({ photo_url: null, updated_at: new Date().toISOString() })
          .eq('id', uid);

        await supabase
          .from('customers')
          .update({ photo_url: null, updated_at: new Date().toISOString() })
          .eq('id', uid);
      } catch (err) {
        console.warn('[AuthService] Error clearing photo_url in Supabase:', err);
      }
    }

    sessionAuth.persistSession(updatedUser, sessionAuth.getCurrentBusiness());
    return updatedUser;
  },

  async updateOwnerShop(updates: Partial<OwnerBusinessContext>): Promise<OwnerBusinessContext> {
    const currentBusiness = sessionAuth.getCurrentBusiness();
    if (!currentBusiness) {
      throw new Error('No active business context found.');
    }

    const updatedShop: OwnerBusinessContext = {
      ...currentBusiness,
      ...updates,
    };

    if (isSupabaseConfigured) {
      try {
        await supabase
          .from('shops')
          .update({
            name: updatedShop.name,
            description: updatedShop.description,
            phone: updatedShop.phone,
            contact_phone: updatedShop.phone,
            address: updatedShop.address,
            area: updatedShop.area,
            city: updatedShop.city,
            state: updatedShop.state,
            pincode: updatedShop.pincode,
            latitude: updatedShop.latitude,
            longitude: updatedShop.longitude,
            stall_type: updatedShop.stallType,
            opening_time: updatedShop.openingTime,
            closing_time: updatedShop.closingTime,
            upi_id: updatedShop.upiId,
            is_open: updatedShop.isOpen ?? true,
            image: updatedShop.image,
            updated_at: new Date().toISOString(),
          })
          .eq('id', updatedShop.id);
      } catch (err) {
        console.warn('[AuthService] Error updating shop in Supabase:', err);
      }
    }

    sessionAuth.persistSession(sessionAuth.getCurrentUser(), updatedShop);
    return updatedShop;
  },

  async resetPassword(
    params: string | { emailOrPhone: string; newPassword?: string }
  ): Promise<{ success: boolean; message: string }> {
    const emailOrPhone = typeof params === 'string' ? params.trim() : params.emailOrPhone.trim();
    const newPassword = typeof params === 'object' ? params.newPassword : undefined;

    const inputValidation = validateEmailOrPhoneInput(emailOrPhone);
    if (!inputValidation.isValid) {
      throw new Error(
        inputValidation.message || 'Please enter a valid registered email or 10-digit mobile number.'
      );
    }

    const { isEmail, cleanEmail, last10 } = inputValidation;

    if (newPassword !== undefined) {
      const pwdCheck = validatePasswordFormat(newPassword);
      if (!pwdCheck.isValid) {
        throw new Error(pwdCheck.message || 'Password must be at least 6 characters with letters and numbers.');
      }

      const newPasswordHash = await hashPassword(newPassword);
      let foundAnyAccount = false;

      if (isSupabaseConfigured) {
        try {
          const { data: existsRes } = await supabase.rpc('check_user_exists', {
            p_identifier: isEmail ? cleanEmail : last10,
          });
          if (existsRes?.exists) {
            foundAnyAccount = true;
          }

          const { data: { session } } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
          if (session?.user) {
            await supabase.auth.updateUser({ password: newPassword });
            foundAnyAccount = true;
          } else if (isEmail) {
            await supabase.auth.resetPasswordForEmail(cleanEmail);
          }
        } catch (e) {
          console.warn('[AuthService] Error during password reset:', e);
        }
      }

      try {
        if (typeof localStorage !== 'undefined') {
          const localUsers = getLocalUsersRegistry();
          const updated = localUsers.map((entry) => {
            const u = entry.user;
            const emailMatches = Boolean(u.email && isEmail && u.email.toLowerCase() === cleanEmail);
            const phoneClean = u.phone ? u.phone.replace(/\D/g, '') : '';
            const phoneMatches = Boolean(!isEmail && phoneClean && last10 && phoneClean.slice(-10) === last10);
            if (emailMatches || phoneMatches) {
              foundAnyAccount = true;
              // Never persist plaintext password in localStorage
              return { user: entry.user, business: entry.business, passwordHash: newPasswordHash };
            }
            return entry;
          });
          localStorage.setItem(LOCAL_USERS_REGISTRY_KEY, JSON.stringify(updated));
        }
      } catch {
        // ignore
      }

      if (!foundAnyAccount) {
        throw new Error('No registered account found with this mobile number or email.');
      }

      return {
        success: true,
        message: 'Password updated successfully! You can now sign in with your new password.',
      };
    }

    return {
      success: true,
      message: `Password reset ready for ${emailOrPhone}. Enter your new password to complete reset.`,
    };
  },
};
