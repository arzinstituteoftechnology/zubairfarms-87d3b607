import { computeNetProfit } from '../_shared/report-calculations/netProfit.ts';
import { calcSupplyLineProfit } from '../_shared/report-calculations/profit.ts';
import { activeSales, posProfitLines, type PosSaleRow } from '../_shared/report-calculations/posProfit.ts';
import { valueClosingVariance } from '../_shared/report-calculations/closingVariance.ts';

export function canSendBusinessReport(superAdmin: boolean, membership: { tenant_role: string; status: string } | null) {
  return superAdmin || (membership?.tenant_role === 'owner' && membership.status === 'active');
}

export function buildBusinessReport(input: {
  companyName: string; date: string; supplies: any[]; posSales: PosSaleRow[];
  expenses: any[]; deliveries: any[]; closings: any[]; rates: Record<string, number>;
}) {
  let shortage = 0, surplus = 0;
  const finalized = input.closings.filter(r => r.status === 'finalized' && !r.reversed_at);
  for (const r of finalized) {
    const value = valueClosingVariance(r.variance_weight, input.rates[r.meat_type] ?? 0);
    shortage += value.shortageCost; surplus += value.surplusCredit;
  }
  const supplies = input.supplies.filter(r => !r.reversed_at);
  const pos = activeSales(input.posSales);
  const breakdown = computeNetProfit({
    supplies: [...supplies, ...posProfitLines(pos)], expenses: input.expenses,
    deliveries: input.deliveries, finalizedShortageCost: shortage, finalizedSurplusCredit: surplus,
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
  const meatTypes = new Set(sales.filter(s => s.meat !== '—').map(s => s.meat));
  const provisional = [...meatTypes].some(meat => !finalized.some(r => r.meat_type === meat));
  return {
    companyName: input.companyName, date: input.date, generatedAt: new Date().toISOString(),
    sales, summary: [
      { label: 'Gross Profit', amount: breakdown.grossProfit },
      { label: '− General Expenses', amount: -breakdown.generalExpense },
      { label: '− Delivery Expenses', amount: -breakdown.deliveryExpense },
      { label: '− Finalized Shortage Cost', amount: -breakdown.finalizedShortageCost },
      { label: '+ Finalized Surplus Credit', amount: breakdown.finalizedSurplusCredit },
      { label: provisional ? 'Net Profit (Provisional)' : 'Net Profit', amount: breakdown.netProfit },
    ],
    closings: finalized.map(r => ({ meat: r.meat_type, physical: Number(r.physical_stock), variance: Number(r.variance_weight) })),
    provisional,
  };
}
