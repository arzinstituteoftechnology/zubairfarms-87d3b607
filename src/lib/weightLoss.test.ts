import { describe, expect, it } from "vitest";
import { sumWeightLoss, valueDayWeightLoss } from "./weightLoss";
import { computeNetProfit } from "./netProfit";

describe("weight loss rule (no stock remains at day end)", () => {
  it("values 1,737 kg purchased − 1,735.60 kg supplied at 318 as Rs 445.20 weight loss", () => {
    const d = valueDayWeightLoss(1737, 1735.6, 552366 / 1737);
    expect(d.remainingKg).toBe(1.4);
    expect(d.shortageCost).toBe(445.2);
    expect(d.surplusCredit).toBe(0);
  });
  it("deducts weight loss from net profit: 25,758.50 − 445.20 = 25,313.30", () => {
    const d = valueDayWeightLoss(1737, 1735.6, 318);
    const np = computeNetProfit({
      supplies: [{ weight_kg: 1, rate_per_kg: 25758.5, cost_per_kg: 0 }], expenses: [], deliveries: [],
      finalizedShortageCost: d.shortageCost, finalizedSurplusCredit: d.surplusCredit,
    });
    expect(np.netProfit).toBeCloseTo(25313.3, 2);
  });
  it("credits a surplus when more was supplied than purchased", () => {
    const d = valueDayWeightLoss(1225, 1229.1, 335);
    expect(d.surplusKg).toBe(4.1);
    expect(d.surplusCredit).toBe(1373.5);
    expect(d.shortageCost).toBe(0);
  });
  it("sums rows across days and meat types", () => {
    const row = (shortage_cost: number, surplus_credit: number) => ({ day: "2026-12-19", meat_type: "Chicken",
      purchased_kg: 0, sold_kg: 0, cost_rate: 0, shortage_kg: 1, surplus_kg: 0, shortage_cost, surplus_credit, finalized: false });
    expect(sumWeightLoss([row(445.2, 0), row(100, 50)])).toMatchObject({ shortageCost: 545.2, surplusCredit: 50, shortageKg: 2 });
  });
});
