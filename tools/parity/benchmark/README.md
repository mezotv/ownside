# Storefront benchmark

This measures how seven advertising integrations compete with a product page for bandwidth and CPU.

## Recalculate the published results

Use Node 24 and pnpm 11.25.0 from the repository root. Run `pnpm run bench:report` to print the README table directly from [the archived CSV](f15d030.csv). This step needs neither Chromium nor vendor scripts. It verifies that all nine groups contain the expected 12 visits. To summarize another full run, pass its measurements file as the first argument.

The original run used Ownside `f15d030`, Node 24.24.0 and Chromium 161.0.8219.4 on an Apple M5 Pro. It predates the checked-in runner. Formatting the fixture and ordering imports can change compressed sizes by a few bytes. Timings depend on the machine, browser and background work. Compare setups within the same run.

## Experiment

- A server-rendered React product page hydrates in Chromium. It loads a 153 kB WebP product photo, an Inter font, four lazy recommendations and a cart thumbnail. The fixture serves local copies.
- The control omits tracking. The other setups use the same queues and commands for LinkedIn, X, Meta, Reddit, OpenAI, Pinterest and TikTok. One loads the seven pinned originals and three child scripts. The other loads one production IIFE built from all seven Ownside installers. Both load asynchronously. Tag sizes sum gzip level 9 script bytes, excluding shared inline queues and simulated responses.
- Each visit starts in a fresh offline context with service workers blocked. Playwright intercepts requests and simulates configuration and collectors. Unexpected scripts, missing collectors, page errors and incorrect cart totals fail the run. Collector checks confirm a request from each provider during the visit. They cannot verify real attribution or individual event acceptance.
- Runs are serial. Each of the six setup orders appears twice per profile. Local comparisons alternate order. The script waits for hydration and verifies that the photo was the LCP element. It selects a size, adds to the bag, increases and decreases quantity, closes the bag and reopens it. This excludes taps before the page is ready.

| Profile | Viewport | CPU | Download | Latency | Photo weight |
| --- | --- | --- | --- | --- | --- |
| Mobile | 393 × 727 | 4× slowdown | 4 Mbps | 100 ms | 1 |
| Desktop | 1280 × 800 | Native | 10 Mbps | 40 ms | 1 |
| Mobile, photo prioritized | 393 × 727 | 4× slowdown | 4 Mbps | 100 ms | 4 |

The model adds 120 ms of server time to the HTML request. Each resource incurs one latency delay. Active responses share a single link according to weight, using gzip sizes for text and actual bytes for images and fonts. The photo is preloaded with high fetch priority in every setup. The last profile models four times the bandwidth weight of each competing download. The simulation omits connection setup, streaming, production caches and account-specific plugins.

## Metrics

The report sorts each metric separately and selects the ninth of twelve values (nearest-rank p75). Timing columns use milliseconds. `web-vitals` measures LCP, INP, CLS and first contentful paint (FCP). CLS has no units. Load uses the end of the window load event. Hydration uses the React root's first effect. JS time is Chromium's ScriptDuration across the visit, including the interactions. The CSV also includes photo response end and render delay, document response start, intercepted request count outside store assets, long task count, gzip bytes and interaction count.

These measurements describe one synthetic journey. Use [field measurements](https://web.dev/articles/vitals) to evaluate a deployed store.
