import { runJobs } from "./pipeline.ts";
import { createActorRuntime } from "./host/runtime.ts";

const { Actor } = await import("apify");
await Actor.main(async () => {
  if (Actor.isAtHome()) throw new Error("Use the dedicated Store Actor entry for hosted runs");
  await runJobs((await Actor.getInput()) ?? {}, await createActorRuntime());
});
