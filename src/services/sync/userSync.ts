import { supabase } from '../../supabase';
import { DatabaseUser } from '../../types';
import { USER_PROFILE_COLUMNS } from './normalizers';
import { endSync, startSync } from './syncState';

export const userSync = {
  async createUser(user: DatabaseUser): Promise<void> {
    startSync();
    try {
      await supabase.from('users').upsert({
        id: user.id,
        phone: user.phone,
        email: user.email,
        full_name: user.fullName || user.name,
        role: user.role === 'admin' ? 'customer' : user.role, // Prevent self-escalation
        shop_id: user.shopId,
        latitude: user.latitude,
        longitude: user.longitude,
        area: user.area,
        city: user.city,
        photo_url: user.photoUrl,
        profile_completed: user.profileCompleted ?? false,
        is_active: user.isActive !== false,
        created_at: user.createdAt,
        updated_at: new Date().toISOString(),
      });
    } catch (err) {
      console.warn('[Supabase] Error creating user:', err);
    } finally {
      endSync();
    }
  },

  async getUser(userId: string): Promise<DatabaseUser | null> {
    startSync();
    try {
      const { data, error } = await supabase
        .from('users')
        .select(USER_PROFILE_COLUMNS)
        .eq('id', userId)
        .maybeSingle();

      if (error || !data) return null;
      const row = data as any;

      return {
        id: row.id,
        phone: row.phone || '',
        email: row.email,
        fullName: row.full_name,
        name: row.full_name,
        role: row.role,
        shopId: row.shop_id,
        latitude: row.latitude,
        longitude: row.longitude,
        area: row.area,
        city: row.city,
        photoUrl: row.photo_url,
        profileCompleted: row.profile_completed,
        isActive: row.is_active,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
    } catch (err) {
      console.warn('[Supabase] Error getting user:', err);
      return null;
    } finally {
      endSync();
    }
  },

  async updateUser(userId: string, updates: Partial<DatabaseUser>): Promise<void> {
    startSync();
    try {
      const dbUpdates: Record<string, any> = {
        updated_at: new Date().toISOString(),
      };
      if (updates.fullName !== undefined) dbUpdates.full_name = updates.fullName;
      if (updates.name !== undefined) dbUpdates.full_name = updates.name;
      if (updates.phone !== undefined) dbUpdates.phone = updates.phone;
      if (updates.email !== undefined) dbUpdates.email = updates.email;
      if (updates.photoUrl !== undefined) dbUpdates.photo_url = updates.photoUrl;
      if (updates.profileCompleted !== undefined) dbUpdates.profile_completed = updates.profileCompleted;
      if (updates.latitude !== undefined) dbUpdates.latitude = updates.latitude;
      if (updates.longitude !== undefined) dbUpdates.longitude = updates.longitude;
      if (updates.area !== undefined) dbUpdates.area = updates.area;
      if (updates.city !== undefined) dbUpdates.city = updates.city;
      if (updates.isActive !== undefined) dbUpdates.is_active = updates.isActive;

      await supabase.from('users').update(dbUpdates).eq('id', userId);
    } catch (err) {
      console.warn('[Supabase] Error updating user:', err);
    } finally {
      endSync();
    }
  },

  async deleteUser(userId: string): Promise<void> {
    await this.updateUser(userId, { isActive: false });
  },
};
