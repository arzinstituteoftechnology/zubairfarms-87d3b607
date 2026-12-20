DO $migration$
DECLARE old_def text; new_def text;
BEGIN
  SELECT pg_get_functiondef('public.auto_close_previous_days(uuid,date)'::regprocedure) INTO old_def;
  new_def := replace(old_def,
    'IF p_tenant IS NULL OR p_before IS NULL THEN RETURN 0; END IF;',
    'IF p_tenant IS NULL OR p_before IS NULL THEN RETURN 0; END IF;
  p_before := LEAST(p_before, (now() AT TIME ZONE ''Asia/Karachi'')::date);');
  new_def := replace(new_def,
    '    WITH mv AS (',
    '    WITH candidates AS MATERIALIZED (
      SELECT d, m FROM (
        SELECT purchase_date AS d, meat_type AS m FROM public.purchases
         WHERE tenant_id = p_tenant AND reversed_at IS NULL AND purchase_date < p_before
        UNION
        SELECT supply_date, meat_type FROM public.supplies
         WHERE tenant_id = p_tenant AND reversed_at IS NULL AND supply_date < p_before
        UNION
        SELECT ps.sale_date, i.meat_type FROM public.pos_sales ps
          JOIN public.pos_sale_items i ON i.sale_id = ps.id
         WHERE ps.tenant_id = p_tenant AND ps.voided_at IS NULL AND ps.sale_date < p_before
      ) dates
      WHERE NOT EXISTS (SELECT 1 FROM public.stock_closings c
        WHERE c.tenant_id = p_tenant AND c.closing_date = dates.d AND c.meat_type = dates.m
          AND c.status = ''finalized'' AND c.reversed_at IS NULL)
      ORDER BY d DESC, m LIMIT 64
    ), mv AS (');
  new_def := replace(new_def,
    'FROM public.purchases WHERE tenant_id = p_tenant AND reversed_at IS NULL AND purchase_date < p_before GROUP BY 1, 2',
    'FROM public.purchases p JOIN candidates k ON k.d = p.purchase_date AND k.m = p.meat_type
       WHERE p.tenant_id = p_tenant AND p.reversed_at IS NULL GROUP BY 1, 2');
  new_def := replace(new_def,
    'FROM public.supplies WHERE tenant_id = p_tenant AND reversed_at IS NULL AND supply_date < p_before GROUP BY 1, 2',
    'FROM public.supplies s JOIN candidates k ON k.d = s.supply_date AND k.m = s.meat_type
       WHERE s.tenant_id = p_tenant AND s.reversed_at IS NULL GROUP BY 1, 2');
  new_def := replace(new_def,
    'FROM public.pos_sale_items i JOIN public.pos_sales ps ON ps.id = i.sale_id
       WHERE ps.tenant_id = p_tenant AND ps.voided_at IS NULL AND ps.sale_date < p_before GROUP BY 1, 2',
    'FROM public.pos_sale_items i JOIN public.pos_sales ps ON ps.id = i.sale_id
        JOIN candidates k ON k.d = ps.sale_date AND k.m = i.meat_type
       WHERE ps.tenant_id = p_tenant AND ps.voided_at IS NULL GROUP BY 1, 2');
  IF new_def = old_def OR position('LIMIT 64' IN new_def) = 0
     OR position('p_before := LEAST' IN new_def) = 0
     OR position('purchase_date < p_before GROUP' IN new_def) > 0
     OR position('supply_date < p_before GROUP' IN new_def) > 0
     OR position('sale_date < p_before GROUP' IN new_def) > 0 THEN
    RAISE EXCEPTION 'Auto-close definition did not match expected migration inputs';
  END IF;
  EXECUTE new_def;
END $migration$;
CREATE OR REPLACE FUNCTION public.trg_auto_close_previous_days()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _d date;
BEGIN
  BEGIN
    _d := LEAST(NULLIF(to_jsonb(NEW)->>TG_ARGV[0], '')::date,
                (now() AT TIME ZONE 'Asia/Karachi')::date);
    PERFORM public.auto_close_previous_days(NEW.tenant_id, _d);
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    PERFORM set_config('app.auto_close', 'off', true);
    RAISE WARNING 'auto close failed: %', SQLERRM;
  END;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public.trg_auto_close_previous_days() FROM PUBLIC, anon, authenticated;