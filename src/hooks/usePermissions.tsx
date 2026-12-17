import { createContext, useContext, useEffect, useRef, useState, ReactNode, useCallback, useMemo } from "react";
import { PERMISSIONS_KEY, readSnapshot, writeSnapshot } from "@/lib/queryClient";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

export type TenantRole = "owner" | "manager" | "cashier" | "data_entry" | "read_only";
export type Module =
  | "dashboard" | "pos" | "farms" | "shops" | "supplier_ledger" | "shop_ledger"
  | "daily_recovery" | "purchases" | "supplies" | "expenses" | "trucks" | "deliveries"
  | "inventory" | "stock_closing" | "closing_history" | "mortality_register"
  | "reports" | "settings" | "backup_restore" | "users";
export type Action = "view" | "create" | "edit" | "delete" | "reverse" | "print" | "export" | "approve" | "reset";

interface PermCtx {
  loading: boolean;
  tenantRole: TenantRole | null;
  status: "active" | "disabled" | null;
  isOwner: boolean;
  can: (module: Module, action: Action) => boolean;
  refresh: () => Promise<void>;
}

const Ctx = createContext<PermCtx>({
  loading: true, tenantRole: null, status: null, isOwner: false,
  can: () => false, refresh: async () => {},
});

type Key = string;
const k = (m: string, a: string): Key => `${m}::${a}`;

interface CachedPerms { uid: string; tenantRole: TenantRole | null; status: "active" | "disabled" | null; perms: Record<Key, boolean> }

export const PermissionsProvider = ({ children }: { children: ReactNode }) => {
  const { session, user, isSuperAdmin } = useAuth();
  const sessionUid = session?.user?.id ?? null;
  const knownUid = user?.id ?? null;
  // Permissions saved from the last visit let a reload render without waiting.
  const [initial] = useState(() => readSnapshot<CachedPerms>(PERMISSIONS_KEY, knownUid));
  const [loading, setLoading] = useState(!initial && !!knownUid);
  const [tenantRole, setTenantRole] = useState<TenantRole | null>(initial?.tenantRole ?? null);
  const [status, setStatus] = useState<"active" | "disabled" | null>(initial?.status ?? null);
  const [perms, setPerms] = useState<Record<Key, boolean>>(initial?.perms ?? {});
  /** User whose permissions are currently held in state. */
  const loadedFor = useRef<string | null>(initial?.uid ?? null);

  const load = useCallback(async () => {
    if (!sessionUid) {
      // No one signed in: nothing to check. A user known from the last visit
      // keeps the saved permissions until the session is confirmed.
      if (!knownUid) { loadedFor.current = null; setTenantRole(null); setStatus(null); setPerms({}); setLoading(false); }
      return;
    }
    // Placeholder only when these are a different user's permissions; a token
    // refresh or tab focus re-checks quietly in the background.
    if (loadedFor.current !== sessionUid) setLoading(true);
    // tenant_users
    const { data: tu, error } = await (supabase as any).from("tenant_users")
      .select("tenant_role, status").eq("user_id", sessionUid).maybeSingle();
    if (error && loadedFor.current === sessionUid) return; // keep what is shown on a failed re-check
    const role = (tu?.tenant_role as TenantRole) ?? null;
    const nextStatus = (tu?.status as any) ?? null;
    let map: Record<Key, boolean> = {};
    if (!(role === "owner" || isSuperAdmin)) {
      const [{ data: rolePerms }, { data: overrides }] = await Promise.all([
        (supabase as any).from("role_permissions").select("module, action, allowed").eq("role", role ?? "read_only"),
        (supabase as any).from("user_permission_overrides").select("module, action, allowed").eq("user_id", sessionUid),
      ]);
      (rolePerms ?? []).forEach((r: any) => { map[k(r.module, r.action)] = !!r.allowed; });
      (overrides ?? []).forEach((r: any) => { map[k(r.module, r.action)] = !!r.allowed; });
    }
    setTenantRole(role);
    setStatus(nextStatus);
    setPerms(map);
    loadedFor.current = sessionUid;
    writeSnapshot(PERMISSIONS_KEY, { uid: sessionUid, tenantRole: role, status: nextStatus, perms: map } satisfies CachedPerms);
    setLoading(false);
  }, [sessionUid, knownUid, isSuperAdmin]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!sessionUid) return;
    const ch = supabase
      .channel("perm-live" + "-" + Math.random().toString(36).slice(2))
      .on("postgres_changes", { event: "*", schema: "public", table: "role_permissions" }, () => load())
      .on("postgres_changes", { event: "*", schema: "public", table: "user_permission_overrides" }, () => load())
      .on("postgres_changes", { event: "*", schema: "public", table: "tenant_users", filter: `user_id=eq.${sessionUid}` }, () => load())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [sessionUid, load]);

  const isOwner = tenantRole === "owner" || isSuperAdmin;

  const can = useCallback((module: Module, action: Action): boolean => {
    if (isSuperAdmin) return true;
    if (status === "disabled") return false;
    if (tenantRole === "owner") return true;
    return perms[k(module, action)] === true;
  }, [perms, tenantRole, isSuperAdmin, status]);

  const value = useMemo(() => ({ loading, tenantRole, status, isOwner, can, refresh: load }), [loading, tenantRole, status, isOwner, can, load]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
};

export const usePermissions = () => useContext(Ctx);

// Convenience wrapper component
export const Can = ({ module, action, children, fallback = null }: { module: Module; action: Action; children: ReactNode; fallback?: ReactNode }) => {
  const { can } = usePermissions();
  return <>{can(module, action) ? children : fallback}</>;
};

// Route→module mapping
export const ROUTE_MODULE: Record<string, Module> = {
  "/": "dashboard", "/dashboard": "dashboard", "/pos": "pos",
  "/farms": "farms", "/shops": "shops", "/customers": "shops",
  "/suppliers": "supplier_ledger", "/shop-ledger": "shop_ledger",
  "/daily-recovery": "daily_recovery", "/purchases": "purchases",
  "/supplies": "supplies", "/expenses": "expenses", "/trucks": "trucks",
  "/deliveries": "deliveries", "/inventory": "inventory",
  "/stock-closing": "stock_closing", "/closing-history": "closing_history",
  "/mortality-register": "mortality_register", "/reports": "reports",
  "/settings": "settings",
};