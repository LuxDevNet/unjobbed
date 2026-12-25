import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { checkServerIdentity } from "node:tls";
import { setTimeout as delay } from "node:timers/promises";
import type { Req } from "../sources.ts";
import { sourceOfLabel } from "../sources.ts";
import { isChallengeHtml } from "../template/probe.ts";

export const STORE_MAX_REQUESTS = 64;
export const STORE_MAX_RUNTIME_MS = 120_000;
export const STORE_RESPONSE_BYTES = 5 * 1024 * 1024;
export const STORE_TOTAL_BYTES = 32 * 1024 * 1024;

const EXACT_HOSTS: Record<string, string> = {
  greenhouse: "boards-api.greenhouse.io",
  lever: "api.lever.co",
  ashby: "api.ashbyhq.com",
  smartrecruiters: "api.smartrecruiters.com",
  jobvite: "app.jobvite.com",
  workable: "apply.workable.com",
};

const PATHS: Record<string, RegExp> = {
  greenhouse: /^\/v1\/boards\/[a-z0-9-]{1,63}\/jobs$/i,
  lever: /^\/v0\/postings\/[a-z0-9-]{1,63}$/i,
  ashby: /^\/posting-api\/job-board\/[a-z0-9-]{1,63}$/i,
  smartrecruiters: /^\/v1\/companies\/[a-z0-9-]{1,63}\/postings(?:\/[a-z0-9_-]{1,128})?$/i,
  jobvite: /^\/CompanyJobs\/Xml\.aspx$/i,
  workable: /^\/api\/v3\/accounts\/[a-z0-9-]{1,63}\/jobs$/i,
  breezy: /^\/json$/,
  recruitee: /^\/api\/offers\/$/,
};

export function storeRequestUrl(req: Req): URL {
  const url = new URL(req.url);
  const source = sourceOfLabel(req.label);
  const host = url.hostname.toLowerCase();
  const allowed = EXACT_HOSTS[source] === host ||
    (source === "breezy" && /^[a-z0-9][a-z0-9-]{0,62}\.breezy\.hr$/.test(host)) ||
    (source === "recruitee" && /^[a-z0-9][a-z0-9-]{0,62}\.recruitee\.com$/.test(host));
  if (!allowed || !PATHS[source]?.test(url.pathname) || url.protocol !== "https:" || url.port || url.username || url.password || url.href.length > 4096) {
    throw new Error("Store request destination is not permitted");
  }
  return url;
}

export function isPublicIpv4(ip: string): boolean {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return false;
  const parts = ip.split(".").map(Number);
  if (parts.some((n) => n < 0 || n > 255)) return false;
  const [a, b, c] = parts as [number, number, number, number];
  return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113));
}

type StoreResponse = { body: string; bytes: number };
type FetchStore = (req: Req, maxBytes: number, timeoutMs: number) => Promise<StoreResponse>;

export async function fetchStoreResponse(req: Req, maxBytes: number, timeoutMs: number): Promise<StoreResponse> {
  const url = storeRequestUrl(req);
  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const addresses = await Promise.race([
    lookup(url.hostname, { family: 4, all: true }),
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("DNS timeout")), timeoutMs); }),
  ]).finally(() => { if (timer) clearTimeout(timer); });
  if (!addresses.length || addresses.some((item) => !isPublicIpv4(item.address))) throw new Error("Unsafe DNS destination");
  const ip = addresses[0]!.address;
  const remaining = timeoutMs - (Date.now() - started);
  if (remaining <= 0) throw new Error("Request deadline reached");

  return new Promise((resolve, reject) => {
    const client = request({
      hostname: ip, port: 443, path: url.pathname + url.search,
      method: "GET", agent: false, servername: url.hostname,
      rejectUnauthorized: true,
      checkServerIdentity: (_host, cert) => checkServerIdentity(url.hostname, cert),
      signal: AbortSignal.timeout(remaining),
      headers: { Host: url.hostname, Accept: "application/json, application/xml, text/xml, text/html", "User-Agent": "Unjobbed/1.2" },
    }, (response) => {
      const code = response.statusCode ?? 0;
      const encoding = response.headers["content-encoding"];
      if (code < 200 || code >= 300 || (encoding && encoding !== "identity")) {
        response.destroy();
        reject(new Error("Unsupported upstream response"));
        return;
      }
      const chunks: Buffer[] = [];
      let bytes = 0;
      response.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > maxBytes) {
          response.destroy(new Error("Response exceeded byte limit"));
          return;
        }
        chunks.push(chunk);
      });
      response.on("error", reject);
      response.on("aborted", () => reject(new Error("Response aborted")));
      response.on("end", () => resolve({ body: Buffer.concat(chunks).toString("utf8"), bytes }));
    });
    client.on("error", reject);
    client.end();
  });
}

export async function collectStoreRequests(
  initial: Req[],
  callbacks: {
    handle: (req: Req, body: string, json: unknown) => Req[];
    failure: (req: Req) => void;
    stop: () => boolean;
  },
  fetcher: FetchStore = fetchStoreResponse,
): Promise<void> {
  const queue = [...initial];
  const seen = new Set<string>();
  const deadline = Date.now() + STORE_MAX_RUNTIME_MS;
  let requests = 0;
  let bytes = 0;
  const lastRequest = new Map<string, number>();
  while (queue.length && requests < STORE_MAX_REQUESTS && bytes < STORE_TOTAL_BYTES &&
         Date.now() < deadline && !callbacks.stop()) {
    const req = queue.shift()!;
    let url: URL;
    try { url = storeRequestUrl(req); } catch { callbacks.failure(req); continue; }
    const key = req.label + ":" + url.href;
    if (seen.has(key)) continue;
    seen.add(key);
    const wait = Math.max(0, (lastRequest.get(url.hostname) ?? 0) + 1000 - Date.now());
    if (Date.now() + wait >= deadline) break;
    if (wait) await delay(wait);
    lastRequest.set(url.hostname, Date.now());
    requests++;
    const limit = Math.min(STORE_RESPONSE_BYTES, STORE_TOTAL_BYTES - bytes);
    try {
      const response = await fetcher(req, limit, Math.min(12_000, deadline - Date.now()));
      if (response.bytes > limit) throw new Error("Response exceeded byte limit");
      bytes += response.bytes;
      if (isChallengeHtml(response.body)) { callbacks.failure(req); continue; }
      let json: unknown = null;
      try { json = JSON.parse(response.body); } catch {}
      const next = callbacks.handle(req, response.body, json);
      queue.push(...next.slice(0, STORE_MAX_REQUESTS - Math.min(STORE_MAX_REQUESTS, queue.length)));
    } catch {
      bytes += limit;
      callbacks.failure(req);
    }
  }
}
