import { runJobs } from "../pipeline.ts";
import { createActorRuntime } from "../host/runtime.ts";
import { JOB_EVENT, allowedStoreItems, parseStoreInput, validateStorePricing } from "./policy.ts";

const { Actor } = await import("apify");

await Actor.main(async () => {
  const raw = (await Actor.getInput()) ?? {};
  const runtime = await createActorRuntime();
  if (!Actor.isAtHome()) throw new Error("Store entry requires a configured Apify candidate run");

  const store = parseStoreInput(raw);
  const manager = Actor.getChargingManager();
  validateStorePricing(manager.getPricingInfo());
  const dataset = await Actor.openDataset();
  const delivered = async () => (await dataset.getInfo())?.itemCount ?? 0;
  if ((await delivered()) !== 0) throw new Error("Store runs require a fresh default dataset");

  const remaining = () => manager.calculateMaxEventChargeCountWithinLimit(JOB_EVENT);
  const maxItems = allowedStoreItems(store.maxItems, remaining());
  if (maxItems === 0) {
    await runtime.setValue("SUMMARY", { totalOutput: 0, reason: "No chargeable job events remain" });
    return;
  }

  await runJobs(store.input, runtime, { maxItems, feedJobs: store.feedJobs, remaining, delivered });
});
