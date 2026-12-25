# TODO

- `scrape`, `doctor`, and cold-group `run` are in-progress. needs-route boards are planned. Version is 1.2.0. `@agnamo/craw` is still `file:../../Dev/004 Tier Four Projects/craw`. Do not publish until craw 0.1.0 is on npm and this dependency points at it.
- Keep the published 1.1.0 tarball distinct from this working tree. Published bin is `src/cli.ts`; local bin is `bin/unjobbed.js`.
- Leave [Dependabot PR #1](https://github.com/LuxDevNet/unjobbed/pull/1) separate. Do not merge it. Do not retarget `origin`.
- [hosting.md](hosting.md) says the optional `tools` sidecars (SearXNG, Firecrawl) are for later verticals and that W1 does not call them from code yet.


Store candidate update: the old local Craw link is removed in favor of an optional host peer; validate the clean lock, standalone tests, explicit Craw integration, hosted build and billing before any publication. See [store-release.md](store-release.md).
