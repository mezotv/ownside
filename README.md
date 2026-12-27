# [Ownside](https://ownside.dev)

**Third-party integrations. First-party code.**

Ownside rebuilds advertising, analytics, chat and marketing tags as versioned browser packages without third-party runtime dependencies. The JavaScript ships with your app and changes when you upgrade the package. Events still go to the vendor. Start a client only after the visitor grants the relevant permission.

There is a package for each of the 72 entries in the [Inth Script Registry](https://api.inth.com/script-registry/v1/catalog). The [package guides](#packages) cover typed clients, compatibility with existing snippets, automatic events and consent controls.

Use one API per vendor. When migrating a queue, keep the stub and remove the remote script loader before installing its replacement. Running both can double-count conversions. Read the package guides for consent, cookies, data collection and teardown.

These packages are experimental. No package has been tested with a live vendor account. Account-specific code, proprietary plugins and attribution in a real campaign remain unverified. Each guide lists the known differences from the original. For seven advertising pixels, [Pixel features](FEATURES.md) shows what is supported, opt-in or missing.

## Installation

Follow the [quickstart](https://ownside.dev/docs/guides/quickstart) or [browse all integrations](https://ownside.dev/docs/integrations). The [documentation source](docs/index.mdx) lives alongside the packages.

Using Nuxt? Follow the [Nuxt quickstart](https://ownside.dev/docs/frameworks/nuxt/quickstart) to load vendors after consent with `ownside/nuxt` and prevent early prefetching with `ownside/nuxt/config`. Both come with `ownside`.

### One handler for your vendors

`createOwnside` manages consent for all 72 integrations. Of these, 58 accept events and 53 accept custom events. Call `track()` once to send a validated event to each eligible vendor. The [integration directory](https://ownside.dev/docs/integrations) lists what each vendor accepts. Set `capture: { webVitals: true }` to share Core Web Vitals across compatible providers after measurement consent.

```sh
npm install ownside
```

```ts
import { createOwnside, meta, posthog } from "ownside";

export const ownside = createOwnside({
  consent: { marketing: "pending", measurement: "pending" },
  vendors: [meta({ pixelId: "123456789" }), posthog({ token: "phc_123" })],
});

ownside.track("purchase", {
  currency: "GBP",
  items: [{ id: "sku-1" }],
  order_id: "order-9",
  value: 32.5,
});

// Call this when the visitor chooses. Until then, events wait in memory.
ownside.consent({ marketing: "denied", measurement: "granted" });
```

Read the [event handler guide](packages/events/README.md) for the events, custom events, results and known limits.

### One client for one vendor

Use the standalone client for vendor-specific APIs such as identification, chat controls and advanced configuration. Install a single integration to keep your dependency list small.

```sh
npm install @ownside/meta
```

```ts
import { createMetaPixel } from "@ownside/meta";

const pixel = createMetaPixel({ pixelId: "123456789", consent: "revoke" });

// Run these calls after the visitor grants permission.
pixel.consent("grant");
pixel.pageView();
```

For access to all 72 integrations, install [`ownside`](packages/ownside/README.md) with `npm install ownside`. Each vendor has its own entry point with the same exports as its package. For example, `ownside/meta` matches `@ownside/meta`.

```ts
import { createMetaPixel } from "ownside/meta";

const pixel = createMetaPixel({ pixelId: "123456789", consent: "revoke" });
```

Client names follow one rule. `createX` starts a typed client and `installX` takes over a vendor's existing snippet, so `createMetaPixel` pairs with `installMetaPixel`.

## Packages

The categories follow the registry.

### Ads and pixels

| Vendor | Package guide |
| --- | --- |
| AdRoll | [`@ownside/adroll`](packages/adroll/README.md) |
| Amazon Ads | [`@ownside/amazon-ads`](packages/amazon-ads/README.md) |
| LinkedIn Insight Tag | [`@ownside/linkedin`](packages/linkedin/README.md) |
| LiveIntent | [`@ownside/liveintent`](packages/liveintent/README.md) |
| Meta Pixel | [`@ownside/meta`](packages/meta/README.md) |
| Microsoft Advertising | [`@ownside/microsoft-uet`](packages/microsoft-uet/README.md) |
| OpenAI Pixel | [`@ownside/openai`](packages/openai/README.md) |
| Pinterest Tag | [`@ownside/pinterest`](packages/pinterest/README.md) |
| Reddit Pixel | [`@ownside/reddit`](packages/reddit/README.md) |
| Snap Pixel | [`@ownside/snapchat`](packages/snapchat/README.md) |
| The Trade Desk | [`@ownside/the-trade-desk`](packages/the-trade-desk/README.md) |
| TikTok Pixel | [`@ownside/tiktok`](packages/tiktok/README.md) |
| Vector | [`@ownside/vector`](packages/vector/README.md) |
| X Pixel | [`@ownside/x`](packages/x/README.md) |

### Analytics

| Vendor | Package guide |
| --- | --- |
| Adobe Analytics | [`@ownside/adobe-analytics`](packages/adobe-analytics/README.md) |
| Ahrefs Web Analytics | [`@ownside/ahrefs`](packages/ahrefs/README.md) |
| Amplitude | [`@ownside/amplitude`](packages/amplitude/README.md) |
| Clay | [`@ownside/clay`](packages/clay/README.md) |
| Clearbit | [`@ownside/clearbit`](packages/clearbit/README.md) |
| Cloudflare Web Analytics | [`@ownside/cloudflare-web-analytics`](packages/cloudflare-web-analytics/README.md) |
| Databuddy | [`@ownside/databuddy`](packages/databuddy/README.md) |
| Default | [`@ownside/default-com`](packages/default-com/README.md) |
| Fathom Analytics | [`@ownside/fathom`](packages/fathom/README.md) |
| FullStory | [`@ownside/fullstory`](packages/fullstory/README.md) |
| Gainsight PX | [`@ownside/gainsight-px`](packages/gainsight-px/README.md) |
| Google Tag | [`@ownside/gtag`](packages/gtag/README.md) |
| Heap | [`@ownside/heap`](packages/heap/README.md) |
| Hightouch | [`@ownside/hightouch`](packages/hightouch/README.md) |
| Hotjar | [`@ownside/hotjar`](packages/hotjar/README.md) |
| HubSpot | [`@ownside/hubspot`](packages/hubspot/README.md) |
| LogRocket | [`@ownside/logrocket`](packages/logrocket/README.md) |
| Lucky Orange | [`@ownside/lucky-orange`](packages/lucky-orange/README.md) |
| Matomo | [`@ownside/matomo`](packages/matomo/README.md) |
| Microsoft Clarity | [`@ownside/clarity`](packages/clarity/README.md) |
| Mixpanel | [`@ownside/mixpanel`](packages/mixpanel/README.md) |
| OneDollarStats | [`@ownside/one-dollar-stats`](packages/one-dollar-stats/README.md) |
| Oracle Eloqua | [`@ownside/eloqua`](packages/eloqua/README.md) |
| Pendo | [`@ownside/pendo`](packages/pendo/README.md) |
| Pirsch Analytics | [`@ownside/pirsch`](packages/pirsch/README.md) |
| Plausible Analytics | [`@ownside/plausible`](packages/plausible/README.md) |
| PostHog | [`@ownside/posthog`](packages/posthog/README.md) |
| Promptwatch | [`@ownside/promptwatch`](packages/promptwatch/README.md) |
| RB2B | [`@ownside/rb2b`](packages/rb2b/README.md) |
| Revnu | [`@ownside/revnu`](packages/revnu/README.md) |
| RudderStack | [`@ownside/rudderstack`](packages/rudderstack/README.md) |
| Rybbit | [`@ownside/rybbit`](packages/rybbit/README.md) |
| Segment | [`@ownside/segment`](packages/segment/README.md) |
| Sentry | [`@ownside/sentry`](packages/sentry/README.md) |
| Statable | [`@ownside/statable`](packages/statable/README.md) |
| Umami | [`@ownside/umami`](packages/umami/README.md) |
| Vercel Speed Insights | [`@ownside/vercel-speed-insights`](packages/vercel-speed-insights/README.md) |
| Vercel Web Analytics | [`@ownside/vercel-analytics`](packages/vercel-analytics/README.md) |

### Chat and experience

| Vendor | Package guide |
| --- | --- |
| Ada | [`@ownside/ada`](packages/ada/README.md) |
| Adobe Target | [`@ownside/adobe-target`](packages/adobe-target/README.md) |
| Appcues | [`@ownside/appcues`](packages/appcues/README.md) |
| Crisp | [`@ownside/crisp`](packages/crisp/README.md) |
| Dynamic Yield | [`@ownside/dynamic-yield`](packages/dynamic-yield/README.md) |
| Front Chat | [`@ownside/front-chat`](packages/front-chat/README.md) |
| Gorgias Chat | [`@ownside/gorgias`](packages/gorgias/README.md) |
| Intercom | [`@ownside/intercom`](packages/intercom/README.md) |
| Optimizely Web Experimentation | [`@ownside/optimizely`](packages/optimizely/README.md) |
| Wisepops | [`@ownside/wisepops`](packages/wisepops/README.md) |
| Zendesk Messaging | [`@ownside/zendesk`](packages/zendesk/README.md) |

### Email and SMS

| Vendor | Package guide |
| --- | --- |
| ActiveCampaign | [`@ownside/activecampaign`](packages/activecampaign/README.md) |
| Attentive | [`@ownside/attentive`](packages/attentive/README.md) |
| Customer.io | [`@ownside/customer-io`](packages/customer-io/README.md) |
| Insider One | [`@ownside/insider`](packages/insider/README.md) |
| Klaviyo | [`@ownside/klaviyo`](packages/klaviyo/README.md) |
| Marketo Munchkin | [`@ownside/marketo`](packages/marketo/README.md) |
| Salesforce Account Engagement (Pardot) | [`@ownside/pardot`](packages/pardot/README.md) |

### Tag managers

| Vendor | Package guide |
| --- | --- |
| Cloudflare Zaraz | [`@ownside/cloudflare-zaraz`](packages/cloudflare-zaraz/README.md) |
| Google Tag Manager | [`@ownside/google-tag-manager`](packages/google-tag-manager/README.md) |

## Consent

- **Most clients start with consent granted.** Pass `consent: false` to wait, then grant it through the client. Some vendors differ: Meta and TikTok have named consent states, HubSpot and Default take one choice per purpose, and Clay can follow the consent platform on the page. X has no consent option, so create its client after permission and dispose of it on withdrawal.
- **A vendor's own consent mode is a separate setting.** With Google Consent Mode, Microsoft UET consent mode or an Amazon Consent Signal, a denied choice can still send events without some identifiers. Use the package's `consent` option when nothing may be sent.
- **Early calls and stored data vary.** Some packages hold calls made before consent and others drop them. Withdrawal deletes stored identifiers in many packages, but not all. Read the consent section of each guide.
- **Some packages open vendor pages in frames,** for example to match cookies or book a meeting. The vendor's code runs inside those frames, not in your page.

## Parity testing

Each package is compared with recordings of the vendor's original script, more than 6,700 cases in total. The cases check requests and cookies, and most also check the state of the page or client. All traffic is intercepted, and accounts and IDs are synthetic.

These recordings run in Chromium only. In CI, Firefox and WebKit run only the storefront test with the seven original advertising packages. Where a script needs an account, its settings are synthetic, so real accounts can behave differently.

## Shared packages

| Package | Purpose | Used by |
| --- | --- | --- |
| [`@ownside/core`](packages/core/README.md) | Cookies, storage, requests, navigation, consent lifecycle and Web Vitals | Every provider |
| [`@ownside/events`](packages/events/README.md) | The event handler `createOwnside`, and a warning when one account is loaded twice | All 72 integrations through `ownside` |
| [`@ownside/widget`](packages/widget/README.md) | Isolated chat windows, modals, tooltips and banners | 16 providers |
| [`@ownside/replay`](packages/replay/README.md) | Session recording in the rrweb event format | 12 providers |
| [`@ownside/analytics-js`](packages/analytics-js/README.md) | The Analytics.js event model | Segment, RudderStack, Hightouch and Customer.io |

The shared packages leave vendor delivery to the provider packages.

## Storefront benchmark

This benchmark covers the seven original advertising packages, not the other 65. With all seven enabled, the product photo appeared **728 ms earlier** on simulated mobile with Ownside. The original tags added 804 ms to Largest Contentful Paint (LCP) over the untagged store. Ownside added 76 ms. The combined Ownside bundle transferred **91% fewer bytes** with gzip compression.

The table shows 75th percentiles from 12 cold visits per setup on a React product page with LinkedIn, X, Meta, Reddit, OpenAI, Pinterest and TikTok. Mobile used 4 Mbps, 100 ms latency and 4× CPU slowdown. Giving the photo a larger share of the connection reduced the LCP difference to 300 ms.

| Profile | Scripts | LCP | INP | CLS | Load | Hydration | JS time | Tags (gzip) |
| --- | --- | --: | --: | --: | --: | --: | --: | --: |
| Mobile | No tags | 1,044 ms | 40 ms | 0 | 1,033 ms | 813 ms | 19 ms | 0.0 kB |
| Mobile | Ownside | 1,120 ms | 40 ms | 0 | 1,112 ms | 997 ms | 59 ms | 37.7 kB |
| Mobile | Original tags | 1,848 ms | 40 ms | 0 | 2,068 ms | 1,459 ms | 196 ms | 426.6 kB |
| Desktop | No tags | 524 ms | 40 ms | <0.001 | 499 ms | 366 ms | 10 ms | 0.0 kB |
| Desktop | Ownside | 560 ms | 40 ms | <0.001 | 531 ms | 452 ms | 30 ms | 37.7 kB |
| Desktop | Original tags | 832 ms | 24 ms | <0.001 | 930 ms | 680 ms | 87 ms | 426.6 kB |
| Mobile, photo prioritized | No tags | 924 ms | 40 ms | 0 | 1,036 ms | 1,044 ms | 21 ms | 0.0 kB |
| Mobile, photo prioritized | Ownside | 960 ms | 40 ms | <0.001 | 1,189 ms | 1,121 ms | 57 ms | 37.7 kB |
| Mobile, photo prioritized | Original tags | 1,260 ms | 48 ms | <0.001 | 2,112 ms | 1,596 ms | 185 ms | 426.6 kB |

Interaction to Next Paint (INP) varied across profiles. The six shopping actions began after hydration and photo paint. Cumulative Layout Shift (CLS) stayed below 0.001 throughout. These lab results compare implementations and delivery strategies on one page. Real stores have different networks, account settings and visitor behavior.

Run `pnpm run bench:report` to recalculate the table from [108 recorded visits](tools/parity/benchmark/f15d030.csv). See the [benchmark guide](tools/parity/benchmark/README.md) for the methodology and outputs.

## Documentation

Edit the MDX pages and navigation in [docs](docs/docs.config.ts). Integration and shared package pages include the matching package README. Keep examples and compatibility notes there so the site and npm guide stay in sync. Run `pnpm run docs:check` to lint links and navigation, generate the website data and verify the offline package bundle. See [the publishing guide](.github/DOCUMENTATION.md) for the Ownside website configuration.

## Development

Use Node 24 and pnpm 11.25.0. If pnpm is missing, run `npm install --global pnpm@11.25.0`.

```sh
pnpm install --frozen-lockfile
pnpm run build
```

The public mirror contains the package source and guides. Use `pnpm check` to verify the public workspace.

## License

[MIT](LICENSE). The license covers the code in this repository. Vendor names and trademarks belong to their owners.
