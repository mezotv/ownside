import { isCallable } from "@ownside/core/callable";
import type { Value } from "@ownside/core/values";
import { fieldsOf, isFields, listOf } from "@ownside/core/values";

import type { UrlTransform } from "./settings.js";

const actions: Record<UrlTransform["attr"], UrlTransform["action"][]> = {
  hash: ["Replace", "Clear"],
  hostname: ["Replace"],
  href: ["Replace", "ForceSecure"],
  pathname: ["Replace", "Clear", "AddTo"],
  protocol: ["ForceSecure"],
  search: ["AllowOnlyKeys", "ExcludeKeys", "AddTo", "Replace", "Clear"],
};
const needsData = new Set(["AddTo", "AllowOnlyKeys", "ExcludeKeys", "Replace"]);
const targets = new Set(["all", "attribute", "both", "location", "network"]);

/** Reject a transform that could not work, as the original does. */
export const checkTransform = (transform: UrlTransform) => {
  const known = Object.hasOwn(actions, transform.attr)
    ? actions[transform.attr]
    : undefined;
  if (!known) {
    throw new Error(
      `Invalid attribute "${transform.attr}". Valid attributes are: ${Object.keys(actions).join(", ")}.`
    );
  }
  if (!known.includes(transform.action)) {
    throw new Error(
      `Invalid action "${transform.action}" for attribute "${transform.attr}". Valid actions are: ${known.join(", ")}.`
    );
  }
  if (needsData.has(transform.action) && transform.data === undefined) {
    throw new Error(`Action "${transform.action}" requires a "data" property.`);
  }
  if (
    (transform.action === "AllowOnlyKeys" ||
      transform.action === "ExcludeKeys") &&
    !Array.isArray(transform.data) &&
    !isCallable(transform.data)
  ) {
    throw new Error(
      `Action "${transform.action}" requires "data" to be an array of strings or a function returning an array of strings.`
    );
  }
  return transform;
};
export const targetsOf = ({ target }: UrlTransform) => {
  const asked = Array.isArray(target) ? target : [target ?? "location"];
  const valid = asked.filter((name) => targets.has(name));
  return valid.length > 0 ? valid : ["location"];
};

const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};
/** Keep or drop parameters. Values end up decoded, as the original leaves them. */
const selectParameters = (
  query: string,
  names: readonly string[],
  drop: boolean
) => {
  if (drop && names.includes("*")) {
    return "";
  }
  const kept = new Map<string, string>();
  for (const pair of query.split("&")) {
    const [name = "", value = ""] = pair.split("=");
    const isListed =
      names.includes(name) ||
      (drop && names.includes(decode(name.replaceAll("+", " "))));
    if (name && isListed !== drop) {
      kept.set(name, decode(value));
    }
  }
  return [...kept]
    .map(([name, value]) => (value ? `${name}=${value}` : name))
    .join("&");
};
const queryOf = (address: string) => {
  const start = address.indexOf("?");
  const hash = address.indexOf("#");
  if (start === -1 || (hash !== -1 && hash < start)) {
    return "";
  }
  return address.slice(start + 1, hash === -1 ? undefined : hash);
};
export const filterQuery = (
  address: string,
  names: readonly string[] | undefined,
  drop = false,
  query = queryOf(address)
) => {
  if (!names || !query) {
    return address;
  }
  const start = address.indexOf(query);
  const next = selectParameters(query, names, drop);
  const head = address.slice(0, start);
  return `${next ? head : head.replace(/\?$/u, "")}${next}${address.slice(start + query.length)}`;
};
/** Add parameters to an address, before its fragment. */
export const addParameters = (
  address: string,
  values: Value,
  fragment?: Value
) => {
  const [base = "", hash] = address.split("#", 2);
  const parts = Array.isArray(values)
    ? values.map((value) => encodeURIComponent(String(value)))
    : Object.entries(fieldsOf(values)).map(
        ([name, value]) =>
          `${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`
      );
  const end = fragment === undefined ? hash : String(fragment);
  const joint = base.includes("?") ? "&" : "?";
  return `${base}${parts.length > 0 ? `${joint}${parts.join("&")}` : ""}${end ? `#${end}` : ""}`;
};

const texts = (value: Value) => listOf(value).map(String);
const valueAt = (address: URL, name: UrlTransform["attr"]) => address[name];
const applyTransform = (address: URL, { action, attr, data }: UrlTransform) => {
  const value = isCallable(data) ? data(valueAt(address, attr), address) : data;
  const next = new URL(address);
  switch (action) {
    case "AllowOnlyKeys": {
      return new URL(filterQuery(next.href, texts(value)));
    }
    case "ExcludeKeys": {
      return new URL(filterQuery(next.href, texts(value), true));
    }
    case "AddTo": {
      if (attr === "pathname") {
        next.pathname = `${next.pathname.replace(/\/$/u, "")}/${String(value).replace(/^\//u, "")}`;
        return next;
      }
      return isFields(value) || Array.isArray(value)
        ? new URL(addParameters(next.href, value))
        : next;
    }
    case "Clear": {
      next[attr] = attr === "pathname" ? "/" : "";
      return next;
    }
    case "ForceSecure": {
      return new URL(next.href.replace(/^[^/]*:\/\/\/?/u, "https://"));
    }
    default: {
      if (attr === "href") {
        return new URL(String(value));
      }
      next[attr] = String(value);
      return next;
    }
  }
};
export const applyTransforms = (address: URL, transforms: UrlTransform[]) => {
  let next = address;
  for (const transform of transforms) {
    next = applyTransform(next, transform);
  }
  return next;
};
