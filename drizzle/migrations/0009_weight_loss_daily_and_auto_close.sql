CREATE OR REPLACE FUNCTION public.compute_closing_cost_rate(p_tenant uuid, p_meat text, p_date date)
 RETURNS numeric
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(
    -- 1. weighted average of the day's purchases (total already nets faraq)
    (SELECT NULLIF(SUM(p.total_amount), 0) / NULLIF(SUM(p.weight_kg), 0)
       FROM public.purchases p
      WHERE p.tenant_id = COALESCE(p_tenant, public.current_tenant_id())
        AND p.meat_type = p_meat AND p.purchase_date = p_date AND p.reversed_at IS NULL),
    -- 2. the day's supplies cost basis
    (SELECT NULLIF(SUM(s.weight_kg * s.cost_per_kg), 0) / NULLIF(SUM(s.weight_kg), 0)
       FROM public.supplies s
      WHERE s.tenant_id = COALESCE(p_tenant, public.current_tenant_id())
        AND s.meat_type = p_meat AND s.supply_date = p_date AND s.reversed_at IS NULL),
    -- 3. 30-day weighted average purchase rate
    (SELECT NULLIF(SUM(p.total_amount), 0) / NULLIF(SUM(p.weight_kg), 0)
       FROM public.purchases p
      WHERE p.tenant_id = COALESCE(p_tenant, public.current_tenant_id())
        AND p.meat_type = p_meat AND p.reversed_at IS NULL
        AND p.purchase_date <= p_date
        AND p.purchase_date >= (p_date - INTERVAL '29 days')::date),
    0
  )
$function$;

-- Per day + meat type: weight loss (purchased − supplied − POS sold) valued at the
-- day's actual cost rate. A finalized, unreversed closing supplies its own variance.
CREATE OR REPLACE FUNCTION public.daily_weight_loss(p_from date, p_to date, p_tenant uuid DEFAULT NULL)
 RETURNS TABLE(day date, meat_type text, purchased_kg numeric, sold_kg numeric, cost_rate numeric,
               shortage_kg numeric, surplus_kg numeric, shortage_cost numeric, surplus_credit numeric, finalized boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH t AS (SELECT COALESCE(p_tenant, public.current_tenant_id()) AS id),
  mv AS (
    SELECT p.purchase_date AS d, p.meat_type AS m, SUM(p.weight_kg) AS p, 0::numeric AS s
      FROM public.purchases p, t
     WHERE p.tenant_id = t.id AND p.reversed_at IS NULL AND p.purchase_date BETWEEN p_from AND p_to
     GROUP BY 1, 2
    UNION ALL
    SELECT s.supply_date, s.meat_type, 0, SUM(s.weight_kg)
      FROM public.supplies s, t
     WHERE s.tenant_id = t.id AND s.reversed_at IS NULL AND s.supply_date BETWEEN p_from AND p_to
     GROUP BY 1, 2
    UNION ALL
    SELECT ps.sale_date, i.meat_type, 0, SUM(i.weight_kg)
      FROM public.pos_sale_items i JOIN public.pos_sales ps ON ps.id = i.sale_id, t
     WHERE ps.tenant_id = t.id AND ps.voided_at IS NULL AND ps.sale_date BETWEEN p_from AND p_to
     GROUP BY 1, 2
  ),
  agg AS (SELECT d, m, SUM(p) AS p, SUM(s) AS s FROM mv GROUP BY 1, 2),
  fc AS (
    SELECT c.closing_date AS d, c.meat_type AS m, SUM(COALESCE(c.variance_weight, 0)) AS v
      FROM public.stock_closings c, t
     WHERE c.tenant_id = t.id AND c.status = 'finalized' AND c.reversed_at IS NULL
       AND c.closing_date BETWEEN p_from AND p_to
     GROUP BY 1, 2
  ),
  k AS (
    SELECT COALESCE(a.d, f.d) AS d, COALESCE(a.m, f.m) AS m,
           COALESCE(a.p, 0) AS p, COALESCE(a.s, 0) AS s,
           (f.d IS NOT NULL) AS fin,
           CASE WHEN f.d IS NOT NULL THEN -f.v ELSE COALESCE(a.p, 0) - COALESCE(a.s, 0) END AS loss
      FROM agg a FULL JOIN fc f ON f.d = a.d AND f.m = a.m
  ),
  r AS (SELECT k.*, public.compute_closing_cost_rate(t.id, k.m, k.d) AS rate FROM k, t)
  SELECT d, m, p, s, rate,
         ROUND(GREATEST(loss, 0), 3), ROUND(GREATEST(-loss, 0), 3),
         ROUND(ROUND(GREATEST(loss, 0), 3) * rate, 2), ROUND(ROUND(GREATEST(-loss, 0), 3) * rate, 2),
         fin
    FROM r
$function$;
GRANT EXECUTE ON FUNCTION public.daily_weight_loss(date, date, uuid) TO authenticated, service_role;

-- Internal writes of the auto-close skip the per-user permission check.
CREATE OR REPLACE FUNCTION public.enforce_permission_trigger()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _module text; _action text; _tid uuid; _eid uuid;
BEGIN
  IF auth.uid() IS NULL THEN RETURN COALESCE(NEW, OLD); END IF;
  IF public.is_super_admin() THEN RETURN COALESCE(NEW, OLD); END IF;
  IF current_setting('app.auto_close', true) = 'on' AND TG_ARGV[0] = 'stock_closing' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  _module := TG_ARGV[0];
  _action := CASE TG_OP WHEN 'INSERT' THEN 'create' WHEN 'UPDATE' THEN 'edit' WHEN 'DELETE' THEN 'delete' END;
  IF NOT public.has_permission(auth.uid(), _module, _action) THEN
    _tid := COALESCE(
      NULLIF((CASE WHEN TG_OP IN ('INSERT','UPDATE') THEN to_jsonb(NEW)->>'tenant_id'
                   ELSE to_jsonb(OLD)->>'tenant_id' END), '')::uuid,
      public.current_tenant_id()
    );
    _eid := NULLIF((CASE WHEN TG_OP IN ('INSERT','UPDATE') THEN to_jsonb(NEW)->>'id'
                         ELSE to_jsonb(OLD)->>'id' END), '')::uuid;
    INSERT INTO public.activity_logs (action, entity, entity_id, tenant_id, metadata, actor_user_id)
    VALUES ('unauthorized_action_attempt', _module, _eid, _tid,
      jsonb_build_object('required_action', _action, 'op', TG_OP), auth.uid());
    RAISE EXCEPTION 'You do not have permission to % on %', _action, _module USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE(NEW, OLD);
END; $function$;

-- Finalize every day before p_before that has activity but no finalized closing:
-- physical stock 0, the whole remainder is weight loss (or moisture gain).
CREATE OR REPLACE FUNCTION public.auto_close_previous_days(p_tenant uuid, p_before date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _r record; _id uuid; _exp numeric; _var numeric; _rate numeric; _reason text; _reason_id uuid; _n integer := 0;
BEGIN
  IF p_tenant IS NULL OR p_before IS NULL THEN RETURN 0; END IF;
  PERFORM set_config('app.auto_close', 'on', true);
  FOR _r IN
    WITH mv AS (
      SELECT purchase_date AS d, meat_type AS m, SUM(weight_kg) AS p, 0::numeric AS s, 0::numeric AS pos
        FROM public.purchases WHERE tenant_id = p_tenant AND reversed_at IS NULL AND purchase_date < p_before GROUP BY 1, 2
      UNION ALL
      SELECT supply_date, meat_type, 0, SUM(weight_kg), 0
        FROM public.supplies WHERE tenant_id = p_tenant AND reversed_at IS NULL AND supply_date < p_before GROUP BY 1, 2
      UNION ALL
      SELECT ps.sale_date, i.meat_type, 0, 0, SUM(i.weight_kg)
        FROM public.pos_sale_items i JOIN public.pos_sales ps ON ps.id = i.sale_id
       WHERE ps.tenant_id = p_tenant AND ps.voided_at IS NULL AND ps.sale_date < p_before GROUP BY 1, 2
    )
    SELECT d, m, SUM(p) AS p, SUM(s) AS s, SUM(pos) AS pos
      FROM mv
     GROUP BY d, m
    HAVING NOT EXISTS (SELECT 1 FROM public.stock_closings c
                        WHERE c.tenant_id = p_tenant AND c.closing_date = mv.d AND c.meat_type = mv.m
                          AND c.status = 'finalized' AND c.reversed_at IS NULL)
     ORDER BY d, m
  LOOP
    _exp := ROUND(_r.p - _r.s - _r.pos, 3);
    _var := -_exp;
    _reason := CASE WHEN _var < 0 THEN 'weight_loss' WHEN _var > 0 THEN 'moisture_gain' ELSE NULL END;
    _reason_id := NULL;
    IF _reason IS NOT NULL THEN
      SELECT id INTO _reason_id FROM public.stock_adjustment_reasons
       WHERE tenant_id = p_tenant AND code = _reason LIMIT 1;
    END IF;
    _rate := public.compute_closing_cost_rate(p_tenant, _r.m, _r.d);

    INSERT INTO public.stock_closings AS c
      (tenant_id, closing_date, meat_type, opening_stock, purchases_kg, supplies_kg, adjustments_kg,
       positive_adjustments_kg, negative_adjustments_kg, mortality_weight, system_stock, expected_closing_stock,
       physical_stock, difference, variance_weight, variance_type, reason, reason_id, notes, shortage_cost,
       status, finalized_at, finalized_by, created_by)
    VALUES
      (p_tenant, _r.d, _r.m, 0, _r.p, _r.s, -_r.pos, 0, _r.pos, 0, _exp, _exp,
       0, _var, _var,
       (CASE WHEN _var = 0 THEN 'balanced' WHEN _var < 0 THEN 'shortage' ELSE 'surplus' END)::public.stock_variance_type,
       _reason, _reason_id, 'Auto-closed: no stock remains at day end',
       ROUND(GREATEST(_exp, 0) * _rate, 2), 'finalized', now(), auth.uid(), auth.uid())
    ON CONFLICT (tenant_id, closing_date, meat_type) DO UPDATE SET
       opening_stock = 0, purchases_kg = EXCLUDED.purchases_kg, supplies_kg = EXCLUDED.supplies_kg,
       adjustments_kg = EXCLUDED.adjustments_kg, positive_adjustments_kg = 0,
       negative_adjustments_kg = EXCLUDED.negative_adjustments_kg, mortality_weight = 0,
       system_stock = EXCLUDED.system_stock, expected_closing_stock = EXCLUDED.expected_closing_stock,
       physical_stock = 0, difference = EXCLUDED.difference, variance_weight = EXCLUDED.variance_weight,
       variance_type = EXCLUDED.variance_type, reason = EXCLUDED.reason, reason_id = EXCLUDED.reason_id,
       notes = EXCLUDED.notes, shortage_cost = EXCLUDED.shortage_cost, status = 'finalized',
       finalized_at = now(), finalized_by = auth.uid(),
       reversed_at = NULL, reversed_by = NULL, reversal_reason = NULL, reversal_notes = NULL,
       farm_id = NULL, shop_id = NULL, bird_count = NULL
     WHERE NOT (c.status = 'finalized' AND c.reversed_at IS NULL)
    RETURNING c.id INTO _id;

    IF _id IS NOT NULL THEN
      IF _var <> 0 THEN
        INSERT INTO public.stock_adjustments
          (tenant_id, adjustment_date, meat_type, quantity_kg, reason, reason_id, notes, closing_id, created_by)
        VALUES (p_tenant, _r.d, _r.m, _var, _reason, _reason_id, 'Auto-closed: no stock remains at day end', _id, auth.uid())
        ON CONFLICT (closing_id) WHERE closing_id IS NOT NULL AND original_adjustment_id IS NULL AND reversed_at IS NULL
        DO NOTHING;
      END IF;
      INSERT INTO public.activity_logs (action, entity, entity_id, tenant_id, metadata, actor_user_id)
      VALUES ('closing_auto_finalized', 'stock_closing', _id, p_tenant,
        jsonb_build_object('closing_date', _r.d, 'meat_type', _r.m, 'expected', _exp, 'physical', 0,
          'variance_weight', _var, 'cost_rate', _rate), auth.uid());
      _n := _n + 1;
    END IF;
  END LOOP;
  PERFORM set_config('app.auto_close', 'off', true);
  RETURN _n;
END $function$;
REVOKE ALL ON FUNCTION public.auto_close_previous_days(uuid, date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.trg_auto_close_previous_days()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _d date;
BEGIN
  _d := NULLIF(to_jsonb(NEW)->>TG_ARGV[0], '')::date;
  BEGIN
    PERFORM public.auto_close_previous_days(NEW.tenant_id, _d);
  EXCEPTION WHEN OTHERS THEN
    -- never block the user's own save because of the automatic closing
    PERFORM set_config('app.auto_close', 'off', true);
    RAISE WARNING 'auto close failed: %', SQLERRM;
  END;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public.trg_auto_close_previous_days() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS zz_auto_close_previous_days ON public.purchases;
CREATE TRIGGER zz_auto_close_previous_days AFTER INSERT ON public.purchases
  FOR EACH ROW EXECUTE FUNCTION public.trg_auto_close_previous_days('purchase_date');
DROP TRIGGER IF EXISTS zz_auto_close_previous_days ON public.supplies;
CREATE TRIGGER zz_auto_close_previous_days AFTER INSERT ON public.supplies
  FOR EACH ROW EXECUTE FUNCTION public.trg_auto_close_previous_days('supply_date');