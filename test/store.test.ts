import { describe, expect, it, vi } from "vitest";
import { allowedStoreItems, JOB_EVENT, JOB_PRICE_USD, parseStoreInput, safeResultUrl, validateStorePricing } from "../src/store/policy.ts";
import { collectStoreRequests, isPublicIpv4, storeRequestUrl } from "../src/store/http.ts";
import { runJobs } from "../src/pipeline.ts";
import type { JobsRuntime } from "../src/host/runtime.ts";
import { boardRequests } from "../src/sources.ts";
import type { Job } from "../src/model.ts";

const data = {
  authorizedSources: true,
  maxItems: 2,
  feedBaseUrl: "https://example.com/",
  feedJson: JSON.stringify({ jobs: [
    { title: "Engineer", organization: "Example", url: "/jobs/1", apply_url: "/apply/1", description_text: "Build systems", posted_at: "2026-05-01" },
    { title: "Designer", organization: "Example", url: "/jobs/2", apply_url: "/apply/2", description_text: "Design products", posted_at: "2026-05-01" },
    { title: "Writer", organization: "Example", url: "/jobs/3", apply_url: "/apply/3", description_text: "Write docs", posted_at: "2026-05-01" },
  ] }),
};

describe("Store policy", () => {
  it("requires authorization and keeps arbitrary URL, proxy, state and exports outside the public profile", () => {
    expect(() => parseStoreInput({ ...data, authorizedSources: false })).toThrow();
    for (const field of ["startUrls", "baseUrls", "proxyConfiguration", "browserProxyConfiguration", "webhookUrl", "outputPath", "stateKey", "onlyNew", "residentialOptIn", "sources"]) {
      expect(() => parseStoreInput({ ...data, [field]: [] })).toThrow();
    }
    expect(() => parseStoreInput({ ...data, companyBoards: ["https://example.com/"] })).toThrow();
    expect(() => parseStoreInput({ ...data, companyBoards: ["workday:example"] })).toThrow();
    expect(() => parseStoreInput({ ...data, maxItems: 1001 })).toThrow();
    expect(parseStoreInput({ authorizedSources: true, companyBoards: ["greenhouse:example"] }).input.sources).toEqual([]);
    expect(parseStoreInput({ ...data, feedJson: "[]"}).feedJobs).toEqual([]);
  });
  it("normalizes the PR's snake_case JSON and rejects unsafe output link schemes", () => {
    const { feedJobs } = parseStoreInput(data);
    expect(feedJobs[0]).toMatchObject({ applyUrl: "https://example.com/apply/1", description: "Build systems" });
    expect(safeResultUrl("javascript:alert(1)")).toBeNull();
    expect(safeResultUrl("https://localhost/path")).toBeNull();
    expect(safeResultUrl("https://user:pass@example.com/")).toBeNull();
    expect(safeResultUrl("https://example.com/jobs/1")).toBe("https://example.com/jobs/1");
  });
  it("fails closed on incorrect pricing and respects the customer's remaining result budget", () => {
    expect(() => validateStorePricing({ isPayPerEvent: false, perEventPrices: {} })).toThrow();
    expect(() => validateStorePricing({ isPayPerEvent: true, perEventPrices: { [JOB_EVENT]: 0.00005 } })).toThrow();
    expect(() => validateStorePricing({ isPayPerEvent: true, perEventPrices: { [JOB_EVENT]: JOB_PRICE_USD, other: 1 } })).toThrow();
    expect(() => validateStorePricing({ isPayPerEvent: true, perEventPrices: { [JOB_EVENT]: JOB_PRICE_USD } })).not.toThrow();
    expect(allowedStoreItems(1000, 3.9)).toBe(3);
    expect(allowedStoreItems(1000, 0)).toBe(0);
    expect(allowedStoreItems(1000, Infinity)).toBe(1000);
  });
});

describe("Store network", () => {
  it("allows the initial request generated for every supported ATS provider", () => {
    const boards = ["greenhouse", "lever", "ashby", "smartrecruiters", "jobvite", "workable", "breezy", "recruitee"].map((id) => `${id}:example`);
    const requests = boardRequests(boards);
    expect(requests).toHaveLength(8);
    for (const req of requests) expect(() => storeRequestUrl(req)).not.toThrow();
  });
  it("rejects unapproved DNS destinations, hosts, ports, protocols and paths", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.1.1", "169.254.1.1", "100.64.0.1", "224.0.0.1", "invalid"]) {
      expect(isPublicIpv4(ip)).toBe(false);
    }
    expect(isPublicIpv4("8.8.8.8")).toBe(true);
    for (const url of ["https://example.com/", "https://boards-api.greenhouse.io.evil.example/v1/boards/acme/jobs", "http://boards-api.greenhouse.io/v1/boards/acme/jobs", "https://boards-api.greenhouse.io:8443/v1/boards/acme/jobs", "https://boards-api.greenhouse.io/admin"]) {
      expect(() => storeRequestUrl({ url, label: "greenhouse:board" })).toThrow();
    }
    expect(storeRequestUrl({ url: "https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true", label: "greenhouse:board" }).hostname).toBe("boards-api.greenhouse.io");
  });
  it("does not fetch an unapproved continuation returned by a source handler", async () => {
    const req = { url: "https://api.lever.co/v0/postings/acme?mode=json", label: "lever:board" };
    const fetcher = vi.fn(async () => ({ body: "[]", bytes: 2 }));
    const failure = vi.fn();
    await collectStoreRequests([req], {
      handle: () => [req, { url: "https://example.com/", label: "lever:board" }],
      failure,
      stop: () => false,
    }, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(failure).toHaveBeenCalledTimes(1);
  });
});

describe("Store output", () => {
  it("uses only the billable default dataset, honors the event budget, and never writes alternate results", async () => {
    const { input, feedJobs, maxItems } = parseStoreInput(data);
    const rows: Job[] = [];
    const values = new Map<string, unknown>();
    const noop = () => {};
    const openStore = vi.fn(async () => { throw new Error("Named storage is disabled"); });
    const proxy = vi.fn(async () => { throw new Error("Proxy is disabled"); });
    const host: JobsRuntime = {
      log: { info: noop, warning: noop, error: noop, debug: noop, setLevel: noop },
      createProxyConfiguration: proxy,
      openKeyValueStore: openStore,
      async pushData(batch) { rows.push(...batch as Job[]); },
      async setValue(key, value) { values.set(key, value); },
    };
    await runJobs(input, host, {
      maxItems, feedJobs,
      remaining: () => Math.max(0, 1 - rows.length),
      delivered: async () => rows.length,
    });
    expect(rows).toHaveLength(1);
    expect(values.get("SUMMARY")).toMatchObject({ totalOutput: 1 });
    expect([...values.keys()]).toEqual(["SUMMARY"]);
    expect(openStore).not.toHaveBeenCalled();
    expect(proxy).not.toHaveBeenCalled();
  });
});
