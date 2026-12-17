import { fetchCollections } from "@/lib/recoveries";
import { useCallback, useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { EMPTY_LIST } from "@/lib/queryClient";
import { useNavigate } from "react-router-dom";
import { format, subDays, startOfWeek, startOfMonth } from "date-fns";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { fmtMoney } from "@/lib/constants";
import { computeShopBalances, totalReceivableFromShops } from "@/lib/shopReceivable";
import { computeFarmBalances, totalPayableToFarms } from "@/lib/farmPayable";
import { allocateAging } from "@/lib/shopAging";
import { printReport } from "@/lib/printReport";
import * as XLSX from "xlsx";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Legend } from "recharts";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Wallet, Store, Scale, Percent, TrendingUp, TrendingDown,
  FileText, FileSpreadsheet, Printer, Download, Activity, ArrowRight,
  Crown, AlertOctagon, Info, Image as ImageIcon, ChevronDown, Radio,
} from "lucide-react";

type Period = "today" | "week" | "month" | "custom";

interface HealthKpis {
  receivable: number;
  payable: number;
  nwc: number;
  totalRecovery: number;
  totalSupplyValue: number;
  collectionPct: number;
}

interface TopShop { id: string; name: string; balance: number; ageDays: number }
interface TopFarm { id: string; name: string; balance: number; lastPurchase: string | null }
interface ChartPoint { date: string; label: string; receivable: number; payable: number; nwc: number }
interface TrendPoint { date: string; label: string; receivable: number; recovery: number; outstanding: number }

type HealthTone = "excellent" | "healthy" | "monitor" | "warning" | "critical";
type HealthStatus = { label: string; tone: HealthTone; desc: string };

/** Threshold-based status from coverage ratio (%). */
function statusFromRatio(ratio: number): HealthStatus {
  if (ratio >= 120) return { label: "Excellent", tone: "excellent", desc: "Coverage ≥ 120% — strong liquidity." };
  if (ratio >= 100) return { label: "Healthy",   tone: "healthy",   desc: "Coverage 100–119% — receivables cover payables." };
  if (ratio >= 90)  return { label: "Monitor",   tone: "monitor",   desc: "Coverage 90–99% — watch closely." };
  if (ratio >= 75)  return { label: "Warning",   tone: "warning",   desc: "Coverage 75–89% — action needed." };
  return              { label: "Critical",  tone: "critical",  desc: "Coverage < 75% — urgent recovery required." };
}

const TONE_BADGE: Record<HealthTone, string> = {
  excellent: "bg-success/15 text-success border-success/30",
  healthy:   "bg-success/15 text-success border-success/30",
  monitor:   "bg-yellow-500/15 text-yellow-700 dark:text-yellow-400 border-yellow-500/30",
  warning:   "bg-orange-500/15 text-orange-600 border-orange-500/30",
  critical:  "bg-destructive/15 text-destructive border-destructive/30",
};

/** Health score 0–150 = receivable ÷ payable × 100 (200 max when payable is 0). */
function healthScore(receivable: number, payable: number): number {
  if (payable <= 0) return receivable > 0 ? 150 : 100;
  return Math.max(0, Math.min(150, (receivable / payable) * 100));
}

/** Semicircle gauge with 4 colored zones and a needle. Pure SVG — no lib. */
function HealthGauge({ score, status }: { score: number; status: HealthStatus }) {
  // Map 0..150 → angle 180°..0° (left → right).
  const angle = 180 - (Math.min(150, Math.max(0, score)) / 150) * 180;
  const rad = (angle * Math.PI) / 180;
  const cx = 110, cy = 100, r = 82;
  const nx = cx + Math.cos(rad) * (r - 8);
  const ny = cy - Math.sin(rad) * (r - 8);
  // Zones aligned to enterprise thresholds (0–150% coverage arc).
  const zones = [
    { from: 0,   to: 75,  color: "hsl(var(--destructive))" },      // Critical
    { from: 75,  to: 90,  color: "hsl(24 95% 53%)" },              // Warning (orange)
    { from: 90,  to: 100, color: "hsl(48 96% 53%)" },              // Monitor (yellow)
    { from: 100, to: 120, color: "hsl(var(--success))" },          // Healthy
    { from: 120, to: 150, color: "hsl(var(--success))" },          // Excellent
  ];
  const arc = (from: number, to: number) => {
    const a1 = ((150 - from) / 150) * 180;
    const a2 = ((150 - to) / 150) * 180;
    const p1 = { x: cx + Math.cos((a1 * Math.PI) / 180) * r, y: cy - Math.sin((a1 * Math.PI) / 180) * r };
    const p2 = { x: cx + Math.cos((a2 * Math.PI) / 180) * r, y: cy - Math.sin((a2 * Math.PI) / 180) * r };
    return `M ${p1.x} ${p1.y} A ${r} ${r} 0 0 1 ${p2.x} ${p2.y}`;
  };
  return (
    <div className="flex flex-col items-center gap-2">
      <svg viewBox="0 0 220 130" className="w-full max-w-[240px]">
        {zones.map((z, i) => (
          <path key={i} d={arc(z.from, z.to)} stroke={z.color} strokeWidth={16} fill="none" strokeLinecap="butt" />
        ))}
        {/* Tick labels */}
        <text x="14"  y="118" fontSize="9" fill="hsl(var(--muted-foreground))">Critical</text>
        <text x="62"  y="24"  fontSize="9" fill="hsl(var(--muted-foreground))">Warning</text>
        <text x="102" y="18"  fontSize="9" fill="hsl(var(--muted-foreground))">Monitor</text>
        <text x="140" y="24"  fontSize="9" fill="hsl(var(--muted-foreground))">Healthy</text>
        <text x="170" y="118" fontSize="9" fill="hsl(var(--muted-foreground))">Excellent</text>
        {/* Needle */}
        <line x1={cx} y1={cy} x2={nx} y2={ny} stroke="hsl(var(--foreground))" strokeWidth={3} strokeLinecap="round" />
        <circle cx={cx} cy={cy} r={6} fill="hsl(var(--foreground))" />
        <circle cx={cx} cy={cy} r={3} fill="hsl(var(--background))" />
      </svg>
      <div className="text-center">
        <Badge className={`text-xs px-2.5 py-0.5 ${TONE_BADGE[status.tone]}`} variant="outline">{status.label}</Badge>
        <div className="text-[11px] text-muted-foreground mt-1">Coverage Ratio {score.toFixed(1)}%</div>
      </div>
    </div>
  );
}

const daysBetween = (a: string, b: string) =>
  Math.max(0, Math.round((new Date(b + "T00:00:00Z").getTime() - new Date(a + "T00:00:00Z").getTime()) / 86_400_000));

const ageColor = (age: number) =>
  age <= 30 ? "text-success" : age <= 60 ? "text-yellow-600" : age <= 90 ? "text-orange-600" : "text-destructive";

function Kpi({ icon: Icon, label, value, tone = "default", sub }: any) {
  const toneCls =
    tone === "success" ? "text-success" :
    tone === "danger" ? "text-destructive" :
    tone === "info" ? "text-primary" : "";
  const bg =
    tone === "success" ? "bg-success/10 text-success" :
    tone === "danger" ? "bg-destructive/10 text-destructive" :
    tone === "info" ? "bg-primary/10 text-primary" : "bg-primary/10 text-primary";
  return (
    <div className="rounded-lg border p-4">
      <div className="flex items-start justify-between">
        <div>
          <div className="text-xs uppercase tracking-wider text-muted-foreground">{label}</div>
          <div className={`mt-1 text-xl font-bold ${toneCls}`}>{value}</div>
          {sub && <div className="text-xs text-muted-foreground mt-1">{sub}</div>}
        </div>
        <div className={`h-9 w-9 rounded-lg flex items-center justify-center ${bg}`}><Icon className="h-4 w-4" /></div>
      </div>
    </div>
  );
}

const EMPTY_KPIS: HealthKpis = { receivable: 0, payable: 0, nwc: 0, totalRecovery: 0, totalSupplyValue: 0, collectionPct: 0 };

export function FinancialHealthSection({ asOf }: { asOf: string }) {
  const navigate = useNavigate();
  const [period, setPeriod] = useState<Period>("month");
  const [customFrom, setCustomFrom] = useState(format(subDays(new Date(asOf), 29), "yyyy-MM-dd"));
  const [customTo, setCustomTo] = useState(asOf);
  const queryClient = useQueryClient();
  const [expanded, setExpanded] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    const saved = window.localStorage.getItem("fin-health-expanded");
    if (saved === "1") return true;
    if (saved === "0") return false;
    // First visit: expanded on desktop/tablet, collapsed on mobile.
    return window.matchMedia("(min-width: 768px)").matches;
  });
  useEffect(() => {
    try { window.localStorage.setItem("fin-health-expanded", expanded ? "1" : "0"); } catch {}
  }, [expanded]);
  const [seriesVisible, setSeriesVisible] = useState<Record<string, boolean>>({ receivable: true, recovery: true, outstanding: true });
  const [trendZoom, setTrendZoom] = useState<{ from: number; to: number } | null>(null);

  const range = useMemo(() => {
    const end = asOf;
    let start = asOf;
    if (period === "today") start = asOf;
    else if (period === "week") start = format(startOfWeek(new Date(asOf), { weekStartsOn: 1 }), "yyyy-MM-dd");
    else if (period === "month") start = format(startOfMonth(new Date(asOf)), "yyyy-MM-dd");
    else if (period === "custom") return { start: customFrom <= customTo ? customFrom : customTo, end: customFrom <= customTo ? customTo : customFrom };
    return { start, end };
  }, [period, asOf, customFrom, customTo]);

  // Cached per period: a revisit shows the last figures at once and refreshes in the background.
  const healthQuery = useQuery({
    queryKey: ["dashboard", "financial-health", range.start, range.end],
    placeholderData: keepPreviousData,
    queryFn: async () => {
    const out = { kpis: EMPTY_KPIS, topShops: [] as TopShop[], topFarms: [] as TopFarm[], chart: [] as ChartPoint[], trend30: [] as TrendPoint[] };
    const setKpis = (v: HealthKpis) => { out.kpis = v; };
    const setTopShops = (v: TopShop[]) => { out.topShops = v; };
    const setTopFarms = (v: TopFarm[]) => { out.topFarms = v; };
    const setChart = (v: ChartPoint[]) => { out.chart = v; };
    const setTrend30 = (v: TrendPoint[]) => { out.trend30 = v; };
    const end = range.end;
    const start = range.start;

    const [
      { data: shops }, { data: farms },
      { data: supAll }, { data: shopLe }, { data: revRecov },
      { data: purAll }, { data: fpAll }, { data: supLe },
      { data: recPeriod }, { data: supPeriodVal },
      { data: rec30 }, { data: sup30 },
    ] = await Promise.all([
      supabase.from("shops").select("id, name, opening_balance").is("deleted_at", null),
      supabase.from("farms").select("id, name, opening_balance").is("deleted_at", null),
      supabase.from("supplies").select("shop_id, total_amount, reversed_at, supply_date").lte("supply_date", end),
      supabase.from("shop_ledger_entries").select("id, shop_id, entry_type, amount, entry_date, reversed_at, reversal_entry_id, original_entry_id").lte("entry_date", end),
      supabase.from("shop_recoveries").select("ledger_entry_id, reversed_at").not("reversed_at", "is", null),
      supabase.from("purchases").select("farm_id, total_amount, paid_amount, purchase_date, reversed_at").lte("purchase_date", end),
      supabase.from("farm_payments").select("farm_id, amount, payment_date, reversed_at").lte("payment_date", end),
      // supplier_ledger_entries has supplier_id, not farm_id — alias so
      // computeFarmBalances(SupplierLedger { farm_id }) receives the right key.
      supabase.from("supplier_ledger_entries").select("farm_id:supplier_id, entry_type, amount, entry_date, reversed_at, original_entry_id").lte("entry_date", end),
      fetchCollections({ from: start, to: end }).then((rows) => ({ data: rows.filter((r) => !r.reversed_at).map((r) => ({ amount: r.amount, recovery_date: r.date })) })),
      supabase.from("supplies").select("total_amount, supply_date").gte("supply_date", start).lte("supply_date", end).is("reversed_at", null),
      fetchCollections({ from: format(subDays(new Date(end), 29), "yyyy-MM-dd"), to: end }).then((rows) => ({ data: rows.filter((r) => !r.reversed_at).map((r) => ({ amount: r.amount, recovery_date: r.date })) })),
      supabase.from("supplies").select("total_amount, supply_date").gte("supply_date", format(subDays(new Date(end), 29), "yyyy-MM-dd")).lte("supply_date", end).is("reversed_at", null),
    ]);

    // Current position (as-of end)
    const shopBalances = computeShopBalances(shops as any, supAll as any, shopLe as any, revRecov as any, end);
    const farmBalances = computeFarmBalances(farms as any, purAll as any, fpAll as any, supLe as any, end);
    const receivable = totalReceivableFromShops(shopBalances);
    const payable = totalPayableToFarms(farmBalances);

    const totalRecovery = (recPeriod ?? []).reduce((a, x: any) => a + Number(x.amount ?? 0), 0);
    const totalSupplyValue = (supPeriodVal ?? []).reduce((a, x: any) => a + Number(x.total_amount ?? 0), 0);
    const collectionPct = totalSupplyValue > 0 ? Math.min(200, (totalRecovery / totalSupplyValue) * 100) : 0;

    setKpis({ receivable, payable, nwc: receivable - payable, totalRecovery, totalSupplyValue, collectionPct });

    // Top 5 shops: highest outstanding, with weighted-avg age from aging FIFO
    const revRecovIds = new Set((revRecov ?? []).map((x: any) => x.ledger_entry_id).filter(Boolean));
    const debitsByShop: Record<string, { date: string; amount: number }[]> = {};
    const creditsByShop: Record<string, { date: string; amount: number }[]> = {};
    (shops ?? []).forEach((s: any) => {
      debitsByShop[s.id] = [];
      creditsByShop[s.id] = [];
      const ob = Number(s.opening_balance ?? 0);
      if (ob > 0) debitsByShop[s.id].push({ date: "1970-01-01", amount: ob });
    });
    (supAll ?? []).forEach((x: any) => {
      if (x.reversed_at || (x.supply_date && x.supply_date > end)) return;
      (debitsByShop[x.shop_id] ??= []).push({ date: x.supply_date || "1970-01-01", amount: Number(x.total_amount ?? 0) });
    });
    (shopLe ?? []).forEach((x: any) => {
      if (x.reversed_at || x.reversal_entry_id || x.original_entry_id) return;
      if (String(x.entry_type).startsWith("reversed_")) return;
      if (x.entry_type === "recovery" && revRecovIds.has(x.id)) return;
      const d = x.entry_date || "1970-01-01";
      const amt = Number(x.amount ?? 0);
      const b = (debitsByShop[x.shop_id] ??= []);
      const c = (creditsByShop[x.shop_id] ??= []);
      if (x.entry_type === "opening_balance") {
        // Replace the auto opening slice with ledger value; simplest: append.
        if (amt !== 0) b.push({ date: d, amount: amt });
      } else if (x.entry_type === "manual_supply" || x.entry_type === "adjustment_increase") {
        b.push({ date: d, amount: amt });
      } else if (x.entry_type === "adjustment_decrease" || x.entry_type === "manual_payment" || x.entry_type === "recovery") {
        c.push({ date: d, amount: amt });
      }
    });
    const shopNameMap = new Map((shops ?? []).map((s: any) => [s.id, s.name]));
    const top5 = shopBalances
      .filter(b => b.balance > 0.009)
      .sort((a, b) => b.balance - a.balance)
      .slice(0, 5)
      .map<TopShop>((b) => {
        const aging = allocateAging(debitsByShop[b.id] ?? [], creditsByShop[b.id] ?? [], end);
        return { id: b.id, name: shopNameMap.get(b.id) ?? "—", balance: b.balance, ageDays: Math.round(aging.avgAgeDays) };
      });
    setTopShops(top5);

    // Top 5 farms to pay
    const farmNameMap = new Map((farms ?? []).map((f: any) => [f.id, f.name]));
    const top5Farms = farmBalances
      .filter(b => b.balance > 0.009)
      .sort((a, b) => b.balance - a.balance)
      .slice(0, 5)
      .map<TopFarm>((b) => ({ id: b.id, name: farmNameMap.get(b.id) ?? "—", balance: b.balance, lastPurchase: b.lastPurchaseDate }));
    setTopFarms(top5Farms);

    // Chart: daily receivable/payable/nwc across [start,end], capped to 60 points
    const dayCount = Math.min(60, daysBetween(start, end) + 1);
    const stepMs = 86_400_000;
    const dates: string[] = [];
    const anchor = new Date(end + "T00:00:00Z").getTime();
    for (let i = dayCount - 1; i >= 0; i--) {
      dates.push(new Date(anchor - i * stepMs).toISOString().slice(0, 10));
    }
    const points: ChartPoint[] = dates.map((d) => {
      const r = totalReceivableFromShops(computeShopBalances(shops as any, supAll as any, shopLe as any, revRecov as any, d));
      const p = totalPayableToFarms(computeFarmBalances(farms as any, purAll as any, fpAll as any, supLe as any, d));
      return { date: d, label: format(new Date(d + "T00:00:00Z"), dayCount > 14 ? "MMM d" : "EEE d"), receivable: Math.round(r), payable: Math.round(p), nwc: Math.round(r - p) };
    });
    setChart(points);

    // 30-day collection trend (independent of period selector)
    const trendPoints: TrendPoint[] = [];
    for (let i = 29; i >= 0; i--) {
      const d = format(subDays(new Date(end), i), "yyyy-MM-dd");
      const r = totalReceivableFromShops(computeShopBalances(shops as any, supAll as any, shopLe as any, revRecov as any, d));
      const recovery = (rec30 ?? []).filter((x: any) => x.recovery_date === d).reduce((a, x: any) => a + Number(x.amount ?? 0), 0);
      const supplied = (sup30 ?? []).filter((x: any) => x.supply_date === d).reduce((a, x: any) => a + Number(x.total_amount ?? 0), 0);
      trendPoints.push({ date: d, label: format(new Date(d + "T00:00:00Z"), "MMM d"), receivable: Math.round(supplied), recovery: Math.round(recovery), outstanding: Math.round(r) });
    }
    setTrend30(trendPoints);

    return out;
    },
  });
  const kpis: HealthKpis = healthQuery.data?.kpis ?? EMPTY_KPIS;
  const topShops: TopShop[] = healthQuery.data?.topShops ?? EMPTY_LIST;
  const topFarms: TopFarm[] = healthQuery.data?.topFarms ?? EMPTY_LIST;
  const chart: ChartPoint[] = healthQuery.data?.chart ?? EMPTY_LIST;
  const trend30: TrendPoint[] = healthQuery.data?.trend30 ?? EMPTY_LIST;
  const loading = healthQuery.isLoading;
  const lastUpdated = useMemo(() => new Date(healthQuery.dataUpdatedAt || Date.now()), [healthQuery.dataUpdatedAt]);
  const load = useCallback(() => { queryClient.invalidateQueries({ queryKey: ["dashboard", "financial-health"] }); }, [queryClient]);

  // Realtime — refresh on the affected KPIs only
  useEffect(() => {
    const ch = supabase.channel("fin-health-" + Math.random().toString(36).slice(2))
      .on("postgres_changes", { event: "*", schema: "public", table: "supplies" }, () => load())
      .on("postgres_changes", { event: "*", schema: "public", table: "purchases" }, () => load())
      .on("postgres_changes", { event: "*", schema: "public", table: "shop_recoveries" }, () => load())
      .on("postgres_changes", { event: "*", schema: "public", table: "farm_payments" }, () => load())
      .on("postgres_changes", { event: "*", schema: "public", table: "shop_ledger_entries" }, () => load())
      .on("postgres_changes", { event: "*", schema: "public", table: "supplier_ledger_entries" }, () => load())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [load]);

  const score = healthScore(kpis.receivable, kpis.payable);
  const health = statusFromRatio(score);
  const largestDebtor = topShops[0] ?? null;
  const largestCreditor = topFarms[0] ?? null;

  const exportRows = () => {
    const summary = [
      { Section: "Cash Flow", Metric: "Receivable from Shops", Value: kpis.receivable },
      { Section: "Cash Flow", Metric: "Payable to Farms", Value: kpis.payable },
      { Section: "Cash Flow", Metric: "Net Working Capital", Value: kpis.nwc },
      { Section: "Cash Flow", Metric: "Cash Collection %", Value: Number(kpis.collectionPct.toFixed(2)) },
      { Section: "Cash Flow", Metric: "Total Recovery (period)", Value: kpis.totalRecovery },
      { Section: "Cash Flow", Metric: "Total Supply Value (period)", Value: kpis.totalSupplyValue },
      { Section: "Health", Metric: "Status", Value: health.label },
      { Section: "Projection", Metric: "Expected Cash In", Value: kpis.receivable },
      { Section: "Projection", Metric: "Expected Cash Out", Value: kpis.payable },
      { Section: "Projection", Metric: "Net Expected Cash", Value: kpis.nwc },
    ];
    const shopsRows = topShops.map(s => ({ Shop: s.name, Outstanding: s.balance, "Days Outstanding": s.ageDays }));
    const farmsRows = topFarms.map(f => ({ Farm: f.name, "Outstanding Payable": f.balance, "Last Purchase": f.lastPurchase ?? "—" }));
    return { summary, shopsRows, farmsRows };
  };

  const doExcel = () => {
    const { summary, shopsRows, farmsRows } = exportRows();
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary), "Summary");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(shopsRows), "Top Shops");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(farmsRows), "Top Farms");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(chart), "Trend");
    XLSX.writeFile(wb, `financial-health-${range.start}_to_${range.end}.xlsx`);
  };

  const doCsv = () => {
    const { summary, shopsRows, farmsRows } = exportRows();
    const lines: string[] = [];
    lines.push("Section,Metric,Value");
    summary.forEach(r => lines.push(`${r.Section},${r.Metric},${r.Value}`));
    lines.push("");
    lines.push("Top Outstanding Shops");
    lines.push("Shop,Outstanding,Days Outstanding");
    shopsRows.forEach(r => lines.push(`${r.Shop},${r.Outstanding},${r["Days Outstanding"]}`));
    lines.push("");
    lines.push("Top Farms to Pay");
    lines.push("Farm,Outstanding Payable,Last Purchase");
    farmsRows.forEach(r => lines.push(`${r.Farm},${r["Outstanding Payable"]},${r["Last Purchase"]}`));
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `financial-health-${range.start}_to_${range.end}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  };

  const doTrendCsv = () => {
    const lines: string[] = ["Date,Daily Supply,Daily Recovery,Outstanding"];
    trend30.forEach(p => lines.push(`${p.date},${p.receivable},${p.recovery},${p.outstanding}`));
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `collection-trend-30d-${range.end}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  };

  const doTrendPng = async () => {
    const svg = document.querySelector<SVGSVGElement>("#collection-trend-chart svg");
    if (!svg) return;
    const xml = new XMLSerializer().serializeToString(svg);
    const svg64 = btoa(unescape(encodeURIComponent(xml)));
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      const rect = svg.getBoundingClientRect();
      canvas.width = rect.width * 2; canvas.height = rect.height * 2;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = getComputedStyle(document.body).backgroundColor || "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((b) => {
        if (!b) return;
        const url = URL.createObjectURL(b);
        const a = document.createElement("a");
        a.href = url; a.download = `collection-trend-30d-${range.end}.png`;
        document.body.appendChild(a); a.click(); a.remove();
        URL.revokeObjectURL(url);
      }, "image/png");
    };
    img.src = "data:image/svg+xml;base64," + svg64;
  };

  const trendData = useMemo(() => {
    if (!trendZoom) return trend30;
    const [a, b] = [Math.min(trendZoom.from, trendZoom.to), Math.max(trendZoom.from, trendZoom.to)];
    return trend30.slice(a, b + 1);
  }, [trend30, trendZoom]);

  /** Days with actual business activity (supply or recovery). */
  const activeDays = useMemo(
    () => trend30.filter(p => p.receivable > 0 || p.recovery > 0).length,
    [trend30],
  );
  const hasEnoughHistory = activeDays >= 7;

  const doPrint = () => {
    printReport({
      title: "Financial Health Summary",
      subtitle: `Health: ${health.label} — ${health.desc}`,
      dateLabel: `${range.start} → ${range.end}`,
      columns: [
        { label: "Metric", value: (r: any) => r.metric },
        { label: "Value", value: (r: any) => r.value, align: "right" },
      ],
      rows: [
        { metric: "Receivable from Shops", value: fmtMoney(kpis.receivable) },
        { metric: "Payable to Farms", value: fmtMoney(kpis.payable) },
        { metric: "Net Working Capital", value: fmtMoney(kpis.nwc) },
        { metric: "Cash Collection %", value: `${kpis.collectionPct.toFixed(1)}%` },
        { metric: "Total Recovery (period)", value: fmtMoney(kpis.totalRecovery) },
        { metric: "Total Supply Value (period)", value: fmtMoney(kpis.totalSupplyValue) },
        { metric: "Expected Cash In", value: fmtMoney(kpis.receivable) },
        { metric: "Expected Cash Out", value: fmtMoney(kpis.payable) },
        { metric: "Net Expected Cash", value: fmtMoney(kpis.nwc) },
      ],
      totals: [
        { label: "Top Outstanding Shops", value: topShops.map(s => `${s.name}: ${fmtMoney(s.balance)} (${s.ageDays}d)`).join("  •  ") || "—" },
        { label: "Top Farms to Pay", value: topFarms.map(f => `${f.name}: ${fmtMoney(f.balance)}`).join("  •  ") || "—" },
      ],
    });
  };

  return (
    <Card>
      <Collapsible open={expanded} onOpenChange={setExpanded}>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2">
          <CollapsibleTrigger asChild>
            <button
              type="button"
              aria-label={expanded ? "Collapse Financial Health Summary" : "Expand Financial Health Summary"}
              className="mt-0.5 h-6 w-6 rounded-md border flex items-center justify-center hover:bg-muted transition-colors"
            >
              <ChevronDown className={`h-3.5 w-3.5 transition-transform duration-200 ${expanded ? "" : "-rotate-90"}`} />
            </button>
          </CollapsibleTrigger>
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <Activity className="h-4 w-4 text-primary" /> Financial Health Summary
            </CardTitle>
            <p className="text-xs text-muted-foreground mt-1">
              Period: {range.start} → {range.end}{loading ? " • loading…" : ""}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="hidden md:flex items-center gap-2 rounded-md border bg-muted/30 px-2.5 py-1 mr-1">
            <div className="flex flex-col leading-tight">
              <span className="text-[9px] uppercase tracking-wider text-muted-foreground">Last Updated</span>
              <span className="text-[11px] font-medium">{format(lastUpdated, "dd MMM yyyy")}</span>
              <span className="text-[11px] font-mono tabular-nums">{format(lastUpdated, "hh:mm:ss a")}</span>
            </div>
            <div className="flex items-center gap-1 border-l pl-2">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-success opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-success"></span>
              </span>
              <span className="text-[10px] font-semibold text-success uppercase tracking-wide flex items-center gap-1">
                <Radio className="h-3 w-3" />Realtime
              </span>
            </div>
          </div>
          <div className="flex rounded-md border overflow-hidden">
            {(["today", "week", "month", "custom"] as Period[]).map((p) => (
              <button key={p}
                onClick={() => setPeriod(p)}
                className={`px-3 py-1.5 text-xs capitalize transition-colors ${period === p ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
              >{p}</button>
            ))}
          </div>
          {period === "custom" && (
            <div className="flex items-center gap-1">
              <Input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="force-ltr w-[150px] h-8" />
              <span className="text-xs text-muted-foreground">→</span>
              <Input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="force-ltr w-[150px] h-8" />
            </div>
          )}
          <div className="flex gap-1">
            <Button variant="outline" size="sm" onClick={doPrint} title="Print / PDF"><Printer className="h-3.5 w-3.5" /></Button>
            <Button variant="outline" size="sm" onClick={doExcel} title="Excel"><FileSpreadsheet className="h-3.5 w-3.5" /></Button>
            <Button variant="outline" size="sm" onClick={doCsv} title="CSV"><Download className="h-3.5 w-3.5" /></Button>
          </div>
        </div>
      </CardHeader>
      {/* Mobile status widget — visible under header when panel is expanded */}
      <div className="md:hidden px-6 -mt-2 mb-2 flex items-center gap-2 text-[11px] text-muted-foreground">
        <span className="relative flex h-2 w-2">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-success opacity-75"></span>
          <span className="relative inline-flex rounded-full h-2 w-2 bg-success"></span>
        </span>
        <span className="text-success font-semibold uppercase tracking-wide">Realtime</span>
        <span>•</span>
        <span className="font-mono tabular-nums">{format(lastUpdated, "dd MMM yyyy hh:mm:ss a")}</span>
      </div>
      <CollapsibleContent className="overflow-hidden data-[state=open]:animate-accordion-down data-[state=closed]:animate-accordion-up">
      <CardContent className="space-y-6">
        {/* Cash Flow Summary */}
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">Cash Flow Summary</div>
          <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
            <Kpi icon={Store} label="Receivable from Shops" value={fmtMoney(kpis.receivable)} tone="success" />
            <Kpi icon={Wallet} label="Payable to Farms" value={fmtMoney(kpis.payable)} tone="danger" />
            <Kpi icon={Scale} label="Net Working Capital" value={fmtMoney(kpis.nwc)} tone={(() => {
              const scale = Math.max(kpis.receivable, kpis.payable, 1);
              if (Math.abs(kpis.nwc) < scale * 0.05) return "warning";
              return kpis.nwc > 0 ? "success" : "danger";
            })()} />
            <Kpi icon={Percent} label="Cash Collection %" value={`${kpis.collectionPct.toFixed(1)}%`} tone={kpis.collectionPct >= 80 ? "success" : kpis.collectionPct >= 50 ? "info" : "danger"} sub={`Recovery ${fmtMoney(kpis.totalRecovery)} / Supply ${fmtMoney(kpis.totalSupplyValue)}`} />
          </div>
        </div>

        {/* Health gauge + Largest Debtor/Creditor + Projection */}
        <div className="grid gap-3 lg:grid-cols-3">
          <div className="rounded-lg border p-4">
            <div className="text-xs uppercase tracking-wider text-muted-foreground mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                Financial Health
                <TooltipProvider delayDuration={100}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button type="button" className="text-muted-foreground hover:text-foreground"><Info className="h-3.5 w-3.5" /></button>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-[280px] text-xs">
                      <div className="font-semibold mb-1">Coverage Ratio</div>
                      <div>= Receivable from Shops ÷ Payable to Farms × 100</div>
                      <div className="mt-1.5 text-[11px] opacity-80">
                        &lt; 60% Critical • 60–90% Warning • 90–100% Good • ≥ 100% Excellent.
                        If payable is zero, ratio caps at 150%.
                      </div>
                    </TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              </span>
            </div>
            <HealthGauge score={score} status={health} />
            <div className="text-[11px] text-muted-foreground mt-2 text-center">{health.desc}</div>
          </div>
          <div className="rounded-lg border p-4 space-y-3">
            <div>
              <div className="text-xs uppercase tracking-wider text-muted-foreground flex items-center gap-1.5"><Crown className="h-3.5 w-3.5 text-primary" />Largest Debtor</div>
              {largestDebtor ? (
                <button onClick={() => navigate(`/shop-ledger?shop=${largestDebtor.id}`)} className="mt-1 text-left w-full group">
                  <div className="font-semibold group-hover:text-primary transition-colors">{largestDebtor.name}</div>
                  <div className="text-lg font-bold text-primary">{fmtMoney(largestDebtor.balance)}</div>
                  <div className="text-[11px] text-muted-foreground">Avg age {largestDebtor.ageDays}d — click to open ledger</div>
                </button>
              ) : <div className="text-xs text-muted-foreground mt-1">No outstanding shops.</div>}
            </div>
            <div className="border-t pt-3">
              <div className="text-xs uppercase tracking-wider text-muted-foreground flex items-center gap-1.5"><AlertOctagon className="h-3.5 w-3.5 text-destructive" />Largest Creditor</div>
              {largestCreditor ? (
                <button onClick={() => navigate("/suppliers")} className="mt-1 text-left w-full group">
                  <div className="font-semibold group-hover:text-destructive transition-colors">{largestCreditor.name}</div>
                  <div className="text-lg font-bold text-destructive">{fmtMoney(largestCreditor.balance)}</div>
                  <div className="text-[11px] text-muted-foreground">Last purchase {largestCreditor.lastPurchase ?? "—"} — pay first</div>
                </button>
              ) : <div className="text-xs text-muted-foreground mt-1">No pending farm payables.</div>}
            </div>
          </div>
          <div className="rounded-lg border p-4">
            <div className="text-xs uppercase tracking-wider text-muted-foreground mb-3">Cash Projection</div>
            <div className="space-y-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs text-muted-foreground flex items-center gap-1"><TrendingUp className="h-3.5 w-3.5 text-success" />Expected In</span>
                <span className="font-semibold text-success">{fmtMoney(kpis.receivable)}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs text-muted-foreground flex items-center gap-1"><TrendingDown className="h-3.5 w-3.5 text-destructive" />Expected Out</span>
                <span className="font-semibold text-destructive">{fmtMoney(kpis.payable)}</span>
              </div>
              <div className="flex items-center justify-between border-t pt-3">
                <span className="text-xs font-medium">Net Expected</span>
                <span className={`font-bold text-base ${kpis.nwc > 0 ? "text-success" : kpis.nwc < 0 ? "text-destructive" : ""}`}>{fmtMoney(kpis.nwc)}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Top lists */}
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="rounded-lg border">
            <div className="px-4 py-2 border-b text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
              <span>Top 5 Outstanding Shops</span>
              <Button variant="ghost" size="sm" className="h-6 text-xs" onClick={() => navigate("/shop-ledger")}>Open <ArrowRight className="h-3 w-3 ml-1" /></Button>
            </div>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground border-b">
                  <th className="py-2 px-4 font-medium">Shop</th>
                  <th className="py-2 px-4 font-medium text-right">Outstanding</th>
                  <th className="py-2 px-4 font-medium text-right">Days</th>
                </tr>
              </thead>
              <tbody>
                {topShops.length === 0 ? (
                  <tr><td colSpan={3} className="py-4 px-4 text-center text-muted-foreground text-xs">No outstanding shops.</td></tr>
                ) : topShops.map((s) => (
                  <tr key={s.id} className="border-b last:border-b-0 hover:bg-muted/40 cursor-pointer" onClick={() => navigate(`/shop-ledger?shop=${s.id}`)}>
                    <td className="py-2 px-4 font-medium">{s.name}</td>
                    <td className="py-2 px-4 text-right">{fmtMoney(s.balance)}</td>
                    <td className={`py-2 px-4 text-right font-semibold ${ageColor(s.ageDays)}`}>{s.ageDays}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="rounded-lg border">
            <div className="px-4 py-2 border-b text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
              <span>Top 5 Farms to Pay</span>
              <Button variant="ghost" size="sm" className="h-6 text-xs" onClick={() => navigate("/suppliers")}>Open <ArrowRight className="h-3 w-3 ml-1" /></Button>
            </div>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground border-b">
                  <th className="py-2 px-4 font-medium">Farm</th>
                  <th className="py-2 px-4 font-medium text-right">Outstanding</th>
                  <th className="py-2 px-4 font-medium text-right">Last Purchase</th>
                </tr>
              </thead>
              <tbody>
                {topFarms.length === 0 ? (
                  <tr><td colSpan={3} className="py-4 px-4 text-center text-muted-foreground text-xs">No pending farm payables.</td></tr>
                ) : topFarms.map((f) => (
                  <tr key={f.id} className="border-b last:border-b-0 hover:bg-muted/40 cursor-pointer" onClick={() => navigate("/suppliers")}>
                    <td className="py-2 px-4 font-medium">{f.name}</td>
                    <td className="py-2 px-4 text-right text-destructive font-semibold">{fmtMoney(f.balance)}</td>
                    <td className="py-2 px-4 text-right text-xs text-muted-foreground">{f.lastPurchase ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Trend chart */}
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">Receivable vs Payable vs Net Working Capital</div>
          <ChartContainer
            config={{
              receivable: { label: "Receivable", color: "hsl(var(--primary))" },
              payable: { label: "Payable", color: "hsl(var(--destructive))" },
              nwc: { label: "Net Working Capital", color: "hsl(var(--success))" },
            }}
            className="h-[280px] w-full force-ltr"
          >
            <LineChart data={chart} margin={{ top: 10, right: 12, bottom: 0, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Legend />
                <Line type="monotone" dataKey="receivable" stroke="var(--color-receivable)" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="payable" stroke="var(--color-payable)" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="nwc" stroke="var(--color-nwc)" strokeWidth={2} dot={false} />
            </LineChart>
          </ChartContainer>
        </div>

        {/* 30-day Collection Trend */}
        <div>
          <div className="flex items-center justify-between mb-2 gap-2 flex-wrap">
            <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Collection Trend — Last 30 Days</div>
            <div className="flex items-center gap-1 flex-wrap">
              {hasEnoughHistory && <>
              {(["receivable", "recovery", "outstanding"] as const).map((k) => (
                <button key={k} type="button"
                  onClick={() => setSeriesVisible(s => ({ ...s, [k]: !s[k] }))}
                  className={`text-[11px] px-2 py-0.5 rounded border capitalize transition-opacity ${seriesVisible[k] ? "" : "opacity-40 line-through"}`}
                  title="Toggle series"
                >{k}</button>
              ))}
              {trendZoom && (
                <Button variant="outline" size="sm" className="h-6 text-[11px]" onClick={() => setTrendZoom(null)}>Reset zoom</Button>
              )}
              <Button variant="outline" size="sm" className="h-6 text-[11px]" onClick={doTrendPng} title="Export PNG"><ImageIcon className="h-3 w-3 mr-1" />PNG</Button>
              <Button variant="outline" size="sm" className="h-6 text-[11px]" onClick={doTrendCsv} title="Export CSV"><Download className="h-3 w-3 mr-1" />CSV</Button>
              </>}
            </div>
          </div>
          {!hasEnoughHistory ? (
            <div className="h-[260px] w-full rounded-md border border-dashed flex flex-col items-center justify-center text-center px-4">
              <Activity className="h-6 w-6 text-muted-foreground mb-2" />
              <div className="text-sm font-semibold">Insufficient historical data</div>
              <div className="text-xs text-muted-foreground mt-1">Minimum 7 days of activity required to render the trend.</div>
              <div className="text-[11px] text-muted-foreground mt-1">Currently {activeDays} day{activeDays === 1 ? "" : "s"} of activity in the last 30 days.</div>
            </div>
          ) : (
          <ChartContainer
            id="collection-trend-chart"
            config={{
              receivable: { label: "Daily Supply (Receivable)", color: "hsl(var(--primary))" },
              recovery: { label: "Daily Recovery", color: "hsl(var(--success))" },
              outstanding: { label: "Outstanding", color: "hsl(24 95% 53%)" },
            }}
            className="h-[260px] w-full force-ltr"
          >
            <LineChart
              data={trendData}
              margin={{ top: 10, right: 12, bottom: 0, left: 0 }}
              onClick={(e: any) => {
                const d = e?.activePayload?.[0]?.payload?.date;
                if (d) navigate(`/shop-ledger?date=${d}`);
              }}
            >
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} />
              <ChartTooltip content={<ChartTooltipContent />} />
              <Legend />
              {seriesVisible.receivable && <Line type="monotone" dataKey="receivable" stroke="var(--color-receivable)" strokeWidth={2} dot={{ r: 2 }} activeDot={{ r: 5, cursor: "pointer" }} />}
              {seriesVisible.recovery && <Line type="monotone" dataKey="recovery" stroke="var(--color-recovery)" strokeWidth={2} dot={{ r: 2 }} activeDot={{ r: 5, cursor: "pointer" }} />}
              {seriesVisible.outstanding && <Line type="monotone" dataKey="outstanding" stroke="var(--color-outstanding)" strokeWidth={2} dot={false} strokeDasharray="4 3" />}
            </LineChart>
          </ChartContainer>
          )}
          {hasEnoughHistory && (
            <div className="text-[10px] text-muted-foreground mt-1">Tip: click a point to open the shop ledger for that date. Toggle legend chips to hide series.</div>
          )}
        </div>
      </CardContent>
      </CollapsibleContent>
      </Collapsible>
    </Card>
  );
}

export default FinancialHealthSection;