import { describe, expect, it, vi } from "vitest";
import { loadCraw } from "../src/host/craw.ts";
import { readFileSync } from "node:fs";

describe("Craw boundary", () => {
  it("can resolve an explicitly installed compatible host", async () => {
    const host = { dispatchScrape: vi.fn(), discoverPlugins: vi.fn() };
    expect(await loadCraw(async () => host)).toBe(host);
  });
  it("rejects missing or incompatible optional hosts with an actionable error", async () => {
    await expect(loadCraw(async () => { throw new Error("missing"); })).rejects.toThrow("Craw is optional");
    await expect(loadCraw(async () => ({}))).rejects.toThrow("Incompatible Craw host");
  });
  it("has no mandatory local Craw path in the manifest or lock", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
    expect(pkg.dependencies["@agnamo/craw"]).toBeUndefined();
    expect(pkg.peerDependenciesMeta["@agnamo/craw"]?.optional).toBe(true);
    expect(lock.packages["node_modules/@agnamo/craw"]).toBeUndefined();
    expect(Object.keys(lock.packages).some((p) => p.startsWith("../"))).toBe(false);
  });
});
