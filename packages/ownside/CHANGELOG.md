## ownside@0.2.0

### Load vendors after consent in Nuxt

Use `createOwnsideRuntime` and `useOwnside` from `ownside/nuxt` to follow consent changes across routes. The `deferOwnside` hook from `ownside/nuxt/config` keeps the configured vendor module out of Nuxt’s server-rendered prefetch hints. See the [Nuxt quickstart](https://ownside.dev/docs/frameworks/nuxt/quickstart).

### Load Databuddy replay only when you use it

Databuddy now uses lightweight Web Vitals measurements by default when vitals are enabled. With shared capture enabled, it uses the handler’s observer.

**Breaking change.** To keep recording sessions, import `replay` from `@ownside/databuddy/replay` or `ownside/databuddy/replay`. Replace `replay: true` with `replay: replay()` and wrap existing replay options in `replay(options)`.

### Send events to the vendors you choose

`createOwnside` from `ownside` routes events and page views to the vendors you choose. Each vendor receives only the events it supports and that its configuration and the visitor's consent allow. Standard events follow the GA4 names. You declare custom events, which reach an advertising vendor only if you name it. See the [event handler guide](https://ownside.dev/docs/reference/events).

### Breaking change to client names

`createX` starts a typed client. For example, replace `metaPixel` with `createMetaPixel`. Installer names such as `installMetaPixel` and vendor globals such as `window.fbq` stay the same.

For One Dollar Stats, [copy the script settings into installer options](https://ownside.dev/docs/integrations/one-dollar-stats#existing-snippets) before removing the remote script. For example, preserve `data-url` as `url`, `data-autocollect="false"` as `autocollect: false` and `data-hash-routing="true"` as `hashRouting: true`. Remove the script, then call `installOneDollarStats(options)` once before any code sets or uses `window.stonks`. The installer creates that global and throws if it already exists.

### Breaking change to client imports

When you use `createOwnside`, keep importing `heap` from `ownside` and passing `heap(options)` in the `vendors` array.

For a standalone Heap client, replace `heap.heap(options)` with `createHeap(options)`. Choose the import that matches the package you installed.

- For `@ownside/heap`, use `import { createHeap } from "@ownside/heap"`.
- For `ownside`, use `import { createHeap } from "ownside/heap"`.

### Find accounts that load twice

Ownside warns when two clients on a page load the same Meta, LinkedIn, OpenAI, Google or PostHog account, because its events may count twice.

### Reduce PostHog startup and capture costs

PostHog loads session replay, survey displays, conversations and standalone Web Vitals on demand. It also reuses device information and batches writes to the event rate limit when several events arrive together.

### Manage every integration through one handler

`createOwnside` now manages consent for all 72 integrations. The [directory](https://ownside.dev/docs/integrations) lists which ones accept standard events, custom events and page views.

### Share visitor performance measurements

Enable `capture.webVitals` to measure Core Web Vitals once across compatible integrations. The [event handler guide](https://ownside.dev/docs/reference/events) covers sampling, error counts, long tasks, network and resource timings, page leaves and the new reserved event names.

## ownside@0.0.1

### Install Ownside integrations

Install `ownside` for all 72 integrations or choose individual packages such as `@ownside/meta`. The browser code ships with your application. Events still go to the vendors you enable.
