import { readCookie, writeCookie } from "@ownside/core/cookies";
import { randomId } from "@ownside/core/crypto";
import { readStorage, writeStorage } from "@ownside/core/storage";

import { inDays } from "./cookies.js";
import type { Cookies } from "./cookies.js";
import type { Network } from "./network.js";

const idName = "__attentive_id";
const createdName = "__attentive_cco";
const renewal = 30 * 86_400_000;
const lifetimes = { gdpr: 33_696_000, standard: 1_892_160_000 };

const createId = () => randomId().replaceAll("-", "");

/** Read a value from the query or the fragment without decoding it. */
const linkValue = (...names: string[]) => {
  for (const name of names) {
    for (const part of [location.search, location.hash]) {
      const pair = part
        .slice(1)
        .split("&")
        .findLast((item) => item.split("=", 1)[0] === name);
      const value = pair?.split("=")[1];
      if (value) {
        return value;
      }
    }
  }
};

const takeStored = () => {
  const stored = readStorage("localStorage", idName);
  if (stored !== null) {
    writeStorage("localStorage", idName, null);
  }
  return stored;
};

interface VisitorOptions {
  /** Cookies of the creative tag. The product tracker writes its own. */
  cookies?: Cookies;
  domain: string;
  gdpr: boolean;
  network: Network;
}

/** The visitor ID that Attentive uses in its links, events and creatives. */
export class Visitor {
  private id: string | undefined;
  private readonly lifetime: number;
  private readonly options: VisitorOptions;

  constructor(options: VisitorOptions) {
    this.options = options;
    this.lifetime = options.gdpr ? lifetimes.gdpr : lifetimes.standard;
  }

  getId() {
    this.id ??= this.resolve();
    return this.id;
  }

  /** Follow a visitor ID that the root domain already has. */
  adopt(id: string) {
    this.id = id;
  }

  rotate() {
    this.id = undefined;
    for (const name of [idName, createdName]) {
      writeCookie(name, "", `path=/; expires=${new Date(0).toUTCString()}`);
    }
    this.getId();
  }

  private resolve() {
    const known = readCookie(idName) || undefined;
    const created = readCookie(createdName) || undefined;
    const linked = linkValue("attn-vid", "visitorId");
    const expiring =
      created !== undefined &&
      Number(created) + this.lifetime * 1000 - Date.now() < renewal;
    const id = this.choose(known, linked, expiring);
    this.announce(id, expiring ? known : undefined);
    this.save(id);
    if (!created || expiring) {
      writeCookie(
        createdName,
        String(Date.now()),
        `path=/; max-age=${this.lifetime}`
      );
    }
    return id;
  }

  private choose(
    known: string | undefined,
    linked: string | undefined,
    expiring: boolean
  ) {
    if (known && linked) {
      if (known !== linked) {
        this.report("qid", linked, known);
      }
      return known;
    }
    if (linked) {
      return linked;
    }
    const stored = takeStored();
    if (stored !== null) {
      return stored;
    }
    return known && !expiring ? known : createId();
  }

  /** Tell Attentive which subscriber or earlier visitor this ID belongs to. */
  private announce(id: string, replaced: string | undefined) {
    const subscriber = linkValue("attn-sid", "subscriberId");
    const external = linkValue("attn-eid", "externalId");
    if (subscriber) {
      this.report("sid", subscriber, id);
    } else if (external) {
      this.report("seid", external, id);
    } else if (replaced) {
      this.report("qid", replaced, id);
    }
  }

  private report(kind: "qid" | "seid" | "sid", value: string, id: string) {
    const { domain, network } = this.options;
    network.pixel(`https://${domain}/sv?${kind}=${value}&cid=${id}`);
  }

  private save(id: string) {
    const { cookies } = this.options;
    if (cookies) {
      cookies.set(idName, id, inDays(Math.round(this.lifetime / 86_400)));
    } else {
      writeCookie(idName, id, `path=/; max-age=${this.lifetime}`);
    }
  }
}
