# Pixel features compared with the originals

These tables compare seven advertising pixels with the vendor scripts they replace. The packages are smaller partly because they leave features out, and these tables show which ones.

- **Supported** works after you replace the snippet, without extra options.
- **Opt-in** needs an option.
- **Missing** isn't available.

"In the original" says how the vendor's script handles the feature:

- **Built in** runs on every page that loads the script.
- **Account setting** runs only when the vendor has it switched on for your pixel. The packages don't download account settings, so turn on the matching option yourself.
- **Not available** means that only our package has it.

"Supported" describes the snippet replacement, such as `installMetaPixel()`. The typed clients collect less by default. Each package guide lists the differences.

The tables come from reading the pinned script versions and from the [parity tests](https://ownside.dev/docs/guides/verification). Nobody has tested them with a live vendor account. Check the affected rows again when a pinned version changes.

## Meta

Compared with fbevents.js 2.9.451. See the [package guide](packages/meta/README.md).

| Feature | Ours | In the original |
| --- | --- | --- |
| Standard, custom and single-pixel events | Supported | Built in |
| Several pixels on one page | Supported | Built in |
| Page views on in-page navigation | Supported | Built in |
| Hashed contact details that you pass | Supported | Built in |
| Consent and Limited Data Use | Supported | Built in |
| `_fbp` and `_fbc` attribution cookies | Supported | Account setting |
| Contact details from forms | Opt-in, one form per pixel | Account setting, anywhere on the page |
| Events from clicks, form submissions and URLs | Opt-in, rules in your code | Account setting, rules from Meta |
| Contact details from page text, scripts and storage | Missing | Account setting |
| Automatic button and form events | Missing | Account setting |
| Page metadata and product markup | Missing | Account setting |
| Scroll depth and time on page | Missing | Account setting |
| Phone model and Android version | Missing | Account setting, Chrome on Android |
| Conversions through your own server (OpenBridge) | Missing | Account setting |
| In-app browser and Shopify integrations | Missing | Account setting |
| Filters for unwanted events and parameters | Missing | Account setting |
| Event Setup Tool | Missing | Opened from Events Manager |

## TikTok

Compared with pixel.js 2.2.1. See the [package guide](packages/tiktok/README.md).

| Feature | Ours | In the original |
| --- | --- | --- |
| Standard and custom events | Supported | Built in |
| Several pixels on one page | Supported | Built in |
| Page views on in-page navigation | Supported | Account setting |
| Hashed contact details that you pass | Supported | Built in |
| Consent and cookie commands | Supported | Built in |
| Click ID from the page URL or the referrer | Supported | Built in |
| Clicks on buttons and links | Supported | Account setting |
| Page title, description and social tags | Supported | Account setting |
| Visitor cookie `_ttp` and visit cookies `ttcsid` | Opt-in | Account setting |
| Contact details from forms | Opt-in, one element | Account setting, anywhere on the page |
| Product markup | Opt-in, common fields | Account setting |
| Events from clicks, form submissions and URLs | Opt-in, rules in your code | Account setting, rules from TikTok |
| Phone model and Android version | Missing | Built in, on Android |
| Scroll and click positions in `ttcsid` | Missing | Account setting |
| Landing page and engaged session events | Missing | Account setting |
| Contact details from page text | Missing | Account setting |
| Contact details from `dataLayer` | Missing | Account setting |
| Separate request that shares the IPv6 address | Missing | Account setting |
| Page speed measurements | Missing | Account setting |
| TikTok app integration | Missing | Built in, inside the app |
| Shopify integration | Missing | Account setting |
| Diagnostics and error reports | Missing | Account setting |

## Pinterest

Compared with main.616d7d37.js. See the [package guide](packages/pinterest/README.md).

| Feature | Ours | In the original |
| --- | --- | --- |
| Standard and custom events | Supported | Built in |
| Hashed contact details that you pass | Supported | Built in |
| Click ID cookies `_epik` and `_epiko` | Supported | Built in |
| Visitor IDs from Pinterest | Supported | Built in |
| Browser and device details | Supported | Partly an account setting |
| One retry after a failed request | Supported | Built in |
| Email and phone from forms | Opt-in, one element | Account setting, anywhere on the page |
| Page metadata and product markup | Opt-in | Account setting, on a random share of page loads |
| Events from clicks and form submissions | Opt-in, rules in your code | Not available |
| Name, birth date, gender, location and customer ID from forms | Missing | Account setting |
| Contact details from Shopify pages | Missing | Built in, on Shopify |
| Google Analytics and Meta cookie IDs | Missing | Account setting |
| Copies of IDs in local storage | Missing on purpose | Built in |
| Click ID from a Pinterest iframe | Missing | Account setting |
| Separate request that shares the IP address | Missing | Built in |
| Conversions through your own server | Missing | Account setting |
| Pinterest app and native checkout flags | Missing | Built in |
| Diagnostics and error reports | Missing | Built in |

The original deletes its local storage copies in every new tab, so they only help if cookies disappear during a visit.

## OpenAI

Compared with oaiq-web 0.1.106. See the [package guide](packages/openai/README.md).

| Feature | Ours | In the original |
| --- | --- | --- |
| Standard, custom and single-pixel events | Supported | Built in |
| Hashed contact details that you pass | Supported | Built in |
| Consent that is remembered | Supported | Built in |
| Browser, ad click and shopping cookies | Supported | Built in |
| Batches, retries and delivery when the page closes | Supported | Built in |
| Phone model and Android version | Supported | Built in |
| Click ID from the ChatGPT app | Supported | Built in, inside the app |
| Conversions through the ChatGPT app | Supported | Built in, inside the app |
| Email and phone from forms | Opt-in, one element | Account setting, anywhere on the page |
| Events from clicks and form submissions | Opt-in, rules in your code | Not available |
| Name and address from forms | Missing | Account setting |
| Contact details from `dataLayer`, Shopify, Klaviyo and similar scripts | Missing | Account setting |
| Android message port in the ChatGPT app | Missing | Built in, inside the app |
| Detailed error reports | Missing | Built in |

## Reddit

Compared with pixel.js version `rdt_ee540af4`. See the [package guide](packages/reddit/README.md).

| Feature | Ours | In the original |
| --- | --- | --- |
| Standard and custom events | Supported | Built in |
| Hashed contact details that you pass | Supported | Built in |
| Visitor, click ID and contact cookies | Supported | Built in |
| Opt-out and data processing options | Supported | Built in |
| Image request when the first request fails | Supported | Built in |
| Email and phone from forms | Opt-in, one element | Account setting, anywhere on the page |
| Page title, description and social tags | Opt-in | Account setting |
| Events from clicks, form submissions and URLs | Opt-in, rules in your code | Account setting, rules from Reddit |
| Product markup (JSON-LD) | Missing | Account setting |
| Event Setup Tool | Missing | Opened from Reddit Ads |
| Messages for Reddit's debugging tools | Missing | Built in |

## LinkedIn

Compared with Insight Tag 1.0.50. See the [package guide](packages/linkedin/README.md).

| Feature | Ours | In the original |
| --- | --- | --- |
| Page views and conversions | Supported | Built in |
| Several partner IDs on one page | Supported | Built in |
| Click ID cookies `li_fat_id` and `li_giant` | Supported | Built in |
| Visits, clicks and time on page (Website Actions) | Supported | Built in |
| Hashed email that you pass | Supported | Built in |
| LinkedIn app integration | Supported | Built in, inside the app |
| Report when the browser can't hash an email | Opt-in | Built in |
| Other internal error reports | Missing | Built in |

The original still contains code for a `li_adsId` value and a saved email hash. This version never uses it, so the table leaves both out.

## X

Compared with uwt.js 2.4.15. See the [package guide](packages/x/README.md).

| Feature | Ours | In the original |
| --- | --- | --- |
| `config`, `event` and older `track` commands | Supported | Built in |
| Several pixels on one page | Supported | Built in |
| Hashed contact details that you pass | Supported | Built in |
| Click ID, visitor and visit cookies | Supported | Built in |
| Button clicks, time on page and page leaves | Supported | Built in |
| Browser, battery and device details | Supported | Built in |
| Contact details from forms | Supported | Built in |
| Purchases and other shop events from `dataLayer` | Supported | Built in |
| Page metadata when X asks for it | Supported | Built in |
| Contact details from `dataLayer`, including `set` and `config` entries | Missing | Built in |
| Shop data nested deeper in `dataLayer` entries | Missing | Built in |
| Restoring a deleted click ID cookie for two minutes | Missing | Built in |
| Older commands that load remote scripts and iframes | Missing | Built in |
