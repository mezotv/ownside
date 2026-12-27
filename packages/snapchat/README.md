# @ownside/snapchat

An experimental, independent implementation of the [Snap Pixel](https://businesshelp.snapchat.com/s/article/snap-pixel-about). Bundle the ESM package with your application. The client posts to `https://tr.snapchat.com` and adds no remote code to your page. It requests your pixel's settings from Snap as JSON.

## Use the event handler

Import `snapchat` from `ownside` and add `snapchat(options)` to the `vendors` array in [`createOwnside`](https://ownside.dev/docs/reference/events). Use the client options below and set consent on the handler. This integration starts with **marketing** consent.

`purchase` becomes `PURCHASE`. `add_to_cart` becomes `ADD_CART`. `begin_checkout` becomes `START_CHECKOUT`. `sign_up` becomes `SIGN_UP`. The handler forwards page views. For custom events, include `shareWith: ["snapchat"]` in the declaration.

## Typed client

Create the client after the visitor grants permission.

```ts
import { createSnapchat } from "@ownside/snapchat";

const pixel = createSnapchat({
  pixelId: "00000000-0000-4000-8000-000000000001",
  user: { user_email: "person@example.com" },
});
pixel.track("PAGE_VIEW");
pixel.track("PURCHASE", {
  client_dedup_id: "order-42",
  currency: "GBP",
  price: 32.5,
});
await pixel.flush();
```

`track` sends an event to every pixel. Pass a pixel ID as the third argument to choose one. `init` adds a pixel or more visitor details. Events leave in batches every 200 milliseconds, and at once when the page is hidden. `dispose()` stops all work and removes every listener. Waiting events are dropped, so call `flush()` first if you need them.

## Existing snippets

Keep the `snaptr` queue stub and remove the script loader.

```ts
import { installSnapchat } from "@ownside/snapchat";

const installed = installSnapchat();
installed.snaptr("track", "ADD_CART", { item_ids: ["sku-42"] });
```

The installer keeps the stub's function object and runs its queue. It supports `init`, `track` (with or without a pixel ID) `teller-id`, `cm` and `log`, plus `snaptr.cfg`, `snaptr.shadow` and the IDs and settings in `snaptr.context`. A second call returns the current handle. If Google Tag Manager's template sets `snaptr.sendPixelByGTM`, events go to that function.

## Data and consent

- `consent` defaults to granted. Pass `consent: false` to send and store nothing until `consent(true)`. Pixels added while consent is denied start after the grant. Events do not. Withdrawal drops waiting events and closes hidden frames. `consent(false)` deletes everything that the package stored, also if consent was never granted on this page. `consent: false` at the start means that the visitor has not answered yet and deletes nothing. Consent applies to one page: pass a withdrawal to every open tab.
- Email addresses, phone numbers, names, ages, mobile ad IDs and locations are hashed with SHA-256 before sending. In every other value, email addresses, phone numbers and US social security numbers are replaced by hashes.
- `ip_address`, `external_id`, `gender` and `geo_address` are sent as you provide them.
- Requests include the page address, referrer, screen size, page timings and browser details from client hints.
- Cookies: `_scid`, `_scid_r`, `_scsrid`, `_scida`, `_sctr` and `_sc_cspv`, for up to 395 days. Pixels with a direct gateway add `sccid` for 30 days, and `th_external_id` and `th_capi_*` for 730 days. Local storage: `u_sclid`, `u_sclid_r`, `_scsrid`, `_scTestEvent`. Session storage: `u_scsid`, `u_scsid_r`, `_sc_teller_id`.
- A `ScCid` parameter in the address or the referrer is stored as the click ID.

## Automatic features

Your pixel's settings at Snap control these features. To choose them yourself, pass `settings: { [pixelId]: { b: ["MD", "BTC"] } }`, which also avoids the settings request. `b` lists features to switch off.

| Code | Feature |
| --- | --- |
| `MD` | Structured data, Open Graph, `meta` tags, title and canonical address |
| `BTC` | The label and class of clicked buttons and links, and whether email inputs are filled |
| `DT` | When the page is hidden and shown |
| `IP6` | A request to Snap's IPv6 server after a page view and every three minutes |
| `APV` | A page view after four seconds when the page has sent none |
| `TP` | When other advertising tags loaded, for 1% of visitors |
| `GA` | Google tag IDs, a hash of the `_ga` cookie, and whether Google has a user ID |
| `ERR` | Reports about problems: wrong commands, unknown property names, blocked or failed requests, missing settings. Each has a message and up to 12 lines of the call stack |

### Cookie matching

The first pixel on a page opens `https://tr.snapchat.com/cm/i` in a hidden, sandboxed frame, where Snap matches its cookies with those of its partners. That page runs in Snap's origin and cannot read yours. The `_sctr` cookie limits this to once every seven days. The `cm` command opens one such frame for each partner that you list. Pass `cookieSync: false` to open no frames at all.

### Event test tool

Snap's event test tool opens your page with `ScTestModeId` in the address, or connects from Snap's site, and all events then go to that pixel for an hour. This only works for the pixels on the page and for those in `testPixels`:

```ts
installSnapchat({ testPixels: ["00000000-0000-4000-8000-000000000002"] });
```

### Gateways

If the account has its own gateway, each event is also sent there. A gateway of type `dh` receives one `GET` request per event at `/str`. It carries your properties and the cookies listed above. Contact details are hashed as in every other request.

### Ads Manager events and matching

Events that you set up in Ads Manager for clicks and addresses (`ec`) also work. Snap's own script reads contact details from forms on the whole page when an account enables matching (`AV3`, `PII`). Here that needs an element as well:

```ts
const matchingScope = document.querySelector("#signup");
if (matchingScope) {
  installSnapchat({ matchingScope });
}
```

Only fields inside the element are read. Their values are hashed, and names also get a Soundex code. For a `dh` gateway, hashes of the email address, phone number, name, gender and birth date that a visitor enters there are also kept in the `th_capi_*` cookies. Password and hidden fields are never read.

## Compatibility

The [reference cases](https://ownside.dev/docs/guides/verification) pin version `3.65.2-2612161919` of `https://sc-static.net/scevent.min.js`, retrieved in December 2026, with the SHA-256 digest `99fbed43…`. Snap serves a second build of this version from the same address. It reached 5 of our 28 requests, and it cleans phone numbers differently before hashing them. We compared against the build that most visitors get. All traffic is intercepted.

Known differences:

- The settings come from the `.json` address instead of the script at the same address.
- The `helper` and `teller` commands and the event setup tool do nothing. They are Snap's own debugging and setup overlays, which load more user interface scripts from Snap into the page. They send no visitor events.
- The original reloads itself when the settings name a newer version. A bundled package has no script to reload, so update the dependency instead.
- Shopify's sandboxed pixel worker is not supported. That environment has no `document`, and its cookies are only available through an asynchronous Shopify API. This package reads both directly.
- Diagnostics cover the problems that this package can detect. Reports about failures inside the original's own functions have no equivalent, and `PX_PLACEMENT` (the script tag is outside `head`) does not apply to a bundled module. When settings fail to load, the message differs because they are requested as JSON.
- `ScTestModeId` is ignored for a pixel that is neither on the page nor in `testPixels`. In the original, any link can send the events of your site to another account for an hour.
- Requests to a `dh` gateway hash every spelling of a contact property and mask contact details in all other values, the addresses and the event name. Email addresses and phone numbers are cleaned before hashing. The original hashes them as written, and sends `email`, `phone_number`, `geo_region` and `user_mobile_ad_id`, among others, in plain text.
- A list of contact details is hashed item by item. The original sends lists as they are.
- With several `dh` pixels, each event carries its own pixel ID. The original uses the ID of the pixel that started last.
- The contact cookies of a `dh` gateway are filled only from fields inside `matchingScope`, and never from password or hidden fields. The original reads the whole page.
- An `event_id` or `client_dedupe_id` is always kept. The original replaces it with a generated ID when an event is sent before the settings arrive.
- Numbers in contact fields are hashed. The original sends a numeric phone number as it is.
- Contact details are masked in each value separately. The original masks the finished JSON text and sends it unmasked when that breaks the JSON.
- The event test tool may only connect from `snapchat.com`, `snap-dev.net` and `sc-corp.net`. The original also accepts any `appspot.com` page.
- Event rules read contact details from the page only inside `matchingScope`. No rule reads a password field or a CSRF token of the site. The original reads any field that a rule names.
- Hiding the page sends every waiting batch. The original sends one.
- Features start when the document has been parsed. The original waits for all resources when it loads early.
- `snaptr.context` has no request log and no collected metadata.
