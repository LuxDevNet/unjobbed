# Unjobbed — authorized ATS job normalization

Unjobbed normalizes, deduplicates and scores jobs from authorized company applicant-tracking system boards and supplied JSON. It preserves posting dates, salary ranges, work arrangements, descriptions and application links where available.

Choose up to 20 ATS identifiers, for example `greenhouse:example` or `lever:example`, or paste authorized JSON with an HTTPS base URL. Supported ATS providers: Greenhouse, Lever, Ashby, SmartRecruiters, Jobvite, Workable, Breezy and Recruitee. Confirm you have permission to process the boards/data you supply. Unjobbed does not grant redistribution rights.

Pricing: USD $0.00471 per distinct delivered job ($4.71 per 1,000). A row without a usable job or application link is not delivered. Duplicates are removed before writing. The Actor respects the run's maximum charge and caps output at 1,000 items. Results are available only in the default dataset. Summaries contain counts, not job records.

The hosted entry and container have no dependency on `@agnamo/craw`. Craw remains a distinct host package and is only loaded by local plugin/scrape commands. Public launch excludes arbitrary URL crawling, custom proxies, residential routing, webhooks, local file exports, and named cross-run state. Protected boards remain local/opt-in. No customer job data is transmitted to other Actors.

This candidate must complete build, regression, billing, source-rights and cost validation before Store publication. Live price and platform cost settings are controlled in Apify Console.
