import { computeNetProfit } from '../_shared/report-calculations/netProfit.ts';
import { calcSupplyLineProfit } from '../_shared/report-calculations/profit.ts';
import { activeSales, posProfitLines, type PosSaleRow } from '../_shared/report-calculations/posProfit.ts';
import { sumWeightLoss, type WeightLossRow } from '../_shared/report-calculations/weightLoss.ts';

export function canSendBusinessReport(superAdmin: boolean, membership: { tenant_role: string; status: string } | null) {
  return superAdmin || (membership?.tenant_role === 'owner' && membership.status === 'active');
}

export function buildBusinessReport(input: {
  companyName: string; date: string; supplies: any[]; posSales: PosSaleRow[];
  expenses: any[]; deliveries: any[]; weightLoss: WeightLossRow[];
}) {
  // Remaining weight is weight loss at actual cost, deducted with or without a finalized closing.
  const wl = sumWeightLoss(input.weightLoss);
  const supplies = input.supplies.filter(r => !r.reversed_at);
  const pos = activeSales(input.posSales);
  const breakdown = computeNetProfit({
    supplies: [...supplies, ...posProfitLines(pos)], expenses: input.expenses,
    deliveries: input.deliveries, finalizedShortageCost: wl.shortageCost, finalizedSurplusCredit: wl.surplusCredit,
  });
  const sales = supplies.map(s => ({
    party: s.shops?.name ?? '—', source: 'Supply', meat: s.meat_type,
    weight: Number(s.weight_kg), rate: Number(s.rate_per_kg), cost: Number(s.cost_per_kg ?? 0),
    total: Number(s.total_amount), profit: calcSupplyLineProfit(s),
  }));
  for (const sale of pos) {
    for (const item of sale.pos_sale_items ?? []) sales.push({
      party: `POS #${sale.invoice_no}`, source: 'POS', meat: item.meat_type,
      weight: Number(item.weight_kg), rate: Number(item.final_rate), cost: Number(item.cost_per_kg ?? 0),
      total: Number(item.line_total), profit: calcSupplyLineProfit({ weight_kg: item.weight_kg, rate_per_kg: item.final_rate, cost_per_kg: item.cost_per_kg }),
    });
    if (Number(sale.discount)) sales.push({ party: `POS #${sale.invoice_no}`, source: 'POS Discount', meat: '—', weight: 0, rate: 0, cost: 0, total: -Number(sale.discount), profit: -Number(sale.discount) });
  }
  return {
    companyName: input.companyName, date: input.date, generatedAt: new Date().toISOString(),
    sales, summary: [
      { label: 'Gross Profit', amount: breakdown.grossProfit },
      { label: '− General Expenses', amount: -breakdown.generalExpense },
      { label: '− Delivery Expenses', amount: -breakdown.deliveryExpense },
      { label: '− Weight Loss / Shortage Cost', amount: -breakdown.finalizedShortageCost },
      { label: '+ Surplus Credit', amount: breakdown.finalizedSurplusCredit },
      { label: 'Net Profit', amount: breakdown.netProfit },
    ],
    weightLoss: input.weightLoss.map(r => ({
      meat: r.meat_type, purchased: Number(r.purchased_kg), sold: Number(r.sold_kg),
      lossKg: Number(r.shortage_kg) - Number(r.surplus_kg), rate: Number(r.cost_rate),
      amount: Number(r.shortage_cost) - Number(r.surplus_credit),
    })),
  };
}
