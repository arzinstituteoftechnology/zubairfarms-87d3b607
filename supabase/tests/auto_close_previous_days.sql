-- Run with the privileged SQL test tool. All inserted purchases, closings,
-- adjustments and audit rows are rolled back by the nested exception block.
DO $test$
DECLARE
  tenant uuid := '9296b969-3db9-4956-95d8-b80256f1b09a';
  farm uuid := '2b54d932-5775-47d6-a621-403ba22eea7d';
  today date := (now() AT TIME ZONE 'Asia/Karachi')::date;
  existing_finalized jsonb;
  finalized_after jsonb;
  purchase_id uuid;
  closed integer;
BEGIN
  BEGIN
    SELECT COALESCE(jsonb_object_agg(id::text, to_jsonb(c)), '{}'::jsonb)
      INTO existing_finalized FROM public.stock_closings c
      WHERE tenant_id = tenant AND status = 'finalized' AND reversed_at IS NULL;
    IF EXISTS (SELECT 1 FROM public.stock_closings WHERE tenant_id = tenant
        AND closing_date = today AND meat_type = 'Chicken'
        AND status = 'finalized' AND reversed_at IS NULL) THEN
      RAISE EXCEPTION 'Test requires an open current day';
    END IF;

    INSERT INTO public.purchases (tenant_id, farm_id, meat_type, weight_kg, rate_per_kg, purchase_date, notes)
      VALUES (tenant, farm, 'Chicken', 1, 318, today, 'Rollback-only auto-close regression');
    -- Saving today's first record still closes yesterday's activity.
    IF NOT EXISTS (SELECT 1 FROM public.stock_closings WHERE tenant_id = tenant
        AND closing_date = today - 1 AND meat_type = 'Chicken'
        AND status = 'finalized' AND reversed_at IS NULL) THEN
      RAISE EXCEPTION 'Previous active day was not finalized';
    END IF;

    INSERT INTO public.purchases (tenant_id, farm_id, meat_type, weight_kg, rate_per_kg, purchase_date, notes)
      VALUES (tenant, farm, 'Chicken', 1, 318, today + 365, 'Rollback-only future-date regression');
    closed := public.auto_close_previous_days(tenant, today + 365);
    IF closed < 0 OR closed > 64 THEN
      RAISE EXCEPTION 'Auto-close exceeded the bounded batch: %', closed;
    END IF;
    IF EXISTS (SELECT 1 FROM public.stock_closings WHERE tenant_id = tenant
        AND closing_date >= today AND status = 'finalized' AND reversed_at IS NULL) THEN
      RAISE EXCEPTION 'Future date finalized today or a later day';
    END IF;
    -- Exercise the user's next save, not only the closing counts.
    INSERT INTO public.purchases (tenant_id, farm_id, meat_type, weight_kg, rate_per_kg, purchase_date, notes)
      VALUES (tenant, farm, 'Chicken', 1, 318, today, 'Rollback-only subsequent save') RETURNING id INTO purchase_id;
    IF NOT EXISTS (SELECT 1 FROM public.purchases WHERE id = purchase_id) THEN
      RAISE EXCEPTION 'Subsequent current-day purchase did not save';
    END IF;

    SELECT COALESCE(jsonb_object_agg(id::text, to_jsonb(c)), '{}'::jsonb)
      INTO finalized_after FROM public.stock_closings c
      WHERE existing_finalized ? id::text;
    IF finalized_after IS DISTINCT FROM existing_finalized THEN
      RAISE EXCEPTION 'Existing finalized closing was changed';
    END IF;
    RAISE EXCEPTION USING ERRCODE = 'ZX001', MESSAGE = 'Rollback successful regression fixtures';
  EXCEPTION WHEN SQLSTATE 'ZX001' THEN
    RAISE NOTICE 'PASS: previous day closes, future dates preserve today, next purchase saves, batch bounded, finalized rows unchanged; fixtures rolled back';
  END;
END $test$;