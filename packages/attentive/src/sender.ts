import { isPresent, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { checksum, minuteStamp } from "./checksum.js";
import type { Network } from "./network.js";
import type { Visitor } from "./visitor.js";

export const codes = {
  cart: "c",
  checkout: "o",
  error: "e",
  info: "i",
  pageView: "v",
  productView: "d",
  purchase: "p",
  warning: "w",
} as const;
/** Versions that the two original scripts report. */
export const versions = { creatives: "05050867", tracker: "3.07.10" } as const;

const endpoint = "https://events.attentivemobile.com/e";
const api = "https://api.attentivemobile.com";
const detail = ({ message, name }: { message?: Value; name: string }) => ({
  message,
  name,
});

export interface SenderOptions {
  company?: string | undefined;
  domain: string;
  network: Network;
  /** The creative tag reports the page address of page views too. */
  version: (typeof versions)[keyof typeof versions];
  visitor: Visitor;
}

/** Report events as images, signed with the checksum that Attentive verifies. */
export class Sender {
  private readonly client: string;
  private readonly loaded = Date.now();
  private readonly options: SenderOptions;

  constructor(options: SenderOptions) {
    this.options = options;
    this.client = options.domain.replace(".attn.tv", "");
  }

  get domain() {
    return this.options.domain;
  }

  send(type: string, meta?: Fields) {
    this.options.network.pixel(this.address(type, meta));
  }

  /** Survives navigation, but Attentive uses it only on iPhones. */
  beacon(type: string, meta?: Fields) {
    if (!this.options.network.signal.aborted) {
      navigator.sendBeacon(this.address(type, meta));
    }
  }

  warn(name: string, message?: Value) {
    this.send(codes.warning, detail({ message, name }));
  }

  fail(name: string, message?: Value) {
    this.send(codes.error, detail({ message, name }));
  }

  /** Subscribe a phone number that the visitor entered at checkout. */
  join(
    path: "checkout-join" | "transactional-join",
    phone: string,
    recharge: boolean
  ) {
    const { company = "", network, visitor } = this.options;
    const { client } = this;
    const visitorId = visitor.getId();
    const signature = [phone, visitorId, client, company, minuteStamp()];
    // Attentive sends the members in this order.
    const members = [
      ["phone", phone],
      ["visitorId", visitorId],
      ["client", client],
      ["companyExternalId", company],
    ];
    network.post(
      `${api}/${path}`,
      JSON.stringify(Object.fromEntries(members)),
      {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-AttentiveIntegration": String(checksum(signature.join(""))),
        ...(recharge && { "X-AttentiveIntegrationOrigin": "recharge" }),
      }
    );
  }

  private address(type: string, meta?: Fields) {
    const { version, visitor } = this.options;
    const id = visitor.getId();
    const { referrer } = document;
    const signature = [id, type, version, referrer, this.client, minuteStamp()];
    const parts = [
      `u=${id}`,
      `t=${type}`,
      `v=${version}`,
      `r=${encodeURIComponent(referrer)}`,
      `c=${this.client}`,
      `lt=${this.loaded}`,
      `cs=${checksum(signature.join(""))}`,
    ];
    if (meta) {
      const clean = this.clean(type, meta);
      parts.push(`m=${encodeURIComponent(JSON.stringify(clean))}`);
    }
    parts.push(`cb=${Date.now() + performance.now()}`);
    const located =
      type === codes.productView ||
      type === codes.cart ||
      (type === codes.pageView && version === versions.creatives);
    if (located) {
      parts.push(`pd=${encodeURIComponent(location.href)}`);
    }
    return `${endpoint}?${parts.join("&")}`;
  }

  private clean(type: string, meta: Fields) {
    const clean: Fields = {};
    for (const [name, value] of Object.entries(meta)) {
      if (isPresent(value)) {
        clean[name] = value;
      } else if (type !== codes.warning) {
        this.warn("Null Custom Parameter", name);
      }
    }
    const priced =
      this.options.version === versions.creatives &&
      [codes.cart, codes.productView, codes.purchase].some(
        (code) => code === type
      );
    if (priced && isText(clean.price)) {
      clean.price = clean.price.replaceAll(/[^\d.]/gu, "");
    }
    return clean;
  }
}
