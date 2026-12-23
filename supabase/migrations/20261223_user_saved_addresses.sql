-- ============================================================================
-- FoodFax Migration: User Saved Addresses & Recent Locations
-- Date: 2026-12-23
-- Purpose:
--   Store each user's saved addresses (Home/Work/Other, flat/floor, street,
--   receiver details, door photo, reach instructions) and recently searched
--   locations directly inside their own profile rows (`public.customers` and
--   `public.users`), plus a scoped public storage bucket for optional door/
--   building photos.
-- ============================================================================

-- 1. Extend public.customers (strictly additive, idempotent)
ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS saved_addresses jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS recent_locations jsonb NOT NULL DEFAULT '[]'::jsonb;

-- 2. Extend public.users so every authenticated account (customer/owner/admin)
--    can store and retrieve their own delivery addresses & primary location
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS address text,
  ADD COLUMN IF NOT EXISTS pincode text,
  ADD COLUMN IF NOT EXISTS saved_addresses jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS recent_locations jsonb NOT NULL DEFAULT '[]'::jsonb;

-- 3. Optional public storage bucket for door/building photos (scoped per user folder)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'address_photos',
  'address_photos',
  true,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname = 'Address photos public read'
  ) THEN
    CREATE POLICY "Address photos public read"
      ON storage.objects FOR SELECT
      USING (bucket_id = 'address_photos');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname = 'Users upload own address photos'
  ) THEN
    CREATE POLICY "Users upload own address photos"
      ON storage.objects FOR INSERT TO authenticated
      WITH CHECK (
        bucket_id = 'address_photos'
        AND (storage.foldername(name))[1] = auth.uid()::text
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname = 'Users update own address photos'
  ) THEN
    CREATE POLICY "Users update own address photos"
      ON storage.objects FOR UPDATE TO authenticated
      USING (
        bucket_id = 'address_photos'
        AND (storage.foldername(name))[1] = auth.uid()::text
      )
      WITH CHECK (
        bucket_id = 'address_photos'
        AND (storage.foldername(name))[1] = auth.uid()::text
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname = 'Users delete own address photos'
  ) THEN
    CREATE POLICY "Users delete own address photos"
      ON storage.objects FOR DELETE TO authenticated
      USING (
        bucket_id = 'address_photos'
        AND (storage.foldername(name))[1] = auth.uid()::text
      );
  END IF;
END $$;

-- Refresh PostgREST schema cache immediately
NOTIFY pgrst, 'reload schema';
