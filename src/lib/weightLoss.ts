// Daily weight loss (remaining weight at cost) — one source for every screen.
import { supabase } from "@/integrations/supabase/client";
import type { WeightLossRow } from "../../supabase/functions/_shared/report-calculations/weightLoss.ts";
export * from "../../supabase/functions/_shared/report-calculations/weightLoss.ts";

/** Per day + meat type weight loss between two dates (inclusive). */
export async function fetchDailyWeightLoss(from: string, to: string): Promise<WeightLossRow[]> {
  const out: WeightLossRow[] = [];
  const page = 1000;
  for (let offset = 0; ; offset += page) {
    const { data, error } = await (supabase as any)
      .rpc("daily_weight_loss", { p_from: from, p_to: to })
      .order("day").order("meat_type")
      .range(offset, offset + page - 1);
    if (error) throw error;
    out.push(...((data ?? []) as WeightLossRow[]));
    if ((data ?? []).length < page) break;
  }
  return out;
}
