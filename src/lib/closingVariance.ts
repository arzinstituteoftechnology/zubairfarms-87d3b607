/**
 * Shared Daily Closing Variance calculation. Single source of truth used by:
 *  - StockClosing form live preview
 *  - Dashboard KPI cards
 *  - Reports Center variance report
 *  - Net Profit (finalized shortage cost)
 *
 * Formulas:
 *   expectedClosingStock = opening + purchases − supplies
 *                          + positiveAdjustments − negativeAdjustments − mortality
 *   varianceWeight       = physical − expected
 *   shortageWeight       = |min(variance, 0)|
 *   surplusWeight        = max(variance, 0)
 *   shortageCost         = shortageWeight × actualCostRate
 *   surplusCredit        = surplusWeight  × actualCostRate
 *
 * actualCostRate is the day's actual cost per kg (see src/lib/closingCostRate.ts),
 * not the 30-day average. Only finalized (non-reversed) closings feed Net Profit:
 * shortageCost is deducted and surplusCredit is added (see src/lib/netProfit.ts).
 */

export type VarianceType = "balanced" | "shortage" | "surplus";

export interface ExpectedInput {
  opening: number | string | null | undefined;
  purchases: number | string | null | undefined;
  supplies: number | string | null | undefined;
  positiveAdjustments?: number | string | null | undefined;
  negativeAdjustments?: number | string | null | undefined;
  mortality?: number | string | null | undefined;
}

export interface VarianceBreakdown {
  expected: number;
  physical: number;
  varianceWeight: number;
  varianceType: VarianceType;
  shortageWeight: number;
  surplusWeight: number;
}

const n = (v: unknown) => {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
};
export const round2 = (v: number) => Math.round(v * 100) / 100;

export function computeExpectedClosing(i: ExpectedInput): number {
  return round2(
    n(i.opening) + n(i.purchases) - n(i.supplies)
    + n(i.positiveAdjustments) - n(i.negativeAdjustments) - n(i.mortality),
  );
}

export function classifyVariance(physical: number | string | null | undefined, expected: number): VarianceBreakdown {
  const p = round2(n(physical));
  const e = round2(expected);
  const v = round2(p - e);
  const type: VarianceType = Math.abs(v) < 0.001 ? "balanced" : v < 0 ? "shortage" : "surplus";
  return {
    expected: e,
    physical: p,
    varianceWeight: v,
    varianceType: type,
    shortageWeight: v < 0 ? round2(Math.abs(v)) : 0,
    surplusWeight: v > 0 ? round2(v) : 0,
  };
}

export function valuedVariance(shortageKg: number, surplusKg: number, war: number | string | null | undefined) {
  const rate = n(war);
  const surplusCredit = round2(surplusKg * rate);
  return {
    shortageCost: round2(shortageKg * rate),
    surplusCredit,
    surplusEstimatedValue: surplusCredit,
    weightedAvgPurchaseRate: round2(rate),
  };
}

/** Value a closing's signed variance (kg) at the day's actual cost rate. */
export function valueClosingVariance(varianceKg: number | string | null | undefined, rate: number | string | null | undefined) {
  const v = n(varianceKg);
  const r = n(rate);
  return {
    shortageCost: v < 0 ? round2(Math.abs(v) * r) : 0,
    surplusCredit: v > 0 ? round2(v * r) : 0,
  };
}

/** One-shot: expected + variance + valuation. Pass war=0 to skip valuation. */
export function reconcileClosing(input: ExpectedInput & { physical: number | string | null | undefined; war?: number | string | null }) {
  const expected = computeExpectedClosing(input);
  const variance = classifyVariance(input.physical, expected);
  const valued = valuedVariance(variance.shortageWeight, variance.surplusWeight, input.war ?? 0);
  return { ...variance, ...valued };
}