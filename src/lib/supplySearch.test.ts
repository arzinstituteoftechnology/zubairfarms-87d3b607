import { describe, expect, it } from "vitest";
import { matchesSupplySearch } from "./supplySearch";

const row = { meat_type: "Chicken", shops: { name: "FARHAN ALI", phone: "0300-1234567" } };

describe("Supplies search", () => {
  it("finds a shop by name regardless of case or surrounding spaces", () => {
    expect(matchesSupplySearch(row, " farhan ")).toBe(true);
    expect(matchesSupplySearch(row, "RASHID")).toBe(false);
  });
  it("finds full and partial shop phone numbers with or without formatting", () => {
    for (const query of ["03001234567", "0300 1234567", "0300-1234567", "1234567"]) {
      expect(matchesSupplySearch(row, query)).toBe(true);
    }
    expect(matchesSupplySearch(row, "9999999")).toBe(false);
    expect(matchesSupplySearch(row, "abc1234567")).toBe(false);
  });
  it("preserves meat search and shows all rows for an empty search", () => {
    expect(matchesSupplySearch(row, "chicken")).toBe(true);
    expect(matchesSupplySearch(row, " ")).toBe(true);
    expect(matchesSupplySearch(row, "beef")).toBe(false);
  });
  it("handles missing shops and phone numbers", () => {
    expect(matchesSupplySearch({ meat_type: "Chicken", shops: null }, "0300")).toBe(false);
    expect(matchesSupplySearch({ meat_type: "Chicken", shops: { name: "RASHID" } }, "rashid")).toBe(true);
  });
});