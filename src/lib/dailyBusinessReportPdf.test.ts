import { describe, expect, it } from 'vitest';
import { createBusinessReportPdf } from '../../supabase/functions/send-business-report/pdf';
import { buildBusinessReport } from '../../supabase/functions/send-business-report/report';

describe('daily report PDF', () => {
  it('creates an attachment without changing the calculated figures', () => {
    const report = buildBusinessReport({ companyName: 'Zubair', date: '2026-12-19', supplies: [], posSales: [], expenses: [], deliveries: [], closings: [{ meat_type: 'Chicken', physical_stock: 0, variance_weight: 4.1, status: 'finalized' }], rates: { Chicken: 335 } });
    const before = JSON.stringify(report);
    const bytes = createBusinessReportPdf(report);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    expect(bytes.length).toBeGreaterThan(1000);
    expect(JSON.stringify(report)).toBe(before);
    expect(report.summary.at(-1)?.amount).toBe(1373.5);
  });
});