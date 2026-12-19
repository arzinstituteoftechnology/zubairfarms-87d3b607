import type { SupplyProfitLine } from "./profit.ts";
export type PosItemRow = { meat_type: string; weight_kg: number | string; final_rate: number | string; line_total: number | string; cost_per_kg: number | string | null };
export type PosSaleRow = {
  id: string; invoice_no: number; sale_date: string; total: number | string; paid: number | string; due: number | string;
  discount: number | string; subtotal: number | string; payment_method: string | null; voided_at: string | null;
  void_reason?: string | null; customer_id?: string | null; created_by?: string | null;
  pos_sale_items?: PosItemRow[];
};

/** Active (not voided) sales only. */
export const activeSales = (rows: PosSaleRow[] | null | undefined) => (rows ?? []).filter((s) => !s.voided_at);

/**
 * POS sales as profit lines in the same shape as supply lines, so the shared
 * net-profit formula treats them identically: weight × (final_rate − cost).
 * An invoice discount is a negative revenue line with no cost.
 */
export const posProfitLines = (rows: PosSaleRow[] | null | undefined): SupplyProfitLine[] => {
  const out: SupplyProfitLine[] = [];
  for (const s of activeSales(rows)) {
    for (const it of s.pos_sale_items ?? []) {
      out.push({ weight_kg: Number(it.weight_kg), rate_per_kg: Number(it.final_rate), cost_per_kg: Number(it.cost_per_kg ?? 0) });
    }
    const d = Number(s.discount) || 0;
    if (d) out.push({ weight_kg: 1, rate_per_kg: -d, cost_per_kg: 0 });
  }
  return out;
};

