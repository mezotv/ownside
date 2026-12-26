import { replyText } from "@ownside/core/request";
import { readStorage, writeStorage } from "@ownside/core/storage";
import {
  fieldsOf,
  isText,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { fieldsIn, textIn, unwrap } from "./fields.js";
import type { StartSettings } from "./options.js";
import { longestAnswer } from "./wire.js";

const supported = [
  "ada-dev.support",
  "ada-dev2.support",
  "ada-stage.support",
  "ada.support",
  "dev2-ada.support",
  "eu.ada.support",
  "localhost",
  "maple.ada.support",
  "us2.ada.support",
];
const storage = "ada-functional-storage";
type Area = Parameters<typeof readStorage>[0];
const area: Area = "localStorage";

const handlePattern = /^[a-z0-9][a-z0-9-]{0,62}$/u;
const loopback = /^(?:127(?:\.\d+){3}|\[::1\]|(?:.+\.)?localhost)$/u;
const tidy = (value: string | null | undefined) =>
  value?.trim().toLowerCase() ?? "";

const regionOf = (cluster: string, domain: string) => {
  if (cluster === "localhost" || cluster.includes(".")) {
    return cluster;
  }
  return `${cluster ? `${cluster}.` : ""}${domain || "ada"}.support`;
};

/** Read the account and its region. A handle such as "shop.eu" names both. */
export const addressOf = (settings: StartSettings) => {
  const given = tidy(settings.handle);
  const [handle = "", ...rest] = given.split(".");
  const domain = tidy(settings.domain);
  const cluster = tidy(settings.cluster);
  const implied = rest.join(".");
  if (rest.includes("") || !handlePattern.test(handle)) {
    throw new Error(
      `AdaMessagingClient: invalid handle "${given}". Use 1-63 letters, digits or hyphens.`
    );
  }
  const region = regionOf(implied || cluster, domain);
  if (implied && cluster && region !== regionOf(cluster, domain)) {
    throw new Error(
      `AdaMessagingClient: the handle "${given}" and the cluster "${cluster}" do not match.`
    );
  }
  if (!supported.includes(region)) {
    throw new Error(
      `AdaMessagingClient: unsupported cluster "${region}". Supported values: ${supported.join(", ")}.`
    );
  }
  return { handle, region };
};

/** Read the address of a proxy. A mistake must not send visitors to Ada directly. */
const proxyOf = (endpoint: string) => {
  const text = endpoint.trim();
  const isPath = text.startsWith("/") && !text.startsWith("//");
  if (isPath || URL.canParse(text)) {
    const url = new URL(text, location.origin);
    const isSafe =
      url.protocol === "https:" ||
      (url.protocol === "http:" &&
        (url.origin === location.origin || loopback.test(url.hostname)));
    if (isSafe && !url.search && !url.hash && !url.username) {
      return url.href.endsWith("/") ? url.href : `${url.href}/`;
    }
  }
  throw new Error(`AdaMessagingClient: invalid endpoint "${endpoint}".`);
};

/** Work out the servers of an account. */
export const endpointsOf = (settings: StartSettings, name?: string) => {
  const { handle, region } = addressOf(
    name ? { ...settings, handle: name } : settings
  );
  const service = `https://${handle}.${region}/api/`;
  const { endpoint } = settings;
  const base = isText(endpoint) ? proxyOf(endpoint) : service;
  return {
    account: `https://rollout.${region}/${handle}/client.json`,
    base,
    previews: `https://previews.${region}/`,
    region,
    service,
    socket: `wss://ws.${region}`,
  };
};
export type Endpoints = ReturnType<typeof endpointsOf>;

const readJson = async (url: string, signal: AbortSignal) => {
  try {
    const limit = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
    const response = await fetch(url, { credentials: "omit", signal: limit });
    const text = await replyText(response, longestAnswer, limit);
    return {
      body: response.ok ? parseFields(text ?? "") : undefined,
      url: response.url || url,
    };
  } catch {
    return { body: undefined, url };
  }
};

export interface LoadedAccount {
  body: Fields | undefined;
  /** An account can have a newer bot under another name. */
  handle: string;
}

/** Read the public settings of an account, from its service if the file is missing. */
export const loadAccount = async (
  settings: StartSettings,
  handle: string,
  signal: AbortSignal
): Promise<LoadedAccount> => {
  const { account, base, service } = endpointsOf(settings, handle);
  const file = await readJson(account, signal);
  if (file.body) {
    return { body: file.body, handle };
  }
  const { body, url } = await readJson(
    `${base}?ada_request_origin=embed`,
    signal
  );
  const source = unwrap(unwrap(body, "client"));
  const next = textOf(source.handle)?.toLowerCase();
  const isMoved =
    base === service &&
    new URL(url).origin === new URL(service).origin &&
    textOf(source.product_type) === "generative" &&
    textIn(fieldsIn(source, "alternativeBot"), "handle") === undefined &&
    next !== undefined &&
    handlePattern.test(next);
  return { body, handle: isMoved ? next : handle };
};

/** A share of the visitors sees the chat. The choice is kept in the browser. */
export const isRolledOut = (handle: string, share: number | undefined) => {
  if (share === undefined || share >= 1) {
    return true;
  }
  if (share <= 0) {
    return false;
  }
  const key = `ada-rollout-${handle}`;
  const text = readStorage(area, key)?.trim();
  const stored = text ? Number(text) : Number.NaN;
  const [kind, limit] = text?.split(":") ?? [];
  let position = Math.random();
  if (stored >= 0 && stored < 1) {
    position = stored;
  } else if (kind === "show" || kind === "hide") {
    // Older versions of the tag stored the outcome and the share.
    const border = Number(limit);
    position =
      kind === "show" ? position * border : border + position * (1 - border);
  }
  writeStorage(area, key, String(position));
  return position < share;
};

/** An account can send a part of its visitors to another bot. */
export const chooseHandle = (
  handle: string,
  body: Fields | undefined,
  override: number | undefined
) => {
  const source = unwrap(unwrap(body, "client"));
  const other = fieldsIn(source, "alternativeBot");
  const alternative = textIn(other, "handle")?.trim();
  const share = numberOf(other?.rollout) ?? 0;
  if (
    !alternative ||
    alternative === handle ||
    numberOf(source.rollout) === undefined
  ) {
    return handle;
  }
  const preview = new URLSearchParams(location.search)
    .get("adaBotHandleOverride")
    ?.trim();
  if (preview === handle || preview === alternative) {
    return preview;
  }
  if (
    share <= 0 ||
    !isRolledOut(handle, override ?? numberOf(source.rollout))
  ) {
    return handle;
  }
  if (share >= 1) {
    return alternative;
  }
  const all = parseFields(readStorage(area, storage)) ?? {};
  const assigned = fieldsOf(all.botAssignment);
  const known = textOf(assigned[handle]);
  let next = known;
  if (known !== "primary" && known !== "alternative") {
    next = Math.random() < share ? "alternative" : "primary";
  }
  if (next !== known) {
    writeStorage(
      area,
      storage,
      JSON.stringify({
        ...all,
        botAssignment: { ...assigned, [handle]: next },
      })
    );
  }
  return next === "alternative" ? alternative : handle;
};
