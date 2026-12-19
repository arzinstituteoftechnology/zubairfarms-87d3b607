import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { z } from 'npm:zod@3';
import { sendTemplateEmail } from '../_shared/transactional-email-templates/send-email.ts';
import { buildBusinessReport, canSendBusinessReport } from './report.ts';
import { createBusinessReportPdf } from './pdf.ts';

const schema = z.object({
  tenant_id: z.string().uuid(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s => { const d = new Date(s); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; }, 'Invalid date'),
  event_id: z.string().uuid(), send: z.boolean().default(false),
}).strict();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

async function allRows(makeQuery: () => any): Promise<any[]> {
  const rows: any[] = [];
  for (let offset = 0; ; ) {
    const { data, error } = await makeQuery().order('id').range(offset, offset + 199);
    if (error) throw new Error(error.message);
    if (!data?.length) return rows;
    rows.push(...data); offset += data.length;
  }
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  try {
    const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '');
    if (!token) return json({ error: 'Sign in required' }, 401);
    const url = Deno.env.get('SUPABASE_URL')!;
    const auth = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: `Bearer ${token}` } } });
    const { data: { user }, error: authError } = await auth.auth.getUser(token);
    if (authError || !user?.email || !user.email_confirmed_at) return json({ error: 'Verified sign in required' }, 401);
    let raw: unknown;
    try { raw = await req.json(); } catch { return json({ error: 'Invalid JSON' }, 400); }
    const parsed = schema.safeParse(raw);
    if (!parsed.success) return json({ error: 'Invalid request', details: parsed.error.flatten() }, 400);
    const body = parsed.data;
    const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const [{ data: role, error: roleError }, { data: membership, error: memberError }] = await Promise.all([
      db.from('user_roles').select('role').eq('user_id', user.id).eq('role', 'super_admin').maybeSingle(),
      db.from('tenant_users').select('tenant_role,status').eq('user_id', user.id).eq('tenant_id', body.tenant_id).maybeSingle(),
    ]);
    if (roleError || memberError) throw new Error('Cannot verify report access');
    if (!canSendBusinessReport(!!role, membership)) return json({ error: 'Only the business owner or Super Admin can send this report' }, 403);
    const { data: tenant, error: tenantError } = await db.from('tenants').select('id,company_name').eq('id', body.tenant_id).is('deleted_at', null).single();
    if (tenantError || !tenant) return json({ error: 'Business not found' }, 404);
    const [supplies, posSales, expenses, deliveries, closings] = await Promise.all([
      allRows(() => db.from('supplies').select('id,shop_id,meat_type,weight_kg,rate_per_kg,cost_per_kg,total_amount,reversed_at,shops(name)').eq('tenant_id', tenant.id).eq('supply_date', body.date).is('reversed_at', null)),
      allRows(() => db.from('pos_sales').select('id,invoice_no,sale_date,total,paid,due,discount,subtotal,payment_method,voided_at,pos_sale_items(meat_type,weight_kg,final_rate,line_total,cost_per_kg)').eq('tenant_id', tenant.id).eq('sale_date', body.date).is('voided_at', null)),
      allRows(() => db.from('expenses').select('id,amount').eq('tenant_id', tenant.id).eq('expense_date', body.date)),
      allRows(() => db.from('deliveries').select('id,fuel_expense,labour_expense,other_expense').eq('tenant_id', tenant.id).eq('loading_date', body.date)),
      allRows(() => db.from('stock_closings').select('id,meat_type,variance_weight,physical_stock,status,reversed_at').eq('tenant_id', tenant.id).eq('closing_date', body.date)),
    ]);
    const rates: Record<string, number> = {};
    for (const meat of new Set(closings.filter(r => r.status === 'finalized' && !r.reversed_at).map(r => r.meat_type))) {
      const { data, error } = await db.rpc('compute_closing_cost_rate', { p_tenant: tenant.id, p_meat: meat, p_date: body.date });
      if (error) throw new Error(error.message);
      rates[meat] = Number(data ?? 0);
    }
    const report = buildBusinessReport({ companyName: tenant.company_name, date: body.date, supplies, posSales, expenses, deliveries, closings, rates });
    if (!body.send) return json({ sent: false, preview: true, recipient: user.email, report });
    // Recipient is always the verified caller, never a browser-supplied address.
    const result = await sendTemplateEmail('daily-business-report', user.email, {
      templateData: report, idempotencyKey: `daily-business-report-${tenant.id}-${body.date}-${user.id}-${body.event_id}`,
      attachments: [{ filename: `daily-business-report-${body.date}.pdf`, content: createBusinessReportPdf(report), content_type: 'application/pdf' }],
    });
    return json({ ...result, date: body.date, companyName: tenant.company_name, saleRows: report.sales.length });
  } catch (error) {
    const e = error as { message?: string; code?: string; status?: number };
    console.error('Business report failed', { code: e.code ?? 'report_failed', message: e.message });
    return json({ error: e.message ?? 'Report failed', code: e.code ?? 'report_failed' }, e.status && e.status >= 400 && e.status <= 599 ? e.status : 500);
  }
});
