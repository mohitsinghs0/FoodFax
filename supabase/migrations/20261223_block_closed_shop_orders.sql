-- ============================================================================
-- FoodFax Migration: Block Orders on Closed / Inactive / Suspended Shops
-- Date: 2026-12-23
-- Purpose:
--   Enforce at the PostgreSQL layer that NO order can ever be inserted for a
--   shop whose `is_open = false`, `is_active = false`, or `is_suspended = true`,
--   even from stale browser tabs or direct REST calls.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.prevent_order_on_closed_shop()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_open boolean;
  v_is_active boolean;
  v_is_suspended boolean;
BEGIN
  SELECT is_open, is_active, is_suspended
    INTO v_is_open, v_is_active, v_is_suspended
  FROM public.shops
  WHERE id = NEW.shop_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SHOP_NOT_FOUND: This stall does not exist.'
      USING ERRCODE = 'P0001';
  END IF;

  IF COALESCE(v_is_active, true) = false OR COALESCE(v_is_suspended, false) = true THEN
    RAISE EXCEPTION 'SHOP_INACTIVE: This stall is currently unavailable.'
      USING ERRCODE = 'P0001';
  END IF;

  IF COALESCE(v_is_open, true) = false THEN
    RAISE EXCEPTION 'SHOP_CLOSED: This shop is currently closed and not accepting orders.'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_order_on_closed_shop ON public.orders;
CREATE TRIGGER trg_prevent_order_on_closed_shop
  BEFORE INSERT ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_order_on_closed_shop();
