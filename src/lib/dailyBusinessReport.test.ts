import { describe, expect, it } from 'vitest';
import { buildBusinessReport, canSendBusinessReport } from '../../supabase/functions/send-business-report/report.ts';

const base = { companyName: 'Zubair', date: '2026-12-19', supplies: [], posSales: [], expenses: [], deliveries: [], closings: [], rates: {} };

describe('on-demand daily business report', () => {
  it('only lets the Super Admin or active business owner request reports', () => {
    expect(canSendBusinessReport(true, null)).toBe(true);
    expect(canSendBusinessReport(false, { tenant_role: 'owner', status: 'active' })).toBe(true);
    expect(canSendBusinessReport(false, { tenant_role: 'staff', status: 'active' })).toBe(false);
    expect(canSendBusinessReport(false, { tenant_role: 'owner', status: 'disabled' })).toBe(false);
    expect(canSendBusinessReport(false, null)).toBe(false);
  });
  it('credits 4.10 kg surplus at 335 and excludes reversed and draft closings', () => {
    const report = buildBusinessReport({ ...base, rates: { Chicken: 335 }, closings: [
      { meat_type: 'Chicken', variance_weight: 4.1, status: 'finalized', reversed_at: null, physical_stock: 0 },
      { meat_type: 'Chicken', variance_weight: -10, status: 'finalized', reversed_at: '2026-12-19', physical_stock: 0 },
      { meat_type: 'Chicken', variance_weight: -10, status: 'draft', reversed_at: null, physical_stock: 0 },
    ] });
    expect(report.summary.find(s => s.label === '+ Finalized Surplus Credit')?.amount).toBe(1373.5);
    expect(report.summary.find(s => s.label === '− Finalized Shortage Cost')?.amount).toBe(-0);
    expect(report.summary.at(-1)?.amount).toBe(1373.5);
    expect(report.closings).toHaveLength(1);
  });
  it('includes active supplies and POS discount without including voided or reversed sales', () => {
    const report = buildBusinessReport({ ...base, supplies: [
      { meat_type: 'Chicken', weight_kg: 10, rate_per_kg: 355, cost_per_kg: 335, total_amount: 3550, reversed_at: null },
      { meat_type: 'Chicken', weight_kg: 100, rate_per_kg: 355, cost_per_kg: 335, total_amount: 35500, reversed_at: '2026-12-19' },
    ], posSales: [
      { id: '1', invoice_no: 1, sale_date: base.date, total: 695, paid: 695, due: 0, discount: 5, subtotal: 700, payment_method: 'cash', voided_at: null, pos_sale_items: [{ meat_type: 'Chicken', weight_kg: 2, final_rate: 350, cost_per_kg: 335, line_total: 700 }] },
      { id: '2', invoice_no: 2, sale_date: base.date, total: 1000, paid: 1000, due: 0, discount: 0, subtotal: 1000, payment_method: 'cash', voided_at: '2026-12-19', pos_sale_items: [{ meat_type: 'Chicken', weight_kg: 10, final_rate: 400, cost_per_kg: 335, line_total: 4000 }] },
    ], expenses: [{ amount: 10 }], deliveries: [{ fuel_expense: 5, labour_expense: 2, other_expense: 3 }] });
    expect(report.summary[0].amount).toBe(225);
    expect(report.summary.at(-1)?.amount).toBe(205);
    expect(report.provisional).toBe(true);
    expect(report.sales).toHaveLength(3);
  });
});