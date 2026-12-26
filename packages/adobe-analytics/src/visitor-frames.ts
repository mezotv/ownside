import { isFields, isText, parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { enroll } from "./page.js";
import type { Page } from "./page.js";
import { fallbackVisitorId } from "./tracker-text.js";
import { newVisitorId } from "./visitor-fields.js";
import { visitorVersion } from "./visitor-store.js";
import type {
  CustomerIds,
  Listener,
  Visitor,
  VisitorConfig,
  VisitorField,
  VisitorValues,
} from "./visitor-types.js";

const patience = 250;
type Kind = "GETSTATE" | "HANDSHAKE" | "PARENTSTATE";
interface FrameState extends VisitorValues {
  CUSTOMERIDS?: CustomerIds;
}
const kinds = new Set(["GETSTATE", "HANDSHAKE", "PARENTSTATE"]);
const call = <Item>(answer: Listener<Item> | null | undefined, value: Item) => {
  if (Array.isArray(answer)) {
    answer[1].call(answer[0], value);
  } else {
    answer?.(value);
  }
};

/** Messages are `KIND|organization|state`. */
const channel = (organization: string, origin: string) => ({
  read(event: MessageEvent<string>) {
    if (!isText(event.data) || event.origin !== origin) {
      return;
    }
    const [kind = "", owner, ...rest] = event.data.split("|");
    return owner === organization && kinds.has(kind)
      ? { kind, state: parseFields(rest.join("|")) ?? {} }
      : undefined;
  },
  send(target: Window, kind: Kind, state?: Fields) {
    target.postMessage(
      [kind, organization, ...(state ? [JSON.stringify(state)] : [])].join("|"),
      origin
    );
  },
});
const originOf = (address: string) => {
  try {
    return new URL(address).origin;
  } catch {
    return "";
  }
};

/** Answer frames that may ask this page for the visitor ID. */
export const serveFrames = (
  { host, signal }: Page,
  visitor: Visitor,
  domains: string | string[]
) => {
  for (const domain of [domains].flat()) {
    const origin = originOf(domain);
    const messages = channel(visitor.marketingCloudOrgID, origin);
    const state = (values: VisitorValues): Fields => ({
      ...values,
      CUSTOMERIDS: Object.fromEntries(
        Object.entries(visitor.getCustomerIDs()).map(([name, id]) => [
          name,
          { ...id },
        ])
      ),
    });
    host.addEventListener(
      "message",
      (event: MessageEvent<string>) => {
        const message = messages.read(event);
        const { source } = event;
        if (!origin || !message || message.kind === "PARENTSTATE" || !source) {
          return;
        }
        // SAFETY: Only windows post messages with an origin to a window.
        const frame = source as Window;
        visitor.getVisitorValues((values) =>
          messages.send(
            frame,
            message.kind === "HANDSHAKE" ? "HANDSHAKE" : "PARENTSTATE",
            state(values)
          )
        );
      },
      { signal }
    );
  }
};

const ignore = () => {
  // The embedding page owns the visitor's state.
};

const nothing = (): undefined => {
  // The embedding page owns the visitor's state.
};

/** Use the visitor ID of the embedding page when this frame cannot keep its own. */
export const createFrameVisitor = (
  page: Page,
  organization: string,
  config: VisitorConfig
): Visitor => {
  const { host, later, signal } = page;
  const origin = originOf(config.whitelistParentDomain ?? "");
  const messages = channel(organization, origin);
  const waiting = new Set<() => boolean>();
  let state: FrameState = {};
  let connected = false;
  let asked = false;

  const ask = () => {
    if (connected && !asked && !signal.aborted) {
      asked = true;
      messages.send(host.parent, "GETSTATE");
    }
  };
  const update = (values: FrameState) => {
    state = { ...state, ...values };
    asked = false;
    for (const attempt of waiting) {
      if (attempt()) {
        waiting.delete(attempt);
      }
    }
  };
  const known = <Item extends boolean | string>(
    name: VisitorField,
    missing: Item,
    answer?: Listener<Item> | null
  ): Item => {
    const read = () => {
      // SAFETY: Every field has one type, which the caller names.
      const value = state[name] as Item | undefined;
      if (value !== undefined) {
        call(answer, value);
      }
      return value;
    };
    const value = read();
    if (value === undefined) {
      waiting.add(() => read() !== undefined);
      ask();
    }
    return value ?? missing;
  };
  const text =
    (name: VisitorField): Visitor["getAnalyticsVisitorID"] =>
    (answer) =>
      known(name, "", answer);
  const start = () => {
    if (!origin) {
      update({ MCMID: newVisitorId() });
      return;
    }
    const cancel = later(patience, () => {
      if (!connected) {
        update({ MCMID: newVisitorId() });
      }
    });
    host.addEventListener(
      "message",
      (event: MessageEvent<string>) => {
        const message =
          event.source === host.parent ? messages.read(event) : undefined;
        if (message && isFields(message.state)) {
          cancel();
          connected = true;
          // SAFETY: The embedding page runs the same protocol and sends these fields.
          update(message.state as FrameState);
        }
      },
      { signal }
    );
    messages.send(host.parent, "HANDSHAKE");
  };
  let sdid = "";
  const visitor: Visitor = {
    ...config,
    AAMIDCallTimedOut: () => null,
    AnalyticsIDCallTimedOut: () => null,
    MCIDCallTimedOut: () => null,
    _c: "Visitor",
    appendSupplementalDataIDTo: (address) => address,
    appendVisitorIDsTo: (address) => address,
    cookieName: `AMCV_${organization}`,
    getAnalyticsVisitorID: text("MCAID"),
    getAudienceManagerBlob: text("MCAAMB"),
    getAudienceManagerLocationHint: text("MCAAMLH"),
    getCustomerIDs: () => state.CUSTOMERIDS ?? {},
    getLocationHint: text("MCAAMLH"),
    getMarketingCloudVisitorID: text("MCMID"),
    getOptOut: () => null,
    getSupplementalDataID: (_, keep) => {
      sdid ||= keep ? "" : fallbackVisitorId();
      return sdid;
    },
    getVisitorValues(answer) {
      known<string>("MCMID", "", () => {
        const { CUSTOMERIDS: _, ...values } = state;
        answer(values);
      });
    },
    idSyncByDataSource: nothing,
    idSyncByURL: nothing,
    idSyncGetOnPageSyncInfo: nothing,
    init: start,
    isAllowed: () => !signal.aborted,
    isClientSideMarketingCloudVisitorID: () => null,
    isOptedOut: (answer) => known("MCOPTOUT", false, answer),
    marketingCloudOrgID: organization,
    onReceiveEcid: (answer) => {
      known("MCMID", "", answer);
    },
    publishDestinations: ignore,
    resetState: ignore,
    sessionCookieName: `AMCVS_${organization}`,
    setAnalyticsVisitorID: ignore,
    setAsCoopSafe: ignore,
    setAsCoopUnsafe: ignore,
    setCustomerIDs: nothing,
    setMarketingCloudVisitorID: ignore,
    syncIdentity: nothing,
    version: visitorVersion,
  };
  return enroll(page, visitor);
};
