/**
 * Weight loss rule: no stock remains at day end. Whatever was purchased but not
 * supplied or sold over the counter that day is WEIGHT LOSS (never inventory),
 * deducted from Net Profit at the day's actual cost rate (weighted average of
 * that day's purchases, rate − faraq). Supplying more than was purchased is a
 * surplus, credited at the same rate. This applies whether or not the day's
 * closing is finalized; a finalized, unreversed closing supplies its own variance.
 *
 * The per-day rows come from the database function `daily_weight_loss`, so every
 * screen, report and email reads the same figures.
 */
import { valueClosingVariance } from "./closingVariance.ts";

export interface WeightLossRow {
  day: string;
  meat_type: string;
  purchased_kg: number | string;
  sold_kg: number | string;
  cost_rate: number | string;
  shortage_kg: number | string;
  surplus_kg: number | string;
  shortage_cost: number | string;
  surplus_credit: number | string;
  finalized: boolean;
}

const n = (v: unknown) => { const x = Number(v ?? 0); return Number.isFinite(x) ? x : 0; };
const round3 = (v: number) => Math.round(v * 1000) / 1000;

export function sumWeightLoss(rows: WeightLossRow[] | null | undefined) {
  const t = { shortageKg: 0, surplusKg: 0, shortageCost: 0, surplusCredit: 0 };
  for (const r of rows ?? []) {
    t.shortageKg += n(r.shortage_kg); t.surplusKg += n(r.surplus_kg);
    t.shortageCost += n(r.shortage_cost); t.surplusCredit += n(r.surplus_credit);
  }
  return { shortageKg: round3(t.shortageKg), surplusKg: round3(t.surplusKg),
    shortageCost: Math.round(t.shortageCost * 100) / 100, surplusCredit: Math.round(t.surplusCredit * 100) / 100 };
}

/** One day + meat type: remaining weight (purchased − sold) valued at the cost rate. */
export function valueDayWeightLoss(purchasedKg: number | string, soldKg: number | string, rate: number | string) {
  const remainingKg = round3(n(purchasedKg) - n(soldKg));
  const v = valueClosingVariance(-remainingKg, rate);
  return { remainingKg, shortageKg: Math.max(remainingKg, 0), surplusKg: Math.max(-remainingKg, 0), ...v };
}
