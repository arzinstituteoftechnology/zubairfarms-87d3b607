/**
 * Actual cost rate used to value a Daily Closing variance (shortage / surplus).
 *
 * For a closing date + meat type the rate is, in order:
 *   1. that date's non-reversed supplies: Σ(weight × cost_per_kg) / Σ weight
 *      (the same cost basis Gross Profit uses),
 *   2. that date's purchases: Σ total_amount / Σ weight,
 *   3. the 30-day weighted average purchase rate (last fallback).
 *
 * The rule lives in the database (`compute_closing_cost_rate`), which
 * `finalize_stock_closing` also uses, so every screen values variance the same way.
 */
import { supabase } from "@/integrations/supabase/client";

export const rateKey = (date: string, meat: string) => `${date}|${meat}`;

/** Rates for every closing with a variance between two dates, keyed by rateKey(). */
export async function fetchClosingCostRates(from: string, to: string): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  const page = 1000;
  for (let offset = 0; ; offset += page) {
    const { data, error } = await (supabase as any)
      .rpc("closing_cost_rates", { p_from: from, p_to: to })
      .order("closing_date").order("meat_type")
      .range(offset, offset + page - 1);
    if (error) throw error;
    (data ?? []).forEach((r: any) => map.set(rateKey(r.closing_date, r.meat_type), Number(r.cost_rate ?? 0)));
    if ((data ?? []).length < page) break;
  }
  return map;
}

/** Rate for one meat type on one date (works before a closing row exists). */
export async function fetchClosingCostRate(meat: string, date: string, tenantId?: string | null): Promise<number> {
  const { data, error } = await (supabase as any).rpc("compute_closing_cost_rate", {
    p_tenant: tenantId ?? null, p_meat: meat, p_date: date,
  });
  if (error) throw error;
  return Number(data ?? 0);
}
