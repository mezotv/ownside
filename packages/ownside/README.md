# [Ownside](https://ownside.dev)

**Third-party integrations. First-party code.**

Ownside ships advertising, analytics, chat and marketing integrations as versioned browser modules. Your app bundles the code. Events still travel to the vendors you enable.

```sh
npm install ownside
```

Using Nuxt? Follow the [Nuxt quickstart](https://ownside.dev/docs/frameworks/nuxt/quickstart) to load vendors after consent with `ownside/nuxt` and prevent early prefetching with `ownside/nuxt/config`. Both come with `ownside`.

## One handler for your vendors

`createOwnside` manages consent for all 72 integrations. Of these, 58 accept events and 53 accept custom events. Call `track()` once to send a validated event to each eligible vendor. The [integration directory](https://ownside.dev/docs/integrations) lists what each vendor accepts. Set `capture: { webVitals: true }` to share Core Web Vitals across compatible providers after measurement consent.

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

The [event handler guide](https://ownside.dev/docs/reference/events) lists the events, custom events, results and known limits.

## One client for one vendor

Use the standalone client for vendor-specific APIs such as identification, chat controls and advanced configuration. Run each account through one of the two, so that events do not count twice. Each integration has its own entry point, named after its package. For example, `ownside/meta` has every export of `@ownside/meta`. Client names follow one rule. `createX` starts a typed client and `installX` takes over a vendor's existing snippet, so `createMetaPixel` pairs with `installMetaPixel`.

```ts
import { createMetaPixel } from "ownside/meta";

const pixel = createMetaPixel({ pixelId: "123456789", consent: "revoke" });

// Run these calls after the visitor grants permission.
pixel.consent("grant");
pixel.pageView();
```

Installing `ownside` brings in all 72 integrations. To install just Meta Pixel, use `npm install @ownside/meta` and import `{ createMetaPixel }` from `"@ownside/meta"`.

When migrating, remove the original script loader to avoid counting events twice. Check the [integration guides](https://ownside.dev/docs/integrations) for consent, storage and compatibility details. The integrations are experimental and have yet to be tested with live vendor accounts.

For offline documentation, open `node_modules/ownside/AGENTS.md` and follow the links to the Markdown guides bundled with your installed version.
