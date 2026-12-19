type SearchableSupply = {
  meat_type: string;
  shops?: { name: string; phone?: string | null } | null;
};

// Keep the selected day's rows intact; only decide which ones the search shows.
export function matchesSupplySearch(row: SearchableSupply, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  if ([row.meat_type, row.shops?.name, row.shops?.phone].some(
    (value) => (value ?? "").toLowerCase().includes(needle),
  )) return true;

  // Match a phone number whether it is typed with spaces, brackets or hyphens.
  if (!/^[+\d\s().-]+$/.test(needle)) return false;
  const digits = needle.replace(/\D/g, "");
  return digits.length > 0 && (row.shops?.phone ?? "").replace(/\D/g, "").includes(digits);
}