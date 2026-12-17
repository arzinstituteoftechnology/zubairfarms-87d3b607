CREATE OR REPLACE FUNCTION public.compute_closing_cost_rate(p_tenant uuid, p_meat text, p_date date)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'public'
AS $fn$
  SELECT COALESCE(
    (SELECT SUM(s.weight_kg * s.cost_per_kg) / NULLIF(SUM(s.weight_kg), 0)
       FROM public.supplies s
      WHERE s.tenant_id = COALESCE(p_tenant, public.current_tenant_id())
        AND s.meat_type = p_meat AND s.supply_date = p_date AND s.reversed_at IS NULL),
    (SELECT SUM(p.total_amount) / NULLIF(SUM(p.weight_kg), 0)
       FROM public.purchases p
      WHERE p.tenant_id = COALESCE(p_tenant, public.current_tenant_id())
        AND p.meat_type = p_meat AND p.purchase_date = p_date AND p.reversed_at IS NULL),
    (SELECT NULLIF(SUM(p.total_amount), 0) / NULLIF(SUM(p.weight_kg), 0)
       FROM public.purchases p
      WHERE p.tenant_id = COALESCE(p_tenant, public.current_tenant_id())
        AND p.meat_type = p_meat AND p.reversed_at IS NULL
        AND p.purchase_date <= p_date
        AND p.purchase_date >= (p_date - INTERVAL '29 days')::date),
    0
  )
$fn$;

REVOKE ALL ON FUNCTION public.compute_closing_cost_rate(uuid, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.compute_closing_cost_rate(uuid, text, date) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.closing_cost_rates(p_from date, p_to date)
RETURNS TABLE(closing_date date, meat_type text, cost_rate numeric)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO 'public'
AS $fn$
  SELECT c.closing_date, c.meat_type,
         public.compute_closing_cost_rate(c.tenant_id, c.meat_type, c.closing_date)
    FROM public.stock_closings c
   WHERE c.closing_date BETWEEN p_from AND p_to
     AND ABS(COALESCE(c.variance_weight, 0)) >= 0.001
$fn$;

REVOKE ALL ON FUNCTION public.closing_cost_rates(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.closing_cost_rates(date, date) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.finalize_stock_closing(p_id uuid)
 RETURNS stock_closings
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _c public.stock_closings;
  _rate numeric;
  _shortage_kg numeric;
  _variance numeric;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO _c FROM public.stock_closings WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Closing not found'; END IF;
  IF _c.status = 'finalized' AND _c.reversed_at IS NULL THEN RETURN _c; END IF;

  IF NOT public.has_permission(auth.uid(), 'stock_closing', 'approve')
     AND NOT public.is_super_admin()
     AND NOT public.is_tenant_owner(auth.uid()) THEN
    INSERT INTO public.activity_logs (action, entity, entity_id, tenant_id, metadata, actor_user_id)
    VALUES ('unauthorized_closing_attempt', 'stock_closing', _c.id, _c.tenant_id,
      jsonb_build_object('required_action', 'approve'), auth.uid());
    RAISE EXCEPTION 'You do not have permission to finalize closings' USING ERRCODE = '42501';
  END IF;

  IF _c.physical_stock IS NULL THEN
    RAISE EXCEPTION 'Physical stock is required to finalize' USING ERRCODE = '22023';
  END IF;
  IF _c.physical_stock < 0 THEN
    RAISE EXCEPTION 'Physical closing stock cannot be negative' USING ERRCODE = '22023';
  END IF;

  -- A negative expected stock is allowed (surplus: supply exceeded purchase,
  -- e.g. moisture/weight gain) as long as physical >= 0 and a reason is given.
  _variance := ROUND(COALESCE(_c.variance_weight, _c.physical_stock - _c.system_stock), 3);
  IF ABS(_variance) >= 0.001 AND (_c.reason IS NULL OR length(trim(_c.reason)) = 0) THEN
    RAISE EXCEPTION 'A variance reason is required when physical closing does not match expected' USING ERRCODE = '22023';
  END IF;

  IF ABS(_variance) >= 0.001 THEN
    INSERT INTO public.stock_adjustments
      (tenant_id, adjustment_date, meat_type, quantity_kg, reason, reason_id, notes,
       closing_id, created_by, farm_id, shop_id, bird_count)
    VALUES (_c.tenant_id, _c.closing_date, _c.meat_type, _variance, _c.reason, _c.reason_id, _c.notes,
       _c.id, auth.uid(), _c.farm_id, _c.shop_id, _c.bird_count)
    ON CONFLICT (closing_id) WHERE closing_id IS NOT NULL AND original_adjustment_id IS NULL AND reversed_at IS NULL
    DO NOTHING;
  END IF;

  _shortage_kg := GREATEST(0, -_variance);
  -- Actual cost rate for the day (supplies cost -> day purchases -> 30-day WAR).
  _rate := public.compute_closing_cost_rate(_c.tenant_id, _c.meat_type, _c.closing_date);

  UPDATE public.stock_closings
     SET status = 'finalized',
         finalized_at = now(),
         finalized_by = auth.uid(),
         reversed_at = NULL,
         reversed_by = NULL,
         shortage_cost = ROUND(_shortage_kg * _rate, 2),
         variance_weight = _variance,
         variance_type = CASE
            WHEN ABS(_variance) < 0.001 THEN 'balanced'
            WHEN _variance < 0 THEN 'shortage'
            ELSE 'surplus'
         END::public.stock_variance_type
   WHERE id = _c.id
   RETURNING * INTO _c;

  INSERT INTO public.activity_logs (action, entity, entity_id, tenant_id, metadata, actor_user_id)
  VALUES ('closing_finalized', 'stock_closing', _c.id, _c.tenant_id,
    jsonb_build_object(
      'closing_date', _c.closing_date, 'meat_type', _c.meat_type,
      'expected', _c.expected_closing_stock, 'physical', _c.physical_stock,
      'variance_weight', _variance, 'variance_type', _c.variance_type,
      'cost_rate', _rate, 'shortage_cost', _c.shortage_cost,
      'surplus_credit', ROUND(GREATEST(0, _variance) * _rate, 2)
    ), auth.uid());

  RETURN _c;
END $function$;