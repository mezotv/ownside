import { cookieDomains, readCookie, writeCookie } from "@ownside/core/cookies";
import { randomId } from "@ownside/core/crypto";
import { sha256Hex } from "@ownside/core/digests";
import { readStorage, writeStorage } from "@ownside/core/storage";

import { decodeToken, encodeToken, isUuid, kinds, sources } from "./tokens.js";
import type { Identifier, Kind } from "./tokens.js";

type Area = "cookie" | "localStorage" | "sessionStorage";
interface Slot {
  area: Area;
  kinds: readonly Kind[];
  name: string;
}
const { advertiser, click, cookie, lifecycle, local, session } = kinds;

/** Slots that are written when their content changes. */
const primary: readonly Slot[] = [
  { area: "cookie", kinds: [cookie], name: "_scid" },
  { area: "cookie", kinds: [advertiser], name: "_scida" },
  { area: "cookie", kinds: [click, cookie], name: "_scsrid" },
  { area: "localStorage", kinds: [local, cookie], name: "u_sclid" },
  { area: "localStorage", kinds: [click, local, cookie], name: "_scsrid" },
  { area: "sessionStorage", kinds: [session, local, cookie], name: "u_scsid" },
];
/** Slots that every page load writes again. */
const recovery: readonly Slot[] = [
  { area: "cookie", kinds: [cookie, advertiser, click], name: "_scid_r" },
  {
    area: "localStorage",
    kinds: [local, cookie, advertiser, click],
    name: "u_sclid_r",
  },
  {
    area: "sessionStorage",
    kinds: [session, local, cookie, advertiser, click],
    name: "u_scsid_r",
  },
];
/** Slots of older pixel versions, which are read once and removed. */
const legacy: readonly Slot[] = [
  { area: "cookie", kinds: [click], name: "_scsrid_r" },
  { area: "localStorage", kinds: [click], name: "_scsrid_r" },
  { area: "sessionStorage", kinds: [click], name: "srid" },
];
const created = [
  { kind: cookie, slot: { area: "cookie", name: "_scid" } },
  { kind: local, slot: { area: "localStorage", name: "u_sclid" } },
  { kind: session, slot: { area: "sessionStorage", name: "u_scsid" } },
] as const;

const day = 86_400_000;
const expired = new Date(0);
// Browsers cap cookies at 400 days, so the shorter of 13 months and 395 days applies.
const expiry = () => {
  const months = new Date();
  months.setMonth(months.getMonth() + 13);
  const days = new Date(Date.now() + 395 * day);
  return months > days ? days : months;
};
const attributes = (expires: Date, domain: string | undefined) =>
  `path=/; SameSite=Lax; expires=${expires.toUTCString()}${domain ? `; domain=${domain}` : ""}`;

/** Find the widest domain on which this page can store a cookie. */
const cookieDomain = () => {
  const labels = location.hostname.split(".");
  const domains = labels
    .map((_, index) => `.${labels.slice(-index - 1).join(".")}`)
    .slice(labels.length > 1 ? 1 : 0);
  return domains.find((domain, index) => {
    const name = `_schn${index}`;
    const value = randomId().slice(0, 8);
    const until = new Date(Date.now() + 180_000);
    writeCookie(name, value, attributes(until, domain));
    const stored = readCookie(name) === value;
    writeCookie(name, "", attributes(expired, domain));
    return stored;
  });
};

const parameter = (name: string) =>
  new RegExp(
    `(?:%26|%3F|[?&])${name}(?:%3D|=)(?<id>[\\da-f]{8}-[\\da-f]{4}-[1-5][\\da-f]{3}-[89ab][\\da-f]{3}-[\\da-f]{12})`,
    "giu"
  );
/** Read an identifier from an address, even one nested in another parameter. */
export const addressId = (name: string, address: string) =>
  [...address.matchAll(parameter(name))].at(-1)?.groups?.id?.toLowerCase();

const read = ({ area, name }: Slot) =>
  area === "cookie" ? readCookie(name) : readStorage(area, name);

/** The identifiers of one page load, and the browser storage that keeps them. */
export class Identity {
  private readonly started: number;
  private readonly records = new Map<Kind, Identifier>();
  private domain: string | undefined;

  constructor(started: number, address: string, referrer: string) {
    this.started = started;
    this.domain = cookieDomain();
    this.set({ id: randomId(), kind: lifecycle });
    const changed = primary.filter((slot) => !this.load(slot));
    for (const slot of recovery) {
      this.load(slot);
    }
    for (const slot of legacy) {
      this.load(slot);
      this.write(slot, null);
    }
    for (const [kind, record] of this.records) {
      if (kind !== lifecycle) {
        record.uses += 1;
      }
    }
    for (const { kind, slot } of created) {
      if (!this.records.has(kind)) {
        this.set({ id: randomId(), kind });
        this.write(slot, this.token([kind]));
      }
    }
    for (const record of this.records.values()) {
      record.time ||= started;
    }
    this.landing(address, referrer);
    for (const slot of changed) {
      if (slot.kinds[0] && this.records.has(slot.kinds[0])) {
        this.write(slot, this.token(slot.kinds));
      }
    }
    for (const slot of recovery) {
      this.write(slot, this.token(slot.kinds));
    }
  }

  private set(record: Pick<Identifier, "id" | "kind"> & Partial<Identifier>) {
    const { started } = this;
    this.records.set(record.kind, {
      source: 0,
      time: started,
      uses: 0,
      ...record,
    });
  }

  private landing(address: string, referrer: string) {
    const direct = addressId("ScCid", address);
    const id = direct ?? addressId("ScCid", referrer);
    if (id && this.id(click) !== id) {
      const source = direct ? sources.url : sources.referrer;
      this.remember({ id, kind: click, source }, true);
    }
  }

  private write(
    { area, name }: Pick<Slot, "area" | "name">,
    value: string | null
  ) {
    if (area === "cookie") {
      const until = value === null ? expired : expiry();
      const text = encodeURIComponent(value ?? "");
      writeCookie(name, text, attributes(until, this.domain));
    } else {
      writeStorage(area, name, value);
    }
  }

  /** Adopt the identifiers of one slot. The result is false when it needs a rewrite. */
  private load(slot: Slot) {
    const text = read(slot);
    const [kind] = slot.kinds;
    if (!text || !kind) {
      return false;
    }
    const plain = /^(?<source>[12])\|(?<id>.+)$/u.exec(text)?.groups;
    if (plain?.id && isUuid(plain.id)) {
      if (!this.records.has(click)) {
        const source = Number(plain.source);
        this.set({ id: plain.id, kind: click, source, time: 0 });
      }
      return true;
    }
    if (isUuid(text)) {
      if (!this.records.has(kind)) {
        const source = kind === click ? sources.stored : 0;
        this.set({ id: text, kind, source, time: 0 });
      }
      return true;
    }
    const items = decodeToken(text);
    for (const item of items) {
      const known = this.records.get(item.kind);
      const newer =
        !known ||
        (known.id === item.id
          ? known.uses <= item.uses
          : known.time < item.time);
      if (newer) {
        this.records.set(item.kind, item);
      }
    }
    return items.length > 0;
  }

  id(kind: Kind) {
    return this.records.get(kind)?.id;
  }
  record(kind: Kind) {
    return this.records.get(kind);
  }
  token(wanted: readonly Kind[], extra?: Identifier) {
    return encodeToken([
      ...wanted.map((kind) => this.records.get(kind)),
      extra,
    ]);
  }

  /** Save a click ID or an advertiser's own ID. */
  remember(
    record: Pick<Identifier, "id" | "kind"> & Partial<Identifier>,
    everywhere = false
  ) {
    this.set(record);
    for (const slot of everywhere ? [...primary, ...recovery] : primary) {
      if (slot.kinds.includes(record.kind)) {
        this.write(slot, this.token(slot.kinds));
      }
    }
  }

  /** Keep a value next to the identifiers, for as long as they last. */
  setCookie(name: string, value: string | null) {
    this.write({ area: "cookie", name }, value);
  }

  forget() {
    for (const slot of [...primary, ...recovery, ...legacy]) {
      this.write(slot, null);
    }
    for (const name of ["_sctr", "_sc_cspv"]) {
      this.setCookie(name, null);
    }
    this.records.clear();
  }
}

/** Delete the identifiers of earlier visits without starting an identity. */
export const forgetIdentifiers = () => {
  const cookies = ["_sctr", "_sc_cspv"];
  for (const { area, name } of [...primary, ...recovery, ...legacy]) {
    if (area === "cookie") {
      cookies.push(name);
    } else {
      writeStorage(area, name, null);
    }
  }
  for (const name of cookies.filter(
    (entry) => readCookie(entry) !== undefined
  )) {
    for (const domain of [undefined, ...cookieDomains(location.hostname)]) {
      writeCookie(name, "", attributes(expired, domain));
    }
  }
};

/** A short hash of the Google Analytics cookie, which Snap uses to compare reports. */
export const analyticsClient = () => {
  const saved = readCookie("_ga");
  return saved ? sha256Hex(saved).slice(0, 8) : undefined;
};
