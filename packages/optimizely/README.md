# @ownside/optimizely

An experimental, independent implementation of the [Optimizely Web Experimentation snippet](https://docs.developers.optimizely.com/web-experimentation/docs/javascript-api). Bundle the ESM package with your application and pass it a project ID, or the published project as data. The client decides campaigns, changes the page and sends results to `https://logx.optimizely.com/v1/events`. It runs no remote code.

## Use the event handler

Import `optimizely` from `ownside` and add `optimizely(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. All five standard events keep their names. For custom events, include `shareWith: ["optimizely"]` in the declaration.

Use the event names configured in your project. The client receives scalar fields as tags.

## Start with a project ID

```ts
import { installOptimizely } from "@ownside/optimizely";

const client = installOptimizely({ projectId: "1000000002" });
```

The client downloads `https://cdn.optimizely.com/js/<projectId>.js` as text, reads the project in it and runs nothing from it. It therefore follows each publish. The download starts after consent, and commands wait in the queue until it ends. Changes appear later than with bundled data, so pass `project` where flicker matters. If the download fails or cannot be read, the client logs a warning and stays off. Call `client.consent(true)` to try again.

A Content Security Policy has to allow `cdn.optimizely.com` in `connect-src`.

Values in a downloaded project cannot run code either:

- HTML of `append` and `html` changes loses scripts, event handlers, `javascript:` addresses, `srcdoc`, `<noscript>`, `<base>`, `<embed>`, `<object>` and `<meta http-equiv>`. The rest is inserted as it is.
- A change of `href` to an address that would run code is refused, and the campaign logs the error.
- Changes of a `<base>` or `<script>` that the page already has are refused in the same way, except for classes and styles. A new base address would move every later relative script, and text in an empty script would run.

A project that you pass as `project` is part of your application, so its HTML and the addresses in it are used unchanged, as in the original. Redirects are the exception: they open only `http:` and `https:` addresses in every project.

If the snippet was published for manual activation, the client waits for the `activate` command too. The `activation` option overrides this.

## Typed client

```ts
import { createOptimizely } from "@ownside/optimizely";
import type { Project } from "@ownside/optimizely";

const project: Project = {
  accountId: "1000000001",
  projectId: "1000000002",
  revision: "7",
  views: [{ id: "2001", apiName: "all_pages", activationType: "immediate" }],
  layers: [
    {
      id: "3001",
      policy: "single_experiment",
      viewIds: ["2001"],
      experiments: [
        {
          id: "4001",
          audienceIds: null,
          variations: [{ id: "5001", name: "Original", actions: [] }],
          weightDistributions: [{ entityId: "5001", endOfRange: 10_000 }],
        },
      ],
    },
  ],
  events: [{ id: "6001", apiName: "signup", eventType: "custom" }],
};

const optimizely = createOptimizely({ project, consent: false });
optimizely.consent(true);
optimizely.track("signup", { tags: { revenue: 1250, plan: "gold" } });
optimizely.get("state")?.getVariationMap();
await optimizely.flush();
```

`revenue` is in cents. Other methods are `activate`, `attributes`, `hold`, `on`, `optOut`, `page`, `push`, `send` and `tags`. `flush()` sends what waits and ends when those requests end. It does not wait for changes whose elements have not appeared. `dispose()` removes listeners, timers and observers. Changes already applied to the page stay.

## Published code

Optimizely publishes some values as JavaScript. With `projectId`, the `code` option replaces each one with a function in your own code:

```ts
installOptimizely({
  projectId: "1000000002",
  code: ({ id, member }) =>
    id === "7001" && member === "value" ? showBanner : undefined,
});
```

`id` is the nearest item that has an ID, `member` names the value, and `source` is the published text, which you can compare to notice changes. Published functions of changes receive jQuery as `$`. Your functions do not.

An item whose code has no function is left out with a warning in the console. A campaign is left out completely if any of its changes is missing, because it would distort its own results. This also applies to pages and tags.

| Member | Function |
| --- | --- |
| `projectJS` | Runs once, before the first page is checked. |
| `activationCode` of a page | A callback or a polled condition, depending on the page's activation type. |
| `value` of a `custom_code` change | Applies the change. |
| `value` of a `custom_code` page condition | Returns whether the condition holds. |
| `locator` of a tag | Returns the value of the tag. |
| `plugins` | Run with `get` and `push`, before queued commands. |

To bundle the project instead, copy the JSON object that starts with `{"accountId":` from the snippet, put functions in place of its code, and pass it as `project`. Update it when you publish.

A change that has a `src` address is skipped and logged, because the address holds code.

## Existing snippets

Keep `window.optimizely = window.optimizely || []` and remove the snippet's script tag. Call the installer once. It runs the queued commands and replaces the array with the public API.

```ts
import { installOptimizely } from "@ownside/optimizely";

const client = installOptimizely({ project, activation: "manual" });
client.push({ type: "activate" });
client.dispose();
```

Both command forms work: `{ type: "event", eventName: "signup" }` and `["trackEvent", "signup"]`. `optimizely.get()` returns the `behavior`, `data`, `event_emitter`, `state`, `utils`, `visitor` and `visitor_id` modules, and modules that the page registers as `custom/…`.

| Option | Use |
| --- | --- |
| `activation` | The default is `"automatic"`, or the setting of the downloaded snippet. `"automatic"` starts at once, or with `sharedStorage` and `waitForOriginSync` after the shared data has arrived or one second has passed. `"manual"` waits for the `activate` command. |
| `code` | Functions that replace the code in a downloaded project. |
| `consent` | `false` keeps the client off until `client.consent(true)`. It deletes nothing. |
| `geography` | The visitor's location and IP address, or a function that loads them. Location audiences and IP exclusion rules need it. |
| `performance` | `false` stops the reports about the client itself, which go to `rum.optimizely.com`. |
| `plugins` | Your own functions, which run with `get` and `push` before queued commands. |
| `project` | The published project as data. No download takes place. |
| `projectId` | The project to download, if `project` is not set. |
| `segments` | The visitor's Optimizely Data Platform segments, or a function that loads them. |
| `sharedStorage` | `true` shares visitor data between origins. |
| `snippetUrl` | The address of the snippet, for the download and the performance report. |

## Data and consent

- Consent defaults to granted. While it is denied, nothing is downloaded, stored or sent, and commands stay in the queue. The option `consent: false` means that the answer is not known yet, so it deletes nothing. When consent arrives, events from before it are dropped and the other commands run.
- `consent(false)` stops the client, cancels requests, deletes the visitor cookies and the `optimizely_data` entries of this and earlier visits, also if consent was never granted on this page, and puts an array back in `window.optimizely`. The `optimizelyOptOut` cookie stays, because it records a refusal. Delivered events cannot be recalled. Consent can end at any moment, also in a listener or plugin: the work in progress stops, and tools that the page has saved do nothing from then on.
- Consent applies to one tab. Another open tab continues and can store identifiers again, so call `consent(false)` in each tab.
- `optOut` and links with `optimizely_opt_out=true` store the `optimizelyOptOut` cookie. Only `optOut(false)` removes it. As in the original, a running page continues and the choice applies from the next page. Use `consent(false)` to stop at once.
- The client stores `optimizelyEndUserId` and session cookies. Local storage keeps the profile, decisions, recent behavior and undelivered events. An undelivered event is retried on later pages, and only ever sent to the endpoint above.
- Contextual bandit experiments send visitor attributes to `prediction.cmab.optimizely.com` with a synchronous request, as the original does, so that the variation is known before the page paints.
- `sharedStorage` opens a hidden frame on `a<account>.cdn.optimizely.com`. That page belongs to Optimizely and runs its own code in its own origin. It is off by default. The original always opens it. `consent(false)` closes the frame but cannot delete what the page has stored in its own origin. After a new grant the visitor can therefore get the earlier ID back.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin client 0.265.0 and replace its project with synthetic data. The browser tests intercept all traffic and normalize IDs, times, device values and performance timings.

Known differences:

- The pinned snippet is configured for manual activation, so `activation: "automatic"` has not been compared with the original.
- The visual editor, preview mode and their tokens load remote code and are not available. `loadEmbeddedEditor` logs a warning, and `optimizely_token` is ignored.
- Code published in a project has to be replaced by functions. Plugins receive `get` and `push` only, not the original's internal plugin manager. `get("jquery")` returns nothing.
- Optimizely Data Platform is not included. It uses a second script, the Unified Snippet (`cdn.optimizely.com/snippets/snp_…/runtime.js`), which also seems to collect events. That script is not in the references, so nothing it sends is reproduced. The `segments` option lets audiences use segments that you supply. It handles conditions of the type `third_party_dimension` with the match `qualified`. The pinned snippet has no matcher for them, so this has not been compared. Segments are not stored.
- `optimizely_x` and `optimizely_x_audiences` have no effect. The pinned build ignores them too, because its project does not allow forced parameters. If a downloaded project allows them, the client logs a warning and still ignores them. `optimizely_force_tracking` matters only together with them or with preview, so it has no effect either.
- Performance reports omit user timings and the download timings of the snippet.
- A link with `optimizely_opt_out=false` only shows the visitor's current choice. In the original it takes back an earlier refusal, and anyone can write such a link.
- Redirects to other addresses than `http:` and `https:` are refused. The original opens them, also when they run code.
- Snippets longer than 20 MB are not read.
- Traffic exclusion supports user-agent text and IPv4 networks.
- The raw stored events in `get("visitor").events` and the text of log messages differ. Use `get("behavior")` to query events.
- Location data comes from the `geography` option, because Optimizely delivers it as a script.
