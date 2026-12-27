# @ownside/dynamic-yield

An experimental, independent implementation of the [Dynamic Yield](https://www.dynamicyield.com/) web scripts. Bundle the ESM package with your application. It chooses experiences, shows campaigns and recommendations, and reports what visitors do with them. It loads no remote code.

## Use the event handler

Import `dynamicYield` from `ownside` and add `dynamicYield(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent. All five standard events keep their names. The handler forwards page views. For custom events, include `shareWith: ["dynamic-yield"]` in the declaration.

## Typed client

```ts
import { createDynamicYield } from "@ownside/dynamic-yield";

const personalization = createDynamicYield({
  sectionId: 8772232,
  data: campaigns,
  context: { type: "PRODUCT", data: ["sku-1"] },
  consent: false,
});

personalization.consent(true);
personalization.track("Add to Cart", {
  dyType: "add-to-cart-v1",
  value: 24,
  currency: "EUR",
  productId: "sku-1",
  quantity: 1,
});
const products = await personalization.recommend(70, {
  maxProducts: 4,
});
await personalization.flush();
```

`data` holds the published campaigns of a section, in the form that `api_dynamic.js` gives to `window.DYExps`. That file is a script of your account, so this package does not fetch it. Without it only events, the visitor's state and the server API work.

The client also has `activities`, `affinities`, `api`, `context`, `identify`, `on`, `page`, `products` and `tools`. `api` takes every command of `DY.API`. `tools` holds the functions of `window.DYO`, such as `chooseVariation` and `smartObject`. It is `undefined` while the tag is off.

`flush()` sends what waits and resolves when all requests have ended. `dispose()` stops requests and removes listeners, observers, timers, styles and popups. Content already placed in the page stays.

## Existing snippets

Keep the inline code that sets `window.DY`, serve the account's `DYExps` data yourself, and remove the `api_dynamic.js` and `api_static.js` script tags. Call the installer once. It runs the commands queued in `DY.API.actions` and offers `DY.API`, `DY.ServerUtil`, `window.DYO`, `window.$dy` and `window.DYJSON`.

```ts
import { installDynamicYield } from "@ownside/dynamic-yield";

window.DY = {
  ...window.DY,
  recommendationContext: { type: "HOMEPAGE" },
  userActiveConsent: { accepted: true },
};
const client = installDynamicYield({ sectionId: 8772232 });
```

| Option | Use |
| --- | --- |
| `consent` | `false` means that consent is not granted yet: nothing is stored, sent or deleted until `consent(true)`. |
| `context` | The page type, unless the page sets `DY.recommendationContext`. |
| `data` | The campaign data. `installDynamicYield` reads `window.DYExps` by default. |
| `nonce` | The nonce for style elements. |
| `optInKey` | The account's key for message opt-in and opt-out requests. |
| `region` | `us` or `eu`. |
| `sectionId` | The site id, if the data does not name it. |
| `evaluate` | Answers the JavaScript evaluators of the account. |
| `onCampaignScript` | Receives scripts of campaigns, variations and widgets. |
| `onFindifyScript` | Receives the address of the account's Findify script. |
| `onError` | Receives problems that the original writes to its log. |
| `beforeSmartExecution` and the other lifecycle hooks | Same arguments as `DYExps.hooks`. |

### Account JavaScript

Accounts can write JavaScript for evaluators, variations, goals and widget templates. This package never runs it. `evaluate` receives the `code` and `id` of an evaluator and returns its value, or a promise for it. `onCampaignScript` receives the `code` or `source` of a script with its `campaignId`, `experienceId`, `variationId` and `element`. Without `evaluate`, evaluator conditions do not match.

```ts
installDynamicYield({
  evaluate: ({ id }) => (id === "9000" ? cart.total : undefined),
  onCampaignScript({ campaignId, element }) {
    if (campaignId === 500 && element) {
      startCarousel(element);
    }
  },
});
```

### Functions for variation code

Code that you move out of a variation can keep its calls to the script:

- **Choices:** `chooseVariation`, `smartObject`, `smartContainer`, `dynamicContent`, `isInAudience` and the other public functions of `DYO`.
- **Page:** `DOM`, `CoreUtils`, `waitForElement`, `waitForElementAsync` and `Overlay.closeAll`.
- **Storage:** `CookiesAPI` and `StorageUtils`.
- **Text:** `StringUtils`, `URLUtils`, `dyhash`, `generateHash`, `DYID`, `Memoize`, `userAgent` and `DYJSON`.
- **State:** `ActiveConsent`, `Consent`, `Conditions.match`, `Conditions.asyncMatch`, `Conditions.matchItem`, `pubSub`, `UserUtils.getDyid`, `section`, `sectionConfig`, `sectionFeatures`, `isFeatureEnabled`, `oexps`, `otags` and `hosts`.
- **Sliders:** `renderSmartCarousel` and `renderSmartTagSlider`, in `$dy` and in `DY`.

`CoreUtils.safeEval` answers through `evaluate`. `DOM.loadScriptWithUrl` and the scripts in `DOM.appendNodesWithScripts` go to `onCampaignScript` with `campaignId` and `experienceId` set to 0. After `consent(false)` or `dispose()`, saved references to these functions write no cookies or storage.

### Shopping Muse

If the site data has a Shopping Muse campaign, a click on a `<dy-chat>` element opens the chat of the first matching rule. The chat is part of this package, so `shopping-muse-chat.iife.js` is not loaded. The conversation itself comes from Dynamic Yield's server. `?dyPreview=<campaign id>` opens the chat when the page loads.

### Findify

When the account has turned on Findify, page views, carts and purchases go to `api.findify.io`, in the same form as Findify's public library sends them. Findify keeps a visitor ID and a session ID in local storage. If the page has its own `window.FindifyAnalytics`, that is used instead.

The search box and the result page are drawn by a script that Findify builds for each account. To use them, load that script yourself. Events then wait for its `FindifyAnalytics`, and `DYO.Findify.renderSearch` and `renderAutoComplete` wait for its `findifyCreateFeature`.

```ts
installDynamicYield({
  onFindifyScript(address) {
    const script = document.createElement("script");
    script.src = address;
    document.head.append(script);
  },
});
```

## Features

- **Campaigns:** embedded content, iframes, images, lists, sliders, overlays, notifications, bars, scripts and multi-touch campaigns, with priorities, frequency, page events, delays and flicker control.
- **Decisions:** weighted, server-side, affinity and on-demand choices, stickiness, control groups and attribution.
- **Targeting:** the address, page type, products, cart, weather, location, time, device, traffic source, audiences and custom evaluators.
- **Recommendations:** widgets, strategies, registered elements, and view and click reports.
- **Shopping Muse:** the chat with suggestions, typed questions, product galleries, similar products, "complete the look", search by picture with a crop tool, quick view, support links, both layouts and the small-screen view.
- **Findify:** page views, carts and purchases.
- **Collection:** page views, events, identity, impressions, clicks, units, affinities, activities and product interest.
- **Single-page sites:** `DY.API("spa")`, `DY.API("context")`, `SPA_FLOW` and context rules.

## Data and consent

- `consent` defaults to granted. The option `consent: false` means "not granted yet": nothing is sent, stored or deleted, so a returning visitor keeps their ID if they agree later.
- `consent(false)` is a denial. It stops the tag and deletes what Dynamic Yield and Findify keep in this browser, also if consent was never granted on this page or the client has been disposed. `dispose()` alone keeps the entries. Entries that variation code made with `StorageUtils` are deleted too. Cookies made with `CookiesAPI` stay, unless their name starts with `_dy`. Delivered events cannot be recalled.
- Without consent, commands about the visitor are dropped: events, `identify`, page views, reports, and the members of a page context other than `type`, `data` and `lng`. Commands about the page, such as `context`, `spa` and `sub`, wait for a grant.
- Popups, notifications and styles are removed after a denial. Content already embedded in the page stays, because the page may have changed around it. Reload the page to get the original content back.
- Dynamic Yield's own `DY.userActiveConsent = { accepted }` works only if the account has turned on `ACTIVE_CONSENT`. In other accounts `{ accepted: false }` does nothing, in the original as well, and events are still sent. Call `consent(false)` there.
- With `ACTIVE_CONSENT` and `accepted: false`, the script still asks the server for its state and tells it about the choice. Use `consent(false)` when nothing may leave the browser.
- `_dyid`, `_dyid_server` and `_dyjsession` are cookies. Other entries whose names start with `_dy` are in local or session storage.
- `plainTextEmail` in a message opt-in or opt-out event is reported as a SHA-256 hash, but the opt-in request itself carries the address, as in the original. Phone numbers that identify a visitor are hashed. All other event properties are sent as you give them, so hash other personal data yourself.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin script version 2.107.0. The browser tests intercept all traffic, use a synthetic section, and normalize IDs, times and the order of fields. The weather, product interest and evaluator data in these cases is synthetic and follows what the script reads.

Not included:

- The admin preview, the preview of visual edits and the debugger bubble. Each one is a separate remote script for people who edit the site. Visual edits run only in the admin preview in the original as well.
- Findify's search box and result page. `findifyCreateFeature` is defined by a script whose address is part of the account's settings, so it could not be obtained without a customer account. The address is not in Dynamic Yield's public scripts. `cdn.dynamicyield.com/findify/findify.js` answers 403. Findify's public npm packages (`analytics`, `agent`, `sdk`, `bundle`, `react-components`) do not contain the function, and a web search found no documentation of it.
- The test mode of Shopping Muse, which shows the vendor's demo pictures.
- The separate script version for `SPA_FLOW`. The original loads it only if `DYO.isSpaFlow` is set, and no publicly available script sets that flag. The behavior of this version with the feature turned on is included.
- These parts of `window.DYO`, and the globals `DYWork` and `contextManager`, which account code has no need for:
  - **Staff tools:** `preview`, `debuggerUtils`, `debuggerEnabledFor`, `optionalDebuggerFor` and `support` serve the admin preview and the debugger, which are separate remote scripts.
  - **Vendor logs and timing:** `Logger`, the `log` functions, `PerformanceData`, `SectionIntegrity`, `CoreUtils.getTimeFrom…`, and times such as `setupTime` and `stHookTime`. They describe the original's own loading.
  - **Names only:** `featureFlags` and `Enums` list names and have no behavior. Read `sectionFeatures` for the features of the account.
  - **Bundled libraries:** `Mustache`, `Q`, `DYPromise` and `Long` are third-party code. Use your own copy or native promises and `BigInt`.
  - **Formats of internal values:** `StringUtils.pkv` and `skv`, `ExpUtils`, `Props`, `calcExpVisitId`, `calcCGTGId`, `StorageUtilsInternal`, `AudienceCookies`, `SessionUtils` and `csc`. They read and write the script's own storage entries.
  - **Internal condition objects:** `cpConditions`, `cpAudConditions`, `cpFunctions`, `sharedConditions`, `Conditions.addConditions`, `params` and `webConditionsWithDependencies`, and the lookup functions of `Conditions.Matcher`. `Conditions.match` and `asyncMatch` give the same answers. Use `isInAudience` in place of `syncIsInAudience`, which returns raw internal results.
  - **Steps of the pipeline:** `Chooser`, `Predict`, `EventValidator`, `Seqs`, `SmartAction`, `SmartsPreWork`, `ServeTagUtils`, `otagsUtils`, `recommendations`, `recommendationsUtils`, `rcom`, `AntiFlicker`, `ATF`, `AIAppSource`, `Params`, `FullWidthNotifications`, `IntervalWaiter`, `MutationWaiter`, `lifeCycleHooks`, `staticAllocation`, the `Overlay` constructor, and functions such as `embedTag`, `runSmarts`, `executeSmartActions`, `getDynamicVariations`, `getRenderedObjectsOnPage` and `renderSmartObjectVariation`. They need the original's internal objects and run here without being called.
  - **Text steps:** `i18nalize`, `translations` and `dynamicField` choose translations and fill `$dy$<<<…>>>` fields in campaign content. The package does both when it shows a campaign, so only the direct calls are missing.

Known differences:

- In Shopping Muse, quick view shows only pages of the same origin. Other products open in a new tab. The original tries to show every page. If a product address leads to another site, quick view closes and `onError` is told.
- Values of the address (`url-param-value`) and of cookies (`cookie-value`) stay text in a template. In JavaScript and CSS, special characters are written as escapes, which are the same text inside quotes. In HTML they are written as entities. The original inserts them as they are, so a link could add code.
- A campaign cannot create `script`, `style`, `iframe` and similar elements through the type of a container or list item. It gets a `div`. The original creates any element.
- The name of a recommendation strategy goes through the same check as the rest of the widget's HTML.
- A message event without a usable identifier also reports `plainTextEmail` only as a hash. The `identify` command hashes phone numbers, as identifying events do.
- Answers of more than 10 MB are ignored, except those of product, activity and recommendation requests.
- In Shopping Muse, an answer is dropped if the visitor has closed or restarted the chat since the question. Settings that are missing, or that still hold an unfilled placeholder such as `${name}`, are left out of the text on the page. The original shows "undefined" or the placeholder. Product tiles on the first screen are labelled with the product's name, where the original says "Scroll left".
- The Shopping Muse button works at once. The original loads its script first.
- When several commands wait for Dynamic Yield's script, the original reports the last one to Findify once for each of them, for example a page view in place of a purchase. This package reports each event as it was given.
- Findify's library sends one session ID and stores another when a session starts. This package sends the one that it stores.
- The Findify reference case uses the public library `@findify/analytics` 3.6.15. The script of an account can contain another version.
- The visitor's state is fetched as data. The original can also load it as a script. The goal and segment code in it goes to `evaluate`.
- The hostnames for `eu` other than `st-eu` and `cdn-eu` follow the same pattern but could not be confirmed. Set `data.hosts` to correct them.
- Message opt-in and opt-out requests need `optInKey`. Without it, no request is sent and `onError` is told.
- Styles of popups and widgets are equivalents, not copies.
- Flash variations show their backup image.
- A page's requests are kept for the next page only if sending them fails.
- An invalid selector of a campaign goes to `onError`. The original sends a report.
- Experiments without a campaign are listed in the page report. The original fails at that point.
- An impression that happens very early waits until the tag is ready. The original can lose it when its second script has not loaded.
- Widgets can also be found by name.
- With `LIVERAMP_COLL_INJECT`, a campaign's script supplies the visitor's state. Because scripts go to `onCampaignScript`, that function must write the state into `window.DY` and then call `DYO.loadSTHook()`.
- `DOM.slideUp` works. In the original it throws.
- Embedded campaigns do not wait for a second script. Their `afterVariationRendered` hook can therefore run before the hooks of other campaigns.

These defects of the original are kept: slides are never reported as seen, and a widget without a strategy container shows no products.
