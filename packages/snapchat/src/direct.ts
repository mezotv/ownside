import { readCookie, writeCookie } from "@ownside/core/cookies";
import { randomId } from "@ownside/core/crypto";
import { sha256Hex } from "@ownside/core/digests";
import { request } from "@ownside/core/request";
import { isFlag, isNumber, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { isDigest } from "./contact.js";
import { observeContacts } from "./direct-contacts.js";
import { redact, serialize } from "./payload.js";
import { isPersonal, looseCodeOf, protect } from "./properties.js";
import type { Registry } from "./settings.js";

const externalCookie = "th_external_id";
const clickCookie = "sccid";
/** Cookies that a request repeats, with the parameter of each. */
const stored = [
  ["_scid", "uuid_c1"],
  [clickCookie, "click_id"],
  ["th_capi_fn", "fn"],
  ["th_capi_ln", "ln"],
  ["th_capi_em", "u_hem"],
  ["th_capi_ph", "u_hpn"],
  ["th_capi_ge", "ge"],
  ["th_capi_db", "db"],
  [externalCookie, "external_id"],
] as const;
/** Properties that never leave under their own name, because they identify a person. */
const withheld = new Set(
  "em ph fn ln db ge ct st zp cdid country user_email user_phone_number firstname lastname geo_country geo_city geo_postal_code".split(
    " "
  )
);

const day = 86_400_000;
const attributes = (days: number) =>
  `path=/; expires=${new Date(Date.now() + days * day).toUTCString()}; SameSite=None; Secure`;
const save = (name: string, value: string, days = 730) =>
  writeCookie(name, value, attributes(days));
const digest = (text: string) => (isDigest(text) ? text : sha256Hex(text));

/** The gateway has two parameters of its own for these. */
const contactCode = (name: string) => {
  const code = looseCodeOf(name);
  if (code === "u_em" || name.includes("user_email")) {
    return "u_em";
  }
  return code === "u_pn" || name.includes("user_phone") ? "u_pn" : undefined;
};
/** Translate the properties of an event, with the same hashes as in a batch. */
const parametersOf = (properties: Fields) => {
  const result: Record<string, Value> = {};
  for (const [name, value] of Object.entries(properties)) {
    const contact = contactCode(name);
    const code = looseCodeOf(name);
    if (contact) {
      const { u_hem, u_hpn } = value ? protect(contact, value) : {};
      Object.assign(result, u_hem ? { u_hem } : {}, u_hpn ? { u_hpn } : {});
    } else if (!withheld.has(name)) {
      const [item] =
        code && isPersonal(code)
          ? Object.values(protect(code, value))
          : [value];
      result[`e_${name}`] = item;
    }
  }
  return result;
};

/** Delete everything that the gateway requests stored. */
export const forgetDirect = () => {
  for (const [name] of stored) {
    if (name !== "_scid" && readCookie(name) !== undefined) {
      writeCookie(name, "", attributes(-1));
    }
  }
};

const send = (id: string, host: string, event: string, properties: Fields) => {
  if (/snap-prefetch/u.test(navigator.userAgent)) {
    return;
  }
  if (!readCookie(externalCookie)) {
    save(externalCookie, sha256Hex(randomId()));
  }
  const fields = new Map<string, Value>([
    ["pid", id],
    ["ev", event],
    ["ts", Math.floor(Date.now() / 1000)],
    ["pl", location.href],
    ["referrer", document.referrer],
    ["cdid", properties.cdid],
    ["ua", navigator.userAgent],
  ]);
  for (const [name, parameter] of stored) {
    fields.set(parameter, readCookie(name));
  }
  const values = redact({
    ...Object.fromEntries(fields),
    ...parametersOf(properties),
    e_dh_subdomain: host,
  });
  const query = Object.entries(values).flatMap(([name, value]) => {
    if (!value || (Array.isArray(value) && value.length === 0)) {
      return [];
    }
    const text =
      isText(value) || isNumber(value) || isFlag(value)
        ? String(value)
        : serialize(value);
    return [`${encodeURIComponent(name)}=${encodeURIComponent(text)}`];
  });
  request({ method: "GET", url: `https://${host}/str?${query.join("&")}` });
};

interface Parts {
  registry: Registry;
  scope: (ParentNode & Node) | undefined;
  signal: AbortSignal;
}
/** Gateways that take one request per event with plain parameters, instead of batches. */
export class DirectGateways {
  private readonly held = new Map<
    string,
    { event: string; properties: Fields }[]
  >();
  private readonly registry: Registry;
  private started = false;

  constructor({ registry, scope, signal }: Parts) {
    this.registry = registry;
    registry.arrived.subscribe(({ id, settings: { gateway } }) => {
      const waiting = this.held.get(id) ?? [];
      this.held.delete(id);
      if (gateway?.mode !== "dh") {
        return;
      }
      if (!this.started) {
        this.started = true;
        const click = new URLSearchParams(location.search).get("ScCid");
        if (click) {
          save(clickCookie, click, 30);
        }
        if (scope) {
          observeContacts(signal, scope, (field, value) =>
            save(`th_capi_${field}`, digest(value))
          );
        }
      }
      for (const { event, properties } of waiting) {
        this.track(id, event, properties);
      }
    });
  }

  /** Send an event, or keep it until the settings of its pixel are known. */
  track(id: string, event: string, properties: Fields) {
    const settings = this.registry.settings.get(id);
    if (!settings) {
      this.held.set(id, [
        ...(this.held.get(id) ?? []),
        { event, properties: { ...properties } },
      ]);
    } else if (settings.gateway?.mode === "dh") {
      send(id, settings.gateway.host, event, properties);
    }
  }
}
