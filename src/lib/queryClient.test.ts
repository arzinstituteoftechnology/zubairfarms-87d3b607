import { describe, it, expect, beforeEach } from "vitest";
import {
  queryClient, syncCacheOwner, clearCachedData, getCacheOwner,
  readSnapshot, writeSnapshot, AUTH_PROFILE_KEY,
} from "./queryClient";

const flush = () => new Promise((r) => setTimeout(r, 0));
const saved = () => localStorage.getItem("meatflow-query-cache");

describe("saved page data belongs to one user", () => {
  beforeEach(async () => { clearCachedData(); await flush(); });

  it("saves fetched data in the browser for the signed-in user", async () => {
    syncCacheOwner("user-a");
    await flush();
    queryClient.setQueryData(["dashboard", "kpis", "2026-12-16"], { profit: 18482.3 });
    await new Promise((r) => setTimeout(r, 1200)); // persister writes at most once a second
    expect(getCacheOwner()).toBe("user-a");
    expect(saved()).toContain("18482.3");
  });

  it("keeps the data when the same user is confirmed again (reload, token refresh)", async () => {
    syncCacheOwner("user-a");
    await flush();
    queryClient.setQueryData(["shops", "list"], [{ id: 1 }]);
    syncCacheOwner("user-a");
    await flush();
    expect(queryClient.getQueryData(["shops", "list"])).toEqual([{ id: 1 }]);
  });

  it("wipes everything when a different user signs in", async () => {
    syncCacheOwner("user-a");
    await flush();
    queryClient.setQueryData(["shops", "list"], [{ id: 1 }]);
    writeSnapshot(AUTH_PROFILE_KEY, { uid: "user-a" });
    syncCacheOwner("user-b");
    await flush();
    expect(queryClient.getQueryData(["shops", "list"])).toBeUndefined();
    expect(saved()).toBeNull();
    expect(readSnapshot(AUTH_PROFILE_KEY, "user-a")).toBeNull();
    expect(getCacheOwner()).toBe("user-b");
  });

  it("wipes everything on sign-out", async () => {
    syncCacheOwner("user-a");
    await flush();
    queryClient.setQueryData(["shops", "list"], [{ id: 1 }]);
    writeSnapshot(AUTH_PROFILE_KEY, { uid: "user-a" });
    syncCacheOwner(null);
    await flush();
    expect(queryClient.getQueryData(["shops", "list"])).toBeUndefined();
    expect(saved()).toBeNull();
    expect(localStorage.getItem(AUTH_PROFILE_KEY)).toBeNull();
    expect(getCacheOwner()).toBeNull();
  });
});
