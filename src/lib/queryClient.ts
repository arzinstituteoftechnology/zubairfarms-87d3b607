import { QueryClient } from "@tanstack/react-query";

/**
 * One shared cache for the whole app.
 *  - staleTime 60s / gcTime 5min: a page revisited within that window renders
 *    its cached data straight away instead of a loading placeholder.
 *  - refetchOnMount "always": a revisit still refreshes in the background, so
 *    figures changed on another page are never left stale.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 5 * 60_000,
      refetchOnMount: "always",
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

/** Stable empty list so `data ?? EMPTY_LIST` never creates a new array per render. */
export const EMPTY_LIST: any[] = [];
