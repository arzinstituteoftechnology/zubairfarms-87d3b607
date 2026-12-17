import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

const FLAGS_KEY = "meatflow-module-flags";
// Last known flags (not user data) so a reload does not flicker the menu.
let cached: { customers_module_enabled: boolean } | null = (() => {
  try { return JSON.parse(localStorage.getItem(FLAGS_KEY) ?? "null"); } catch { return null; }
})();
let refreshed = false;
const listeners = new Set<(v: { customers_module_enabled: boolean }) => void>();

async function load() {
  const { data } = await (supabase as any).rpc("get_module_flags");
  const row = Array.isArray(data) ? data[0] : data;
  cached = { customers_module_enabled: !!row?.customers_module_enabled };
  refreshed = true;
  try { localStorage.setItem(FLAGS_KEY, JSON.stringify(cached)); } catch { /* ignore */ }
  listeners.forEach((l) => l(cached!));
  return cached;
}

export function refreshModuleFlags() {
  return load();
}

export function useModuleFlags() {
  const [flags, setFlags] = useState<{ customers_module_enabled: boolean }>(
    cached ?? { customers_module_enabled: false }
  );
  useEffect(() => {
    listeners.add(setFlags);
    if (cached) setFlags(cached);
    if (!refreshed) { refreshed = true; load(); }
    return () => {
      listeners.delete(setFlags);
    };
  }, []);
  return flags;
}