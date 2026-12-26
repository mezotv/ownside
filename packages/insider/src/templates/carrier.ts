import type { Fields } from "@ownside/core/values";

import { joinPairs } from "../addresses.js";
import type { Reply } from "../network.js";
import type { Site } from "../site.js";

/** Values that some of the older addresses expect as a form instead of JSON. */
type FormPairs = [string, string][];

/** Send requests to the service that handles Insider's forms and coupons. */
export const createCarrier = ({ hosts, network, settings }: Site) => {
  const partner = settings.partner.pName;
  const own = { partner, "x-ins-namespace": "" };
  return {
    /** Send a request while the page closes. */
    leave: (path: string, value: Fields) =>
      network.leave(`${hosts.carrier}${path}`, value, own),
    post(
      path: string,
      value: Fields | FormPairs,
      receive?: (reply: Reply) => void,
      headers: Record<string, string> = {}
    ) {
      if (Array.isArray(value)) {
        network.post(
          `${hosts.carrier}${path}`,
          { body: joinPairs(value), headers: own },
          receive
        );
        return;
      }
      network.postJson(
        `${hosts.carrier}${path}`,
        value,
        { headers: { ...headers, ...own } },
        receive
      );
    },
    /** Send a request again if it fails. */
    postTwice(
      path: string,
      value: Fields | FormPairs,
      receive?: (reply: Reply) => void
    ) {
      const accept = (reply: Reply, isRetry: boolean) => {
        if (reply.ok) {
          receive?.(reply);
        } else if (!isRetry) {
          this.post(path, value, (second) => accept(second, true));
        }
      };
      this.post(path, value, (reply) => accept(reply, false));
    },
  };
};
export type Carrier = ReturnType<typeof createCarrier>;
