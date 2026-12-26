import { exposeGlobal } from "@ownside/core/client";

import { detectEmail } from "./detection.js";
import type { PixelConfig, UidConfig } from "./types.js";
import { UidClient } from "./uid-client.js";
import type { UidCallback, UidEvent } from "./uid-client.js";
import { hashIdentifier } from "./uid-crypto.js";
import { isNormalizedPhone, normalizeEmail } from "./uid-identifiers.js";
import { euid, forgetSaved, savedOptions, uid2 } from "./uid-identity.js";
import type { UidIdentity } from "./uid-identity.js";

/** What this package needs from a UID client, which can also be the page's own. */
type UidApi = Pick<
  UidClient,
  | "callbacks"
  | "init"
  | "setIdentityFromEmail"
  | "setIdentityFromEmailHash"
  | "setIdentityFromPhone"
  | "setIdentityFromPhoneHash"
>;
const helper = {
  hashAndEncodeIdentifier: hashIdentifier,
  isNormalizedPhone,
  normalizeEmail,
};
export interface UidHost extends Window {
  __euid?: Partial<UidApi>;
  __euidHelper?: typeof helper;
  __uid2?: Partial<UidApi>;
  __uid2Helper?: typeof helper;
}

const kinds = {
  euid: {
    api: "__euid",
    baseUrl: euid.baseUrl,
    helper: "__euidHelper",
    parameter: "euid_token",
    product: euid,
  },
  uid2: {
    api: "__uid2",
    baseUrl: "https://global.prod.uidapi.com",
    helper: "__uid2Helper",
    parameter: "uid2_token",
    product: uid2,
  },
} as const;
const kindOf = ({ serverPublicKey, type }: UidConfig) => {
  if (type === "UID2" || serverPublicKey.includes("UID2")) {
    return kinds.uid2;
  }
  return type === "EUID" || serverPublicKey.includes("EUID")
    ? kinds.euid
    : undefined;
};
const isComplete = (api: Partial<UidApi> | undefined): api is UidApi =>
  api !== undefined && "init" in api;

/** Delete what earlier pages saved, except the identity of the page's own client. */
export const forgetIdentities = () => {
  const host: UidHost = window;
  for (const { api, product } of Object.values(kinds)) {
    if (!isComplete(host[api])) {
      forgetSaved(product);
    }
  }
};

/** Attach one UID identity to the events of the first pixel that asks for it. */
export class UidSession {
  private readonly expose: boolean;
  private own: UidClient | undefined;
  private owner: { advertiser: string; pixel: string } | undefined;
  private parameter: string | undefined;
  private readonly signal: AbortSignal;
  private token: string | undefined;

  constructor(signal: AbortSignal, expose: boolean) {
    this.signal = signal;
    this.expose = expose;
    signal.addEventListener("abort", () => this.own?.dispose(), { once: true });
  }
  get waiting() {
    return this.owner !== undefined && this.token === undefined;
  }
  /** Give the identity to a pixel. The first one keeps it. */
  claim({ advertiserId, pixelIds, uidConfig }: PixelConfig) {
    const kind = uidConfig && kindOf(uidConfig);
    const [pixel] = pixelIds ?? [];
    if (
      this.owner ||
      !kind ||
      advertiserId === undefined ||
      !pixel ||
      pixelIds?.length !== 1
    ) {
      return;
    }
    this.owner = { advertiser: String(advertiserId), pixel };
    this.parameter = kind.parameter;
    const api = this.client(kind);
    const callback: UidCallback = (event, { identity }) => {
      this.handle(event, identity ?? undefined, {
        api,
        config: uidConfig,
        kind,
      });
    };
    api.callbacks.push(callback);
    this.signal.addEventListener(
      "abort",
      () => {
        const index = api.callbacks.indexOf(callback);
        if (index !== -1) {
          api.callbacks.splice(index, 1);
        }
      },
      { once: true }
    );
  }
  private client(kind: (typeof kinds)["euid" | "uid2"]): UidApi {
    const host: UidHost = window;
    const current = host[kind.api];
    if (isComplete(current)) {
      return current;
    }
    const client = new UidClient(kind.product, current?.callbacks);
    this.own = client;
    if (this.expose) {
      const restore = [
        exposeGlobal<UidHost, typeof kind.api>(host, kind.api, client),
        exposeGlobal<UidHost, typeof kind.helper>(host, kind.helper, helper),
      ];
      this.signal.addEventListener(
        "abort",
        () => {
          for (const undo of restore) {
            undo();
          }
        },
        { once: true }
      );
    }
    client.start(savedOptions(kind.product));
    return client;
  }
  private handle(
    event: UidEvent,
    identity: UidIdentity | undefined,
    {
      api,
      config,
      kind,
    }: {
      api: UidApi;
      config: UidConfig;
      kind: (typeof kinds)["euid" | "uid2"];
    }
  ) {
    if (this.signal.aborted) {
      return;
    }
    if (event === "SdkLoaded") {
      api.init({ baseUrl: config.baseUrl ?? kind.baseUrl });
    } else if (event === "InitCompleted") {
      this.token ??= identity?.advertising_token;
      if (!identity) {
        this.identify(api, config);
      }
    } else {
      this.token = identity?.advertising_token;
    }
  }
  /** Create an identity from the options, and from the page if they have none. */
  private async identify(api: UidApi, config: UidConfig) {
    const { email, emailHash, phone, phoneHash } = config;
    try {
      if (email) {
        await api.setIdentityFromEmail(email, config);
      } else if (emailHash) {
        await api.setIdentityFromEmailHash(emailHash, config);
      } else if (phone) {
        await api.setIdentityFromPhone(phone, config);
      } else if (phoneHash) {
        await api.setIdentityFromPhoneHash(phoneHash, config);
      }
    } catch {
      // Detection can still find an address that the service accepts.
    }
    if (this.signal.aborted || this.token) {
      return;
    }
    const accept = (address: string) =>
      api.setIdentityFromEmail(address, config);
    detectEmail(this.signal, config, accept);
    window.addEventListener(
      "detected-identifier",
      async (event) => {
        try {
          await accept(event.detail.identifier);
        } catch {
          // The page can report another address.
        }
      },
      { signal: this.signal }
    );
  }
  /** The parameter that carries the token, if the event belongs to the owner. */
  read({ adv, pixels }: { adv: string; pixels: string[] }) {
    const { owner, parameter, token } = this;
    const covered =
      owner?.advertiser === adv &&
      (pixels.length === 0 || pixels.includes(owner.pixel));
    return covered && parameter && token ? { [parameter]: token } : {};
  }
  /** Delete the identity after consent was withdrawn. The page's own client is left alone. */
  forget() {
    this.own?.forget();
  }
}

declare global {
  interface WindowEventMap {
    "detected-identifier": CustomEvent<{ identifier: string; type?: string }>;
  }
}
