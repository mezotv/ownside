import type { Fields } from "@ownside/core/values";

import { createAdCookie, lastClickKey } from "./ad-cookie.js";
import type { AdIdentity } from "./ad-cookie.js";
import { createAdIdentities } from "./ad-identities.js";
import { browserName } from "./browser.js";
import { lastParameter } from "./data.js";
import type { SdkEvent } from "./event.js";
import type { EventDraft, Extension } from "./extension.js";
import { createRequest } from "./requests.js";
import type { Runtime } from "./runtime.js";

type Found = Partial<Record<AdIdentity, string>>;
const conversionLifetime = 91 * 24 * 60 * 60 * 1000;
const viewType = "advertising.enrichment";

/** Tell Adobe Advertising which visits followed an ad. */
export const advertisingExtension = (runtime: Runtime): Extension => {
  const { config, consent, edge, logger } = runtime;
  const settings = config.advertising;
  const cookie = createAdCookie(config.orgId, runtime);
  const identities = createAdIdentities(runtime, cookie);
  const click = {
    efid: lastParameter(location.search, "ef_id"),
    skwcid: lastParameter(location.search, "s_kwcid"),
  };
  const advertisers = (settings?.advertiserSettings ?? [])
    .filter(({ advertiserId, enabled }) => enabled && advertiserId)
    .map(({ advertiserId }) => advertiserId)
    .join(", ");
  const queryFor = (found: Found, eventType?: string): Fields => ({
    advertising: {
      ...cookie.lastClicks(),
      advIds: advertisers,
      stitchIds: {
        ...(found.surferId && { surferId: found.surferId }),
        ...(found.id5Id && { id5: found.id5Id }),
        ...(found.rampId && { rampIdEnv: found.rampId }),
        ipAddress: "DUMMY_IP_ADDRESS",
      },
      ...(eventType && { eventType }),
    },
  });
  const send = async (event: SdkEvent, xdm: Fields) => {
    event.setXdm({ ...xdm, timestamp: new Date().toISOString() });
    event.finalize();
    await consent.granted();
    await edge.send(createRequest({ events: [event] }));
  };
  const reportClick = async () => {
    const { efid, skwcid } = click;
    logger.info("Processing ad conversion", { ...click });
    if (skwcid?.startsWith("AL!") && efid !== undefined) {
      cookie.set({ [lastClickKey]: { click_time: Date.now(), ...click } });
    }
    cookie.set({
      lastConversionTime: undefined,
      lastConversionTimeExpires: Date.now() + conversionLifetime,
    });
    await send(runtime.createEvent(), {
      _experience: {
        adcloud: {
          conversionDetails: {
            trackingCode: skwcid,
            trackingIdentities: efid,
          },
        },
      },
      eventType: "advertising.enrichment_ct",
    });
  };
  /** Report every ID as soon as it is known, together with the earlier ones. */
  const reportViews = async () => {
    const { dspEnabled, id5PartnerId, rampIdJSPath } = settings ?? {};
    const usesRampId = rampIdJSPath || runtime.page.identityPartners?.rampId;
    const wanted = new Map<AdIdentity, () => Promise<string | null>>([
      ["surferId", () => identities.surferId(true)],
    ]);
    if (dspEnabled && id5PartnerId) {
      wanted.set("id5Id", () => identities.id5Id(true));
    }
    if (dspEnabled && usesRampId) {
      wanted.set("rampId", () => identities.rampId(true));
    }
    const found: Found = {};
    const converted = new Set<string>();
    const report = async (name: AdIdentity, id: string) => {
      found[name] = id;
      // SAFETY: Only the names of identities become members of the record.
      const names = Object.keys(found) as AdIdentity[];
      if (names.every((known) => converted.has(known))) {
        return;
      }
      const event = runtime.createEvent();
      event.mergeQuery(queryFor(found, viewType));
      await send(event, { eventType: viewType });
      for (const known of names) {
        converted.add(known);
      }
      cookie.markConverted(names);
    };
    await Promise.all(
      [...wanted]
        .filter(([name]) => !cookie.throttled(name))
        .map(async ([name, find]) => {
          try {
            const id = await find();
            if (id) {
              await report(name, id);
            }
          } catch (error) {
            logger.error("Ad conversion submission failed", String(error));
          }
        })
    );
  };
  const attach = async ({ advertising, event }: EventDraft) => {
    const mode = advertising?.handleAdvertisingData?.toLowerCase();
    const names = ["surferId", "id5Id", "rampId"] as const;
    const throttled = names.map((name) => cookie.throttled(name));
    if (
      !settings ||
      (mode !== "auto" && mode !== "wait") ||
      (click.skwcid && click.efid) ||
      throttled.every(Boolean)
    ) {
      return;
    }
    const wait = mode === "wait";
    const usesRampId = browserName(navigator.userAgent) !== "Chrome";
    const results = await Promise.allSettled([
      identities.surferId(wait),
      identities.id5Id(wait, true),
      usesRampId ? identities.rampId(wait, true) : null,
    ]);
    const found: Found = {};
    for (const [index, name] of names.entries()) {
      const result = results[index];
      if (result?.status === "fulfilled" && result.value && !throttled[index]) {
        found[name] = result.value;
      }
    }
    if (Object.keys(found).length > 0 || !throttled.some(Boolean)) {
      event.mergeQuery(queryFor(found));
    }
  };
  const convert = async () => {
    // Nothing is stored or sent about an ad before the visitor agrees.
    await consent.granted();
    if (click.skwcid || click.efid) {
      try {
        await reportClick();
      } catch (error) {
        logger.error("Ad conversion submission failed", String(error));
      }
    } else if (advertisers) {
      runtime.background("ad conversion", reportViews, { endless: true });
    }
  };
  return {
    hooks: {
      event: attach,
      async start() {
        if (consent.allowed) {
          await convert();
        } else if (consent.pending) {
          runtime.background("ad conversion", convert, { endless: true });
        }
      },
    },
    name: "Advertising",
  };
};
