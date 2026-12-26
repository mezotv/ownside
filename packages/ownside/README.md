# [Ownside](https://ownside.dev)

**Third-party integrations. First-party code.**

Ownside ships advertising, analytics, chat and marketing integrations as versioned browser modules. Your app bundles the code. Events still travel to the vendors you enable.

```sh
npm install ownside
```

Each integration has its own namespace. Convert hyphenated names to camel case, for example `@ownside/google-tag-manager` becomes `googleTagManager`.

```ts
import { meta } from "ownside";

const pixel = meta.metaPixel({ pixelId: "123456789", consent: "revoke" });

// Run these calls after the visitor grants permission.
pixel.consent("grant");
pixel.pageView();
```

Installing `ownside` brings in all 72 integrations. To install just Meta Pixel, use `npm install @ownside/meta` and import `{ metaPixel }` from `"@ownside/meta"`.

When migrating, remove the original script loader to avoid counting events twice. Check the [integration guides](https://ownside.dev/docs/integrations) for consent, storage and compatibility details. The integrations are experimental and have yet to be tested with live vendor accounts.

For offline documentation, open `node_modules/ownside/AGENTS.md` and follow the links to the Markdown guides bundled with your installed version.
