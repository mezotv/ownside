# @ownside/openai

An experimental, independent implementation of the [ChatGPT Ads Measurement Pixel](https://developers.openai.com/ads/measurement-pixel). Bundle the ESM package with your application. The client posts directly to `https://bzr.openai.com/v1/sdk/events` and loads no remote code or settings.

## Typed client

Initialize in a secure browser context after the visitor grants permission. Creating a client queues an SDK initialization event. Call `pageView()` explicitly.

```ts
import { createOpenAIPixel } from "@ownside/openai";

const pixel = createOpenAIPixel({ pixelId: "px_example" });
pixel.pageView();
pixel.measure(
  "order_created",
  {
    type: "contents",
    amount: 3250,
    currency: "GBP",
    contents: [{ id: "sku-42", quantity: 1 }],
  },
  { event_id: "order-123" }
);
await pixel.flush();
```

Use minor currency units and the same event ID as the corresponding server event. The `Measurement` tuple type maps supported event names to contents, customer action, plan enrollment and custom payloads. For a custom conversion, use `pixel.measure("custom", { type: "custom" }, { custom_event_name: "sample_request" })`. Call `pixel.dispose()` to discard pending events and detach listeners.

## Use the event handler

Import `createOwnside` from `ownside` to manage events, consent and page views across vendors. See the [event handler guide](https://ownside.dev/docs/reference/events).

```ts
import { createOwnside, openai } from "ownside";

const ownside = createOwnside({
  consent: { marketing: "pending", measurement: "pending" },
  vendors: [openai({ pixelId: "YOUR_PIXEL_ID" })],
});
```

ChatGPT Ads takes the standard events only, so it skips custom events. Amounts are converted to the currency's minor unit for you. Do not also create this account with `createOpenAIPixel()`, because its events would count twice. Ownside reports it if you do.

## Existing snippets

Keep the queue stub and remove the remote script loader. Call the installer once. It drains `oaiq.q` or `oaiq.queue` and replaces `window.oaiq`. Omit commands already in the queue.

```ts
import { installOpenAIPixel } from "@ownside/openai";

const oaiq = installOpenAIPixel();
oaiq("init", { pixelId: "px_example" });
oaiq("measureSingle", "px_example", "lead_created", {
  type: "customer_action",
});
await oaiq.flush();
oaiq("consent", false);
oaiq.dispose();
```

`measure` broadcasts to all initialized pixels. `measureSingle` targets just one. A subsequent `init` can update an existing pixel's user data. The installer returns a callable function with methods for each command.

## Data controls

- Consent defaults to granted unless a previous denial is stored. Pass `consent: false` to the typed client or to `installOpenAIPixel` while the visitor has not answered yet: it sends and stores nothing, drops events, and keeps what an earlier visit stored. The installer remembers the pixels from `init` and starts them on `oaiq("consent", true)`. `consent(false)` and a queued `oaiq("consent", false)` are refusals, also without an earlier grant. A refusal persists the preference, deletes the attribution cookies and the session entries `oaiq_cs:<pixel>` and `oaiq_test_session`, and cancels pending work. It also drops denied events and matching data. Withdrawal clears every live OpenAI handle in the document. A grant that the page gives from an abort listener counts as newer than the withdrawal. Regrant each handle explicitly and reapply any user data. Previously delivered events cannot be recalled.
- The SDK strips URL queries and fragments from source and referrer. It still sends paths, event data and browser hints. It can store a browser ID (`__obref`), ad click ID (`__oppref`), shopping ID (`__oppcref`), and consent cookie (`__oaiq_consent`). Local and session storage also retain preferences, visit markers and test-session state.
- Events are batched per pixel and flushed on a timer, explicit flush, page hide or document hiding. A rejected fetch gets one retry after five seconds with the original payload and event IDs. Up to three retries can be pending per pixel. Unload sends skip retries. Revocation or disposal cancels pending retries. A resolved flush does not wait for retries or confirm attribution.

## Inside the ChatGPT app

Pages that open inside the ChatGPT app can talk to the app through an object it adds to the page. Outside the app, none of this runs.

- When the page URL has no `oppref` and you pass none, the client asks the app which ad opened the page. It asks once per page and again after a new grant. It waits up to 250 ms, then stores the answer in `__oppref` for 30 days. The client never asks while consent is denied, and it ignores an answer that arrives after a withdrawal.
- The client offers later conversions with a click ID to the app first. If the app does not accept the whole batch within two seconds, the client sends it to OpenAI directly. Batches with first-visit data, a shopping ID or an event with `opt_out` always go directly.
- If the page closes before the app answers, the client also sends the batch directly. OpenAI can then receive the same event twice, with the same event ID.

The original has a third channel on Android, a message port that the app opens. This client does not support it and sends those events directly.

## Explicit matching

Follow the [OpenAI identifier normalization rules](https://developers.openai.com/ads/measurement-pixel#normalize-identifiers-before-hashing) before computing a digest.

| Field | Preparation |
| --- | --- |
| `email_sha256` | Trim both ends and lowercase the address. |
| `phone_number_sha256` | Keep the country code. Strip whitespace, parentheses, periods and hyphens, then the initial plus sign and leading zeros. Require 8–15 digits. |
| `external_id_sha256` | Trim both ends, retaining case and internal characters. |
| `first_name_sha256`, `last_name_sha256` | Lowercase, remove whitespace and ASCII punctuation, and preserve accents and non-ASCII letters. |

Encode the prepared string in UTF-8, hash it with SHA-256 and supply the 64 lowercase hex digits to `pixel.setUser({ email_sha256: digest })`. The SDK can check the digest format but cannot verify the input. Omit `phone_number_with_plus_sha256` unless OpenAI supplies a specific normalization rule for your integration. Optional location fields are transmitted as supplied. `opt_out` applies to an event and does not revoke consent.

## Optional form matching and event rules

```ts
const form = document.querySelector("form#signup");
if (form) {
  const client = createOpenAIPixel({
    pixelId: "px_example",
    matchingScope: form,
    rules: [
      {
        trigger: "submit",
        selector: "form#signup",
        measurement: ["lead_created", { type: "customer_action" }],
      },
    ],
  });
}
```

Both settings are off by default. Enable them only after permission. When using `installOpenAIPixel`, pass the same options including the target pixel ID, then initialize your pixels. Rules match a click or submit and only measure on the chosen pixel. A submit rule reports the attempt. Use an explicit event to measure a confirmed conversion.

For normal measurement batches, `matchingScope` reads eligible email and telephone fields within the given element at flush time. It sends SHA-256 arrays in `user.fm`, including hashes of the digits and international plus forms for phone numbers. Supply country codes. Automatic matching is skipped on unload, in batches containing an opted-out measurement and while consent is denied. The form needs to remain available through flush. Explicit matching uses `user.in` independently.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin oaiq-web 0.1.106 and include a synthetic account with automatic advanced matching enabled. Other cases simulate accounts with matching disabled. The browser tests intercept all traffic and normalize timestamps, generated IDs and device hints.

The client deliberately sends nothing while consent is denied, including the vendor's anonymous denial diagnostic. It omits page-wide and JavaScript object scanning, remote configuration, the Android message port and detailed error telemetry. Batch retry, storage restrictions and cross-tab timing can differ from the vendor. Test real campaign attribution separately before production use.
