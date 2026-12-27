# @ownside/adobe-analytics

An experimental, independent implementation of [Adobe Analytics](https://experienceleague.adobe.com/en/docs/analytics/implementation/home) and the [Adobe Tags](https://experienceleague.adobe.com/en/docs/experience-platform/tags/home) library that usually delivers it. It covers AppMeasurement, the visitor ID service, Audience Manager and the Tags rule engine. Bundle the ESM package with your application. It loads no remote code.

## Use the event handler

Import `adobeAnalytics` from `ownside` and add `adobeAnalytics(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **measurement** consent. All five standard events keep their names. The handler forwards page views. Declared custom events are included.

The client sends the event name as a custom link. Configure report suite variables with the standalone client for more detail.

## Typed client

```ts
import { createAdobeAnalytics } from "@ownside/adobe-analytics";

const analytics = createAdobeAnalytics({
  consent: false,
  organizationId: "INTHFAKE@AdobeOrg",
  reportSuites: "inthfake",
  variables: {
    trackingServer: "metrics.example.com",
    trackingServerSecure: "metrics.example.com",
  },
});

analytics.consent(true);
analytics.setVariables({ eVar1: "member" });
analytics.trackPageView({ events: "event1", pageName: "Home" });
analytics.trackLink({ name: "Guide", type: "download" });
await analytics.flush();
```

- `setVariables` changes variables for every later request. Variables given to `trackPageView` or `trackLink` apply to one request.
- `organizationId` turns on the visitor ID service. `visitor` takes its settings, and `audienceManager` turns on Audience Manager forwarding.
- `tracker` and `visitor` are the full AppMeasurement and visitor objects while consent is granted, for plugins, `doPlugins`, Integrate and customer IDs.
- `flush()` waits for requests that are running or queued. It does not wait for a retry after a failure. `dispose()` stops requests, and removes listeners, timers, frames and globals.

## Existing snippets

Remove Adobe's script tag and call the installer once.

**A page with its own AppMeasurement code** needs no options. The installer adds `s_gi`, `AppMeasurement`, `Visitor` and `DIL`, and takes over trackers that the page has already queued.

```ts
import { installAdobeAnalytics } from "@ownside/adobe-analytics";

const { dispose } = installAdobeAnalytics();
```

**A page with a Tags property** passes the parts of its embed address, or the whole address as `scriptUrl`:

```ts
const adobe = installAdobeAnalytics({
  companyId: "0a1b2c3d4e5f",
  propertyId: "a1b2c3d4e5f6",
  environmentId: "0123456789ab",
  functions: {
    "rules.RL1.actions.0.settings.source": (event) => showBanner(event.detail),
  },
});
```

The package downloads the published library as text and reads the rules, data elements and extension settings from it. The library itself never runs. The parts that Adobe generates as code need your help:

- Custom code from the Tags editor goes in as `functions`. A console warning lists the names that are missing. Code without a function goes to `onScript` with its name. Conditions without a function are never met, and data elements use their default value.
- Extensions that are not built in go in as `extensions`, also listed in a warning.
- If the file cannot be read, the package says why in a warning and starts no rules. Direct calls through `track()` wait for the download.

The server must allow your origin to read the file. Adobe's `assets.adobedtm.com` does. A host of your own needs an `Access-Control-Allow-Origin` header.

To avoid the download, pass the property as `container`. `_satellite._container` shows the shape. Custom code goes in as functions.

```ts
const adobe = installAdobeAnalytics({
  container: {
    extensions: {
      core: { settings: {} },
      "adobe-analytics": {
        settings: {
          libraryCode: {
            accounts: { production: ["inthfake"] },
            type: "managed",
          },
          trackerProperties: { trackingServer: "metrics.example.com" },
        },
      },
    },
    rules: [
      {
        id: "RL1",
        name: "Signup",
        events: [
          {
            modulePath: "core/src/lib/events/directCall.js",
            settings: { identifier: "signup" },
          },
        ],
        actions: [
          {
            modulePath: "adobe-analytics/src/lib/actions/sendBeacon.js",
            settings: { type: "page" },
          },
        ],
      },
    ],
  },
});
adobe.track("signup");
```

| Option | Use |
| --- | --- |
| `consent` | `false` keeps everything off until `consent(true)`. |
| `companyId`, `propertyId`, `environmentId`, `scriptUrl` | The address of the old embed, where the property comes from. |
| `container` | The property itself. It wins over the address. |
| `extensions` | Extensions of your own, by the name that the container uses. |
| `functions` | Custom code for a property from the embed address. |
| `onScript` | Receives scripts that rules want to run, as described below. |
| `seedAdobeDataLayer` | `false` leaves `window.adobeDataLayer` alone. |
| `webSdk` | Creates instances for the Web SDK extension. |

### Scripts in rules

This package never runs code that arrives as text. `onScript` receives the `attributes`, `code` and `src` of each script in a rule, so your application can decide what to do. Without it, the scripts are ignored. The rest of the markup is added to the page.

### Web SDK

Properties that use the Web SDK extension need a command function for each instance. [`@ownside/adobe-target`](https://ownside.dev/docs/integrations/adobe-target) implements that SDK.

```ts
import { installAdobeTarget } from "@ownside/adobe-target";

const { command } = installAdobeTarget();
installAdobeAnalytics({ container, webSdk: () => command });
```

### Adobe Target

Properties with the Adobe Target v2 extension load at.js. [`@ownside/adobe-target`](https://ownside.dev/docs/integrations/adobe-target) implements it as an extension. It delays Analytics requests until Target has answered, as the original does.

```ts
import { createTargetExtension } from "@ownside/adobe-target";

installAdobeAnalytics({
  container,
  extensions: { "adobe-target-v2": createTargetExtension() },
});
```

## Features

- **AppMeasurement:** page views, link requests, automatic download and exit links, Activity Map, offline queue, light requests, plugins, Integrate, client hints and long requests by `POST`.
- **Visitor ID service:** visitor and customer IDs, ID syncs, server state, cross-domain handover, opt-in and the IAB framework.
- **Audience Manager:** server-side forwarding, destinations and the `DIL` library.
- **Tags:** `_satellite`, rule order and conditions, data elements, and the Core, Analytics, Experience Cloud ID, Adobe Client Data Layer and Web SDK extensions.

## Data and consent

- `consent` defaults to granted. While it is denied, nothing is stored or sent, and page views and links are dropped. Variables from `setVariables` are kept in memory.
- `consent(false)` cancels requests and stops the tracker, the rules and the ID service. A later grant starts them again. Delivered requests cannot be recalled.
- `consent(false)` also deletes the cookies `AMCV_…`, `AMCVS_…`, `s_ecid`, `s_fid`, `s_vi`, `s_cc` and `s_sq`, the cookies of Audience Manager (`aam_did`, `aam_uuid` and the name in `uuidCookie`), the offline queue, and the visit counts and stored data elements of Tags. The record of Adobe's own opt-in service stays, because it holds the visitor's choice. Cookies that a server set as `HttpOnly` cannot be deleted from a page. Starting with `consent: false` deletes nothing, so call `consent(false)` for a visitor who refuses. Before a grant, the package only knows names from its options, `setVariables` and `container`. It misses an Audience Manager cookie or an offline queue (`storageFilename`) with a name of its own that a downloaded property, code of the page or an answer of Audience Manager sets. Delete those yourself, or pass the property as `container`.
- Adobe's own opt-in service works too, through `doesOptInApply`. Use `consent: false` when nothing may leave the browser.
- Cookies include `AMCV_…`, `AMCVS_…`, `s_ecid`, `s_fid`, `s_cc` and `s_sq`. Local and session storage hold the offline queue, visit counts and rule limits.
- The ID service opens a hidden frame at `https://<subdomain>.demdex.net/dest5.html`, which syncs IDs with Adobe's partners in its own origin. Set `idSyncDisable3rdPartySyncing` or `disableIdSyncs` to turn it off.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin AppMeasurement and Integrate 2.27.0, VisitorAPI 5.5.0, DIL 9.6, the Tags engine 29.1.0, Core 3.4.2, the Web SDK extension 2.37.0 and Adobe Client Data Layer 2.0.2. The browser tests intercept all traffic, use synthetic answers, and normalize IDs and times. The reader for published libraries gave the same data and the same custom code as a browser for four published libraries.

Known differences:

- With server-side forwarding, the original loads short requests as scripts. This package requests the same address as data, so the tracking server must allow your origin. That was not checked against a live server. Integrate `get` and `script` also request data and never run a partner's code. Markup that Adobe hosts for a rule is read as data in the same way.
- If the ID service answers with an HTTP error, the original waits forever and sends nothing. This package creates a local ID and continues.
- Custom code given as text, external scripts, and tracker libraries of type `custom` or `remote` go to `onScript`, because someone wrote them in your account.
- The Web SDK extension covers sending events, consent, propositions, responses, rulesets, variables, XDM objects, identity maps, monitoring and completed events. Media actions, web push subscriptions, redirects with identity, ruleset subscriptions and event merge IDs are missing, because the pinned libraries do not contain those modules. Call the command function directly, or add them through `extensions`.
- Extensions from other companies, and Adobe's Common Web SDK Plugins, are separate products. Their code is in the published library, but this package does not run it. Pass your own through `extensions`.
- Debug messages of the extensions have different wording.
- Images of partners load from `http` and `https` addresses only. A click is held for a request or for `anchorDelay` only if its link has such an address, and the browser opens every other link itself.
- The ID service can name only a subdomain of `demdex.net` for its frame. The original puts any text into the address.
- Consent answers of a TCF platform and messages of the ID service's frame count only if they come from the window that was asked.
- Activity Map uses the value of an input as its name only for buttons. The original also reports what a visitor typed into a field with a click handler. Names of links leave out text that a visitor is writing.
- Data elements and `%this.value%` tokens give nothing for password fields and for tokens such as CSRF tokens.
- Clicks are also reported in forms whose fields hide members of the form, such as `<input name="parentNode">`. The original fails or never ends there.
- A published library may have up to 20 MB, and hosted markup up to 5 MB.

Never compared with the original:

- The `lrt` parameter, which holds the duration of the previous request. It is removed before comparison.
- The Analytics action that clears variables, and the Web SDK actions for propositions, responses and rulesets. No pinned library contains these modules, so they follow Adobe's public documentation. The `clearVars` method that the first one calls was compared.
- Web SDK instances that the page itself created, and the older `s_l` tag container loader. A unit test covers the loader.
- Hashes of customer IDs with characters outside the basic Unicode plane, such as emoji.
- Destinations of Audience Manager whose ID starts with `aa.` but whose address has no macro. The original fails on them.
- Live collection, reporting, ID syncs, and downloads from a live property.
