import { isIP } from "node:net";
import { InputSchema, type Input } from "../input.ts";
import { findJobObjects, genericJob } from "../extractors.ts";
import type { Job, RawJob } from "../model.ts";

export const JOB_EVENT = "apify-default-dataset-item";
export const JOB_PRICE_USD = 0.00471;
export const MAX_STORE_ITEMS = 1000;
export const MAX_FEED_BYTES = 2 * 1024 * 1024;
export const MAX_STORE_BOARDS = 20;
export const STORE_BOARD_PATTERN = /^(greenhouse|lever|ashby|smartrecruiters|jobvite|workable|breezy|recruitee):[a-z0-9][a-z0-9-]{0,62}$/i;

const FILTER_FIELDS = [
  "keywords", "location", "country", "radiusMiles", "postedWithinDays", "remoteOnly", "workModes",
  "minSalary", "employmentTypes", "seniorityLevels", "minYearsExperience", "maxYearsExperience",
  "skillsInclude", "skillsExclude", "requireEquity", "directApplyOnly", "maxApplicants",
  "descriptionInclude", "descriptionExclude", "titleInclude", "titleExclude", "excludeCompanies",
  "keepUnknownSalary", "maxResultsPerSource", "companyBoards", "fetchDetails",
] as const;
const ALLOWED_FIELDS = new Set<string>([
  ...FILTER_FIELDS, "authorizedSources", "maxItems", "feedJson", "feedBaseUrl",
]);

export type StoreInput = { input: Input; maxItems: number; feedJobs: RawJob[] };
export type StoreRun = {
  maxItems: number;
  feedJobs: RawJob[];
  remaining: () => number;
  delivered: () => Promise<number>;
};

function inputObject(raw: unknown): Record<string, unknown> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Expected an input object");
  return raw as Record<string, unknown>;
}

function itemLimit(value: unknown, fallback: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > MAX_STORE_ITEMS) {
    throw new Error("Result limit must be an integer from 1 to 1000");
  }
  return value;
}

export function safeResultUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port ||
        !host.includes(".") || host === "localhost" || host.endsWith(".localhost") ||
        host.endsWith(".local") || host.endsWith(".internal") || isIP(host.replace(/^\[|\]$/g, ""))) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function sanitizeStoreJob(job: Job): Job {
  const urls: Job["urls"] = {};
  for (const source of job.seenOn) {
    const url = safeResultUrl(job.urls[source]);
    if (url) urls[source] = url;
  }
  return {
    ...job,
    url: safeResultUrl(job.url),
    applyUrl: safeResultUrl(job.applyUrl),
    companyUrl: safeResultUrl(job.companyUrl),
    companyLogo: safeResultUrl(job.companyLogo),
    urls,
    extra: {},
  };
}

export function parseStoreInput(raw: unknown): StoreInput {
  const value = inputObject(raw);
  for (const key of Object.keys(value)) {
    if (!ALLOWED_FIELDS.has(key)) throw new Error("Unsupported Store input field");
  }
  if (value.authorizedSources !== true) throw new Error("Confirm permission to process the supplied job sources");
  const maxItems = itemLimit(value.maxItems, MAX_STORE_ITEMS);
  const boards = value.companyBoards === undefined ? [] : value.companyBoards;
  if (!Array.isArray(boards) || boards.length > MAX_STORE_BOARDS ||
      boards.some((board) => typeof board !== "string" || !STORE_BOARD_PATTERN.test(board))) {
    throw new Error("Use at most 20 supported ATS identifiers, not arbitrary URLs");
  }
  const filtered: Record<string, unknown> = {};
  for (const key of FILTER_FIELDS) {
    const field = value[key];
    if (typeof field === "string" && field.length > 500) throw new Error("Search field too long");
    if (Array.isArray(field) && (field.length > 30 || field.some((entry) => typeof entry !== "string" || entry.length > 200))) {
      throw new Error("Search list too large");
    }
    if (field !== undefined) filtered[key] = field;
  }
  const input = InputSchema.parse({
    ...filtered,
    maxResultsPerSource: itemLimit(value.maxResultsPerSource, maxItems),
    companyBoards: [...new Set(boards)],
    sources: [],
    fetchDetails: value.fetchDetails ?? false,
    maxConcurrency: 1,
    maxRequestRetries: 0,
    stealthHeaders: false,
  });
  let feedJobs: RawJob[] = [];
  const hasFeed = value.feedJson !== undefined && value.feedJson !== "";
  if (hasFeed) {
    if (typeof value.feedJson !== "string" || Buffer.byteLength(value.feedJson, "utf8") > MAX_FEED_BYTES) {
      throw new Error("Feed must be a JSON string of at most 2 MiB");
    }
    if (typeof value.feedBaseUrl !== "string" || !safeResultUrl(value.feedBaseUrl) || !value.feedBaseUrl.startsWith("https://")) {
      throw new Error("Provide a valid HTTPS feed base URL for resolving links; it is not fetched");
    }
    let payload: unknown;
    try { payload = JSON.parse(value.feedJson); } catch { throw new Error("Invalid feed JSON"); }
    feedJobs = findJobObjects(payload, Math.min(MAX_STORE_ITEMS * 2, input.maxResultsPerSource))
      .map((item) => genericJob(item, value.feedBaseUrl as string))
      .filter((job): job is RawJob => job !== null);
  }
  if (!input.companyBoards.length && !hasFeed) throw new Error("Provide an authorized ATS board or a JSON job feed");
  return { input, maxItems, feedJobs };
}

export function validateStorePricing(info: { isPayPerEvent: boolean; perEventPrices: Record<string, number> }): void {
  const jobPrice = info.perEventPrices[JOB_EVENT] ?? 0;
  if (!info.isPayPerEvent || !Number.isFinite(jobPrice) || Math.abs(jobPrice - JOB_PRICE_USD) > 1e-10 ||
      Object.entries(info.perEventPrices).some(([key, price]) => key !== JOB_EVENT && price !== 0)) {
    throw new Error("Store pricing must use only the USD 0.00471 default dataset item event");
  }
}

export function allowedStoreItems(maxItems: number, remaining: number): number {
  if (remaining === Infinity) return maxItems;
  if (!Number.isFinite(remaining) || remaining <= 0) return 0;
  return Math.max(0, Math.min(maxItems, Math.floor(remaining)));
}
