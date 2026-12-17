import { AUTH_PROFILE_KEY, clearCachedData, getCacheOwner, readSnapshot, syncCacheOwner, writeSnapshot } from "@/lib/queryClient";
import { createContext, useContext, useEffect, useRef, useState, ReactNode } from "react";
import { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

type Role = "admin" | "staff" | "manager" | "super_admin";

export interface TenantInfo { id: string; company_name: string; status: string }
export interface SubInfo {
  id: string; tenant_id: string; plan_id: string | null;
  expires_at: string; status: string;
  grace_period_days?: number;
  cancelled_at?: string | null;
  is_trial?: boolean;
  plan?: { name: string; billing_cycle: string } | null;
}

interface AuthCtx {
  session: Session | null;
  user: User | null;
  role: Role | null;
  loading: boolean;
  isSuperAdmin: boolean;
  tenant: TenantInfo | null;
  subscription: SubInfo | null;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
}

const Ctx = createContext<AuthCtx>({
  session: null,
  user: null,
  role: null,
  loading: true,
  isSuperAdmin: false,
  tenant: null,
  subscription: null,
  refresh: async () => {},
  signOut: async () => {},
});

interface CachedProfile {
  uid: string; email: string | null;
  role: Role | null; tenant: TenantInfo | null; subscription: SubInfo | null;
}

/** Last signed-in user's profile, saved so a reload can render the app at once. */
const readCachedProfile = (): CachedProfile | null => {
  const uid = getCacheOwner();
  return readSnapshot<CachedProfile>(AUTH_PROFILE_KEY, uid);
};

export const AuthProvider = ({ children }: { children: ReactNode }) => {
  const [initial] = useState(readCachedProfile);
  const [session, setSession] = useState<Session | null>(null);
  // Shown while the real session is still being validated after a reload.
  const [cachedUser, setCachedUser] = useState<User | null>(
    initial ? ({ id: initial.uid, email: initial.email ?? undefined } as User) : null,
  );
  const [role, setRole] = useState<Role | null>(initial?.role ?? null);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [tenant, setTenant] = useState<TenantInfo | null>(initial?.tenant ?? null);
  const [subscription, setSubscription] = useState<SubInfo | null>(initial?.subscription ?? null);
  // Full-screen loading only when nothing is known about the user yet.
  const [loading, setLoading] = useState(!initial);
  /** User whose profile is currently held in state (from cache or a fetch). */
  const profileUid = useRef<string | null>(initial?.uid ?? null);
  const inflight = useRef<{ uid: string; promise: Promise<void> } | null>(null);

  const clearProfile = () => {
    profileUid.current = null;
    setCachedUser(null);
    setRole(null);
    setIsSuperAdmin(false);
    setTenant(null);
    setSubscription(null);
  };

  const loadProfile = async (userId: string) => {
    const { data: authData, error: authError } = await supabase.auth.getUser();
    // A dropped connection is not a sign-out: keep what is on screen.
    if (authError && profileUid.current === userId && (authError.name === "AuthRetryableFetchError" || !authError.status)) return;
    if (authError || !authData.user || authData.user.id !== userId) {
      await supabase.auth.signOut();
      return;
    }

    const { data: roles } = await supabase.from("user_roles").select("role").eq("user_id", userId);
    const list = (roles ?? []).map((r) => r.role as Role);
    const superAdmin = list.includes("super_admin");
    if (superAdmin) {
      // Super Admin accounts must NOT hold a tenant session.
      // Force sign-out from the tenant client; the user can still use
      // the separate /super-admin/login session.
      await supabase.auth.signOut();
      setIsSuperAdmin(false);
      setTenant(null);
      setSubscription(null);
      return;
    }
    const nextRole: Role | null = list.includes("admin") ? "admin" : list[0] ?? null;

    const { data: tu } = await supabase.from("tenant_users").select("tenant_id, tenants(id, company_name, status)").eq("user_id", userId).maybeSingle();
    const t: TenantInfo | null = (tu as any)?.tenants ?? null;
    let nextSub: SubInfo | null = null;
    if (t) {
      const { data: sub } = await supabase
        .from("subscriptions")
        .select("id, tenant_id, plan_id, expires_at, status, grace_period_days, cancelled_at, is_trial, subscription_plans(name, billing_cycle)")
        .eq("tenant_id", t.id)
        .order("expires_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (sub) {
        nextSub = {
          id: sub.id, tenant_id: sub.tenant_id, plan_id: sub.plan_id,
          expires_at: sub.expires_at, status: sub.status,
          grace_period_days: (sub as any).grace_period_days ?? 0,
          cancelled_at: (sub as any).cancelled_at ?? null,
          is_trial: (sub as any).is_trial ?? false,
          plan: (sub as any).subscription_plans ?? null,
        };
      }
    }
    setIsSuperAdmin(false);
    setRole(nextRole);
    setTenant(t);
    setSubscription(nextSub);
    profileUid.current = userId;
    writeSnapshot(AUTH_PROFILE_KEY, {
      uid: userId, email: authData.user.email ?? null,
      role: nextRole, tenant: t, subscription: nextSub,
    } satisfies CachedProfile);
  };

  /** One profile load per user at a time, however many auth events arrive. */
  const loadProfileOnce = (userId: string) => {
    if (inflight.current?.uid === userId) return inflight.current.promise;
    const promise = loadProfile(userId).catch(() => {}).finally(() => {
      if (inflight.current?.promise === promise) inflight.current = null;
    });
    inflight.current = { uid: userId, promise };
    return promise;
  };

  useEffect(() => {
    const applySession = (s: Session | null, event?: string) => {
      const uid = s?.user?.id ?? null;
      // Cached page data belongs to one account: drop it on sign-out / user change.
      syncCacheOwner(uid);
      setSession(s);
      if (!uid) {
        clearProfile();
        setLoading(false);
        return;
      }
      const known = profileUid.current === uid;
      if (!known) {
        // A different (or first) user: nothing to show until the profile loads.
        clearProfile();
        setLoading(true);
      } else if (event === "TOKEN_REFRESHED") {
        return; // same user, fresh token: nothing to reload
      }
      // Same user (reload, tab focus): validate quietly, never blank the app.
      setTimeout(async () => { await loadProfileOnce(uid); setLoading(false); }, 0);
    };

    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      applySession(s, event);
      // Best-effort auth event logging (append-only). The request builder is
      // lazy, so it must be awaited/then'd or it never reaches the server.
      // Deferred with setTimeout to avoid calling the client inside the
      // auth callback. Logins are logged once per browser session.
      const logAuth = (ev: string) => setTimeout(() => {
        (supabase as any).rpc("log_auth_event", { _event: ev, _success: true, _metadata: { user_agent: navigator.userAgent } })
          .then(() => {}, () => {});
      }, 0);
      try {
        if (event === "SIGNED_IN" && s?.user) {
          const key = "mf_login_logged";
          if (sessionStorage.getItem(key) !== s.user.id) {
            sessionStorage.setItem(key, s.user.id);
            logAuth("login");
          }
        } else if (event === "SIGNED_OUT") {
          sessionStorage.removeItem("mf_login_logged");
          logAuth("logout");
        } else if (event === "PASSWORD_RECOVERY") {
          logAuth("password_recovery");
        } else if (event === "USER_UPDATED") {
          logAuth("user_updated");
        }
      } catch { /* ignore logging errors */ }
    });

    supabase.auth.getSession().then(({ data }) => applySession(data.session));

    return () => sub.subscription.unsubscribe();
  }, []);

  const refresh = async () => {
    if (session?.user) await loadProfile(session.user.id);
  };

  const signOut = async () => {
    await supabase.auth.signOut();
    clearCachedData();
  };

  return (
    <Ctx.Provider value={{ session, user: session?.user ?? cachedUser, role, loading, isSuperAdmin, tenant, subscription, refresh, signOut }}>
      {children}
    </Ctx.Provider>
  );
};

export const useAuth = () => useContext(Ctx);