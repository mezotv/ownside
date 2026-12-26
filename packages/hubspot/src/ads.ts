import { quietly } from "@ownside/core/async";
import { parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { adDrivers } from "./ads-networks.js";
import type { AdsPage, AdSubmission } from "./ads-networks.js";
import { adNetworks, readAds } from "./ads-settings.js";
import type {
  AdConversions,
  AdNetwork,
  AdPixel,
  AdPixels,
} from "./ads-settings.js";
import { request } from "./page-request.js";

export interface AdsOptions {
  /**
   * Start the package of an ad network once visitors allow advertising. HubSpot loads
   * the script of the network here. The global queue of the network already exists.
   */
  start?: (
    network: AdNetwork,
    pixels: readonly AdPixel[]
  ) => Promise<void> | void;
}
export interface AdsHost {
  /** The API that lists the pixels of the account. */
  endpoint: string;
  open: NonNullable<AdsOptions["start"]>;
  page: AdsPage;
  portalId: string;
  reload: () => void;
  signal: AbortSignal;
}

const clickIds = ["fbclid", "li_fat_id", "gclid", "ttclid"];

/** Remove click IDs that try to smuggle a script into the page of an ad network. */
export const cleanAddress = () => {
  const address = new URL(location.href);
  let isClean = true;
  for (const name of clickIds) {
    if (/javascript\s*:/iu.test(address.searchParams.get(name) ?? "")) {
      address.searchParams.delete(name);
      console.warn(`Removed the parameter ${name}, because it holds code`);
      isClean = false;
    }
  }
  if (!isClean) {
    history.replaceState(null, "", address.href);
  }
};

/** The ad pixels that an account manages in HubSpot. */
export const createAds = (host: AdsHost) => {
  const { signal } = host;
  const drivers = adDrivers({
    async open(network, pixels) {
      await quietly((async () => await host.open(network, pixels))());
    },
    page: host.page,
    signal,
  });
  const started = new Set<AdNetwork>();
  let conversions: AdConversions = {};
  let pixels: AdPixels | undefined;
  let visitorId: string | undefined;
  let isAllowed = false;

  const start = () => {
    for (const network of adNetworks) {
      const own = pixels?.[network] ?? [];
      if (
        isAllowed &&
        own.length > 0 &&
        !started.has(network) &&
        drivers[network].start(own, visitorId)
      ) {
        started.add(network);
        if (!isAllowed) {
          // The page refused while it started the network.
          drivers[network].consent?.(false);
        }
      }
    }
  };
  const load = async () => {
    const query = new URLSearchParams({ portalId: host.portalId });
    const { text } = await request({
      method: "GET",
      signal,
      url: `${host.endpoint}/hs-script-loader-public/v2/config/pixels-and-events/json?${query}`,
    });
    const answer: Fields | undefined = parseFields(text);
    if (answer && !signal.aborted) {
      ({ conversions, pixels } = readAds(answer, location.hostname));
      if (isAllowed) {
        start();
      }
    }
  };
  const tellNetworks = (granted: boolean) => {
    for (const network of started) {
      drivers[network].consent?.(granted);
    }
  };
  return {
    consent(granted: boolean) {
      isAllowed = granted;
      if (granted) {
        if (pixels) {
          tellNetworks(true);
          start();
        } else {
          void quietly(load());
        }
      } else if (pixels) {
        const needsReload = adNetworks.some(
          (network) => pixels?.[network] && drivers[network].needsReload
        );
        if (needsReload) {
          host.reload();
        } else {
          tellNetworks(false);
        }
      }
    },
    /** Report a form to every network that counts it. */
    submitted(submission: AdSubmission) {
      if (!isAllowed) {
        return;
      }
      for (const network of adNetworks) {
        for (const conversion of conversions[network] ?? []) {
          if (conversion.hubSpotFormId === submission.formGuid) {
            drivers[network].convert?.(conversion, submission);
          }
        }
      }
    },
    visitor(id: string) {
      visitorId = id;
      for (const network of started) {
        drivers[network].visitor?.(id);
      }
      if (isAllowed) {
        start();
      }
    },
  };
};
export type Ads = ReturnType<typeof createAds>;
