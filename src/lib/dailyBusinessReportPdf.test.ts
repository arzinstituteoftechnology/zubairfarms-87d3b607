import { describe, expect, it } from 'vitest';
import { createBusinessReportPdf } from '../../supabase/functions/send-business-report/pdf';
import { buildBusinessReport } from '../../supabase/functions/send-business-report/report';

describe('daily report PDF', () => {
  it('creates an attachment without changing the calculated figures', () => {
    const report = buildBusinessReport({ companyName: 'Zubair', date: '2026-12-19', supplies: [], posSales: [], expenses: [], deliveries: [], weightLoss: [{ day: '2026-12-19', meat_type: 'Chicken', purchased_kg: 0, sold_kg: 0, cost_rate: 335, shortage_kg: 0, shortage_cost: 0, surplus_kg: 4.1, surplus_credit: 1373.5, finalized: true }] });
    const before = JSON.stringify(report);
    const bytes = createBusinessReportPdf(report);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    expect(bytes.length).toBeGreaterThan(1000);
    expect(JSON.stringify(report)).toBe(before);
    expect(report.summary.at(-1)?.amount).toBe(1373.5);
  });
});