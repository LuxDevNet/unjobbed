type CrawCommands = {
  dispatchScrape: (urls: string[], flags: Record<string, unknown>, pluginId: string) => Promise<{ text: string; exitCode: number }>;
  discoverPlugins: () => Promise<Array<{ id: string; kind: string; npmName: string }>>;
};

export async function loadCraw(load: () => Promise<unknown> = () => {
  const packageName = "@agnamo/craw";
  return import(packageName);
}): Promise<CrawCommands> {
  let module: unknown;
  try { module = await load(); } catch (cause) {
    throw new Error("Craw is optional. Install a compatible @agnamo/craw package separately to use scrape or plugins; unjobbed run does not require it.", { cause });
  }
  if (!module || typeof module !== "object" ||
      typeof (module as Partial<CrawCommands>).dispatchScrape !== "function" ||
      typeof (module as Partial<CrawCommands>).discoverPlugins !== "function") {
    throw new Error("Incompatible Craw host: expected dispatchScrape and discoverPlugins");
  }
  return module as CrawCommands;
}
