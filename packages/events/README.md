# @ownside/events

`createOwnside` manages consent for all 72 integrations. Of these, 58 accept events and 53 accept custom events. Call `track()` once to send a validated event to each eligible vendor. The [integration directory](https://ownside.dev/docs/integrations) lists what each vendor accepts.

When you call `track()`, Ownside validates the name and fields, copies the data, then checks each vendor’s consent and event support. Eligible vendors receive their own event name and payload. Each vendor has a separate result, so a missing conversion ID or a rejected call leaves the others free to send.

## Start

Install `ownside` to get the event handler and all vendor integrations.

```sh
npm install ownside
```

Create one handler in a browser module and import it where you need it.

```ts title="src/ownside.ts"
import {
  createOwnside,
  event,
  googleAnalytics,
  linkedin,
  meta,
  openai,
  posthog,
} from "ownside";

export const ownside = createOwnside({
  consent: { marketing: "pending", measurement: "pending" },
  events: {
    demo_booked: event(
      { plan: ["free", "pro"], seats: "number?" },
      { shareWith: ["meta"] }
    ),
    report_exported: event({ format: ["pdf", "csv"] }),
  },
  vendors: [
    meta({ pixelId: "123456789" }),
    linkedin({ conversions: { purchase: 42 }, partnerId: "1234567" }),
    openai({ pixelId: "px_123" }),
    googleAnalytics({ measurementId: "G-XXXXXXXXXX" }),
    posthog({ token: "phc_123" }),
  ],
});
```

```ts
ownside.consent({ marketing: "denied", measurement: "granted" });

ownside.track("purchase", {
  currency: "GBP",
  items: [{ id: "sku-1", price: 16.25, quantity: 2 }],
  order_id: "order-9",
  value: 32.5,
});
ownside.track("demo_booked", { plan: "pro" });
```

Remove other loaders of the same accounts first. Ownside warns about duplicate handlers. The standalone clients for Meta, LinkedIn, OpenAI, Google Tag and PostHog also participate in this check.

## Load after the first paint

Vendor clients compete with your largest image for bandwidth. `createDeferredOwnside` keeps them out of the initial bundle. It queues calls in memory and downloads the real handler once the page has loaded and is idle. The visitor's first tap or key press, or switching to another tab, starts the download sooner.

Put the vendors in their own file. Importing that file elsewhere can move them back into the initial bundle.

```ts title="vendors.ts"
import { createOwnside, meta, posthog } from "ownside";
import type { ConsentChoices } from "ownside/deferred";

export default (consent: ConsentChoices) =>
  createOwnside({
    consent,
    vendors: [meta({ pixelId: "123456789" }), posthog({ token: "phc_123" })],
  });
```

```ts title="ownside.ts"
import { createDeferredOwnside } from "ownside/deferred";

export const ownside = createDeferredOwnside({
  consent: { marketing: "pending", measurement: "pending" },
  load: () => import("./vendors"),
});

ownside.track("sign_up");
ownside.consent({ marketing: "denied", measurement: "granted" });
```

With `@ownside/events`, import from `@ownside/events/deferred`. `track()` takes the same events and returns only the event ID. For outcomes per vendor or `status()`, call `await ownside.ready()`, which loads the handler at once.

- **Visits that end early are not counted.** A visitor who leaves before the download finishes sends no page view, and waiting events are lost. Before you track a purchase, await `ready()`, check that it returned a handler and call `track()` on it.
- **Consent still comes first.** Nothing downloads while both purposes are pending. A vendor that is refused before the download never starts. A saved refusal still downloads the handler, so that it can erase what an earlier visit stored.
- **Events use the time and page of the replay,** not of the call. At most 100 calls wait. Set `whilePending: "drop"` here as well as in `createOwnside` to keep nothing in memory before a grant.
- **Load the handler directly if a vendor changes the page,** such as an A/B test.
- **Check that your framework does not preload the vendor file.** For Nuxt, see the [quickstart](https://ownside.dev/docs/frameworks/nuxt/quickstart).

## Vendors

The [directory](https://ownside.dev/docs/integrations) lists all 72 functions, their consent purposes and their support for standard events, custom events and pages. Open a vendor’s guide for the options and the exact mapping. The five in the example use these settings.

| Vendor | Purpose | Custom events |
| --- | --- | --- |
| `meta({ pixelId })` | marketing | With `shareWith: ["meta"]` |
| `linkedin({ partnerId, conversions })` | marketing | No |
| `openai({ pixelId })` | marketing | No |
| `googleAnalytics({ measurementId })` | measurement | Yes |
| `posthog({ token, apiHost? })` | measurement | Yes |

For an optional vendor, write `condition && vendor()`. Its result is then optional in the types too. For additional integrations, pass the standalone client’s options except `consent`. Use the package slug in receipts and `shareWith`, for example `"vercel-analytics"` or `"amazon-ads"`. Google Analytics uses `"google-analytics"`.

A grant starts the client, including any built-in activity such as Web Vitals, session recording, company lookup, forms or chat. Review the client guide and the destinations in any tag manager first. Use the standalone client if you need finer control.

### Example with Vercel and TikTok

```ts
import {
  createOwnside,
  event,
  tiktok,
  vercelAnalytics,
  vercelSpeedInsights,
} from "ownside";

const site = createOwnside({
  consent: { measurement: "pending", marketing: "pending" },
  events: {
    demo_booked: event({ plan: ["free", "pro"] }, { shareWith: ["tiktok"] }),
  },
  vendors: [
    vercelAnalytics(),
    vercelSpeedInsights(),
    tiktok({ pixelId: "YOURPIXELID" }),
  ],
});

const result = site.track("demo_booked", { plan: "pro" });
console.log(result.vendors["vercel-analytics"].status); // queued
console.log(result.vendors["vercel-speed-insights"].status); // skipped

// Apply the visitor’s actual choices when they arrive.
site.consent({ measurement: "granted", marketing: "denied" });
```

Web Analytics sends the waiting event. Speed Insights begins measuring Web Vitals. TikTok discards its copy. Omitting `shareWith` would keep the event out of TikTok’s queue even if marketing consent arrived later.

## Real user monitoring and Core Web Vitals

Use `capture` to measure how pages perform for visitors. One handler measures Web Vitals once and shares the readings with compatible clients. Each client keeps its own reporting schedule. Leave out `capture` to keep the existing page views and each vendor’s default behavior.

```ts
import {
  cloudflareWebAnalytics,
  createOwnside,
  posthog,
  sentry,
  vercelSpeedInsights,
} from "ownside";

const site = createOwnside({
  consent: { marketing: "pending", measurement: "pending" },
  capture: {
    webVitals: true,
    pageViews: true,
    errors: true,
    longTasks: true,
    network: true,
    resources: true,
    sampleRate: 0.1,
    onEvent(event) {
      if (event.name === "web_vitals") {
        console.log(event.data.metric, event.data.value, event.data.rating);
      }
    },
  },
  vendors: [
    vercelSpeedInsights(),
    posthog({ token: "phc_123" }),
    sentry({ dsn: "https://public@sentry.test/1" }),
    cloudflareWebAnalytics({ token: "YOUR_SITE_TOKEN" }),
  ],
});

// Call this only after the visitor grants measurement consent.
site.consent({ measurement: "granted" });
```

Shared capture starts after **measurement** consent. Nothing waits in the event queue. Withdrawal or `dispose()` stops observation and discards unsent summaries. A late grant can miss load metrics. If consent is already granted at startup, Ownside can use the browser’s buffered vitals for that page.

`sampleRate` defaults to 1. The example selects about 10% of handlers, once per handler, across consent changes. The rate applies to shared RUM events. Page views, `track()`, native error monitoring and other independent SDK features keep their own settings. A vendor can sample further. Set `webVitals: false` to switch off vitals in the eight integrated clients. Omitting the flag keeps their defaults.

### Automatic events

The optional `onEvent` callback receives a typed `RumEvent` with `name` and `data`. Ownside reserves these names. Do not declare them with `event()` or call `track()` for them.

| Option | Event | Data |
| --- | --- | --- |
| `webVitals` | `web_vitals` | `metric`, `value`, `delta` since the last report and `rating` |
| `errors` | `runtime_error` | Counts of uncaught `errors` and unhandled promise `rejections` |
| `longTasks` | `long_task` | Count, total duration and longest task |
| `network` | `network_request` | Fetch and XMLHttpRequest counts and durations |
| `resources` | `resource_load` | Counts and durations of other resources, such as images and scripts |
| `pageViews: true` | `page_leave` | `duration_ms` since observation began, the last view or the tab became visible |

Core Web Vitals cover loading (LCP), responsiveness (INP) and layout stability (CLS). Ownside also reports first contentful paint (FCP) and time to first byte (TTFB). CLS is a unitless score. The other values are milliseconds. Browsers only report metrics they support. For example, a page without an interaction can have no INP.

Timing summaries use `count`, `duration_ms` and `max_ms`. Ownside reads the browser’s performance entries. Counts can include SDK requests. It sends nonempty summaries at a handler page change or when the page is hidden, so a report never triggers an immediate report about itself. Hiding and then leaving the page produces one summary. Returning to the tab starts a new interval.

Automatic page views remain on by default. Set `capture.pageViews: true` to include the leave event. Set it to `false` to call `page()` yourself. An explicit `pages: "manual"` always takes precedence for views.

### Where measurements go

| Destination | Web Vitals | Other shared events |
| --- | --- | --- |
| Vercel Speed Insights, Cloudflare Web Analytics | Native metrics and beacons | None |
| PostHog | Native `$web_vitals` without TTFB or element attribution | `$pageleave` and named summaries |
| Sentry | Native tracing when configured, otherwise metric distributions | Timing distributions and counts. Sentry handles exceptions itself. |
| Amplitude, Databuddy, Rybbit | Native Web Vitals reports | Named summaries |
| Lucky Orange | Native metrics when recording | None |
| Google Analytics 4, Mixpanel, Vercel Web Analytics | Named `web_vitals` events | Named summaries |

Other adapters, including marketing vendors, receive no shared RUM events. The callback and shared summaries contain no URLs, exception text, stacks, request bodies or DOM nodes. Individual SDKs can still attach page context, collect errors or include attribution such as element selectors and resource URLs. Review each [integration guide](https://ownside.dev/docs/integrations) before enabling it.

## Events

Google Analytics 4 and PostHog keep the five standard names. Google Analytics maps `order_id` to `transaction_id`. The following table shows the other three mappings in the first example. LinkedIn and X require a conversion ID or code for each event you want to count.

| Event | Data | Meta | LinkedIn | OpenAI |
| --- | --- | --- | --- | --- |
| `purchase` | `value`, `currency`, `items`, `order_id` | `Purchase` | `conversions.purchase` | `order_created` |
| `add_to_cart` | `value`, `currency`, `items` | `AddToCart` | `conversions.add_to_cart` | `items_added` |
| `begin_checkout` | `value`, `currency`, `items` | `InitiateCheckout` | `conversions.begin_checkout` | `checkout_started` |
| `generate_lead` | `value` and `currency`, or neither | `Lead` | `conversions.generate_lead` | `lead_created` |
| `sign_up` | `method`, optional | `CompleteRegistration` | `conversions.sign_up` | `registration_completed` |

Clients with flat event properties omit the nested `items` list. Some clients, including Hotjar and Clarity, accept only an event name. A handoff confirms the call, without guaranteeing that every property is supported.

An item has an `id` and can have a `name`, `price` and `quantity`. Pass amounts in whole currency units, such as `32.5`.

Declare a custom event with `event()`. A field is `"string"`, `"number"`, `"boolean"` or a list of allowed texts. Add `?` for an optional field, or write `{ optional: ["free", "pro"] }` for an optional list. Custom events go to the listed measurement vendors that accept them. A marketing vendor gets one only if `shareWith` names it. Undeclared fields are removed and reported.

Names start with a lowercase letter and use up to 40 lowercase letters, digits and underscores. Some names are reserved, because Google Analytics reads them as settings or Ownside uses them for automatic measurements.

## Results

`track()` never throws. It returns the event's `id` and what happened for each vendor.

| Status | Meaning |
| --- | --- |
| `handed_off` | The vendor's client took the event. This does not confirm delivery. |
| `queued` | The event waits in memory for consent. |
| `skipped` | It does not apply. `reason` says why, for example `consent_denied`, `unsupported_event` or `not_shared`. |
| `failed` | It is wrong or the vendor rejected it. `code`, `message` and `field` say why. |

Pass your own ID as `track(name, data, { id })` and send the same ID from your server, so that Meta, LinkedIn and OpenAI count the event once. Use each ID for one event. Google Analytics recognizes only a repeated purchase, by its `order_id`. PostHog needs a UUID as the ID and also the same event name, timestamp and `distinct_id`, so send an event there from one side only.

`onIssue` receives each distinct problem once, 100 at most. A client can reject a call asynchronously. In that case the original receipt stays `handed_off` and `onIssue` reports `send_failed` later. Without a callback, problems are logged to the console. Problems and results have the names of fields, never their values.

```ts
const { vendors } = ownside.track("sign_up", { method: "email" });
if (vendors.meta.status === "failed") {
  console.error(vendors.meta.message);
}
```

`status()` tells whether each vendor is `running`, `waiting`, `denied`, `failed`, `unavailable` on a server, or `disposed`. `dispose()` stops all of them. Call it on a hot reload.

## Consent

- **Nothing starts without a grant.** Each vendor follows one purpose. Pass the saved choice at creation, or `"pending"` until the visitor chooses, and call `consent()` with `"granted"` or `"denied"` when they do. To pause collection when the source becomes unavailable, pass both purposes to `consent()` and set the unresolved one to `"pending"`. This stops its active vendors without requesting erasure. Use `whilePending: "drop"` to skip new events while the choice is unknown.
- **Events wait in memory while a choice is pending.** A grant sends them in order, once, after the page view. A refusal deletes them and blocks new events until a grant, even if the choice returns to pending. Nothing is stored in the browser, so leaving the page also deletes them. Up to 100 events wait for each vendor, 50 for PostHog and 15 for Google Analytics. Set `whilePending: "drop"` to keep none.
- **A refusal counts at once.** Ownside clears its queue, asks each client to withdraw consent and disposes of it. Storage cleanup depends on the client. Google Analytics cookies stay.
- **Google Analytics and PostHog filter addresses.** Without marketing consent, Google Analytics gets page addresses with only the site, path and UTM tags. PostHog always gets them in that form, and Ownside removes click IDs that an earlier PostHog setup stored. Other clients may send full URLs, queries and referrers. Check their guides before enabling them.
- **Google Analytics and PostHog requests** carry only the origin of your site in the `Referer` header.

## Page views

For integrations marked **Pages**, Ownside reports the first page and each change of the path, one second after the change so that the title can follow. Set `pages: "manual"` to call `page()` yourself. A page view never waits for consent. After a grant, only the current page counts. Manual mode controls calls made by the handler. Clients that always count the first page or observe navigation can still do so.

On a restore from the back-forward cache, the handler sends a page view only to Meta.

## Known limits

- **Time and page of waiting events.** PostHog gets the original time and page, and Google Analytics gets the page only. Other clients receive the event when consent is granted and use their current page context.
- **Late choices.** After more than 30 minutes without a choice, waiting PostHog events can fall into their own session. If a visitor chooses only after a route change and no event waited from the landing page, PostHog and Google Analytics do not see its UTM tags.
- **Quick exits.** Closing the page before a choice, or within a second of a route change and a grant, loses waiting events. A page that is left within a second of a route change is not counted.
- **Earlier PostHog setups.** A refusal does not find data that an earlier setup stored under its own `persistence_name`. It also clears the notes about seen surveys of every PostHog project on the site, because these do not name their project.
- **Addresses.** A click ID inside a path, or alone in a UTM tag, cannot be recognized. Firefox before version 133 can send the full address in the `Referer` header while a page closes, if your site's policy allows it.
- **PostHog** drops events from automated browsers and more than 100 events in one burst. Ownside reports this as `send_failed`.
- **Google Analytics** takes 20 events in one burst, then 5 per second, and 5000 per day. Ownside reports a dropped event as `send_failed`.
- **Scope.** Use one account per vendor. The handler has no shared identification API or confirmation of delivery. Configure downstream destinations and consent rules in each tag manager separately.

## Developer tools

Set `globalThis[Symbol.for("@ownside/devtools")]` to a function to follow what happens: choices, page views, events, results and problems, in order. Records have the names of fields, never their values. Without that function no record is built. The format can still change.

The entries `/vendor`, `/accounts`, `/addresses` and `/names` serve the vendor packages of Ownside. They can change in any version.
