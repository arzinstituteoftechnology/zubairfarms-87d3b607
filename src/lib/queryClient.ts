import { QueryClient } from "@tanstack/react-query";
import { persistQueryClient, removeOldestQuery } from "@tanstack/react-query-persist-client";
import { createSyncStoragePersister } from "@tanstack/query-sync-storage-persister";

/** How long page data saved in the browser stays usable after a full reload. */
export const CACHE_MAX_AGE = 24 * 60 * 60_000;

/**
 * One shared cache for the whole app.
 *  - staleTime 60s: a page revisited within that window renders its cached
 *    data straight away instead of a loading placeholder.
 *  - gcTime 24h: must be at least the persisted maxAge, otherwise data restored
 *    from the browser after a reload would be dropped before it is shown.
 *  - refetchOnMount "always": a revisit (or a reload) still refreshes in the
 *    background, so figures changed elsewhere are never left stale.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: CACHE_MAX_AGE,
      refetchOnMount: "always",
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

/** Stable empty list so `data ?? EMPTY_LIST` never creates a new array per render. */
export const EMPTY_LIST: any[] = [];

// ---------------------------------------------------------------------------
// Saved copy of the cache (survives a full page reload / discarded tab)
// ---------------------------------------------------------------------------
const QUERY_CACHE_KEY = "meatflow-query-cache";
const CACHE_OWNER_KEY = "meatflow-cache-owner";
/** Per-user snapshots kept beside the query cache; all are wiped together. */
export const AUTH_PROFILE_KEY = "meatflow-auth-profile";
export const PERMISSIONS_KEY = "meatflow-permissions";

const storage: Storage | null = (() => {
  try { return typeof window !== "undefined" ? window.localStorage : null; } catch { return null; }
})();

const persister = storage
  ? createSyncStoragePersister({ storage, key: QUERY_CACHE_KEY, throttleTime: 1000, retry: removeOldestQuery })
  : null;

// Restores synchronously-stored data in microtasks, i.e. before the first render,
// then keeps the saved copy in step with the in-memory cache.
const restored: Promise<void> = persister
  ? persistQueryClient({ queryClient, persister, maxAge: CACHE_MAX_AGE, buster: "v1" })[1].catch(() => {})
  : Promise.resolve();

/** The user id the saved data belongs to (null when nothing is saved). */
export const getCacheOwner = (): string | null => {
  try { return storage?.getItem(CACHE_OWNER_KEY) ?? null; } catch { return null; }
};

/** Wipes every piece of per-user cached data, in memory and in the browser. */
export const clearCachedData = () => {
  try {
    storage?.removeItem(CACHE_OWNER_KEY);
    storage?.removeItem(AUTH_PROFILE_KEY);
    storage?.removeItem(PERMISSIONS_KEY);
    storage?.removeItem(QUERY_CACHE_KEY);
  } catch { /* ignore */ }
  // After the restore has settled, so restored data can never slip back in.
  void restored.then(() => {
    queryClient.clear();
    try { storage?.removeItem(QUERY_CACHE_KEY); } catch { /* ignore */ }
  });
};

/**
 * Call with the signed-in user id (or null) whenever auth resolves. Cached data
 * belongs to one account: it is wiped on sign-out and when the user changes.
 */
export const syncCacheOwner = (userId: string | null) => {
  const owner = getCacheOwner();
  if (owner === userId) return;
  clearCachedData();
  if (userId) { try { storage?.setItem(CACHE_OWNER_KEY, userId); } catch { /* ignore */ } }
};

export const readSnapshot = <T,>(key: string, userId: string | null | undefined): T | null => {
  if (!userId || getCacheOwner() !== userId) return null;
  try {
    const v = JSON.parse(storage?.getItem(key) ?? "null");
    return v && v.uid === userId ? (v as T) : null;
  } catch { return null; }
};

export const writeSnapshot = <T extends { uid: string }>(key: string, value: T) => {
  if (getCacheOwner() !== value.uid) return;
  try { storage?.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
};
