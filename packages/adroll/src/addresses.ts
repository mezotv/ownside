import { fieldsOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** The parts of an address, with the names that AdRoll's `parseUri` returns. */
export interface AddressParts {
  anchor: string;
  authority: string;
  directory: string;
  file: string;
  host: string;
  password: string;
  path: string;
  port: string;
  protocol: string;
  query: string;
  queryKey: Record<string, string>;
  relative: string;
  source: string;
  user: string;
  userInfo: string;
}

const addressPattern =
  /^(?:(?![^:@]+:[^:@/]*@)(?<protocol>[^:/?#.]+):)?(?:\/\/)?(?<authority>[^/?#]*)(?<path>[^?#]*)(?:\?(?<query>[^#]*))?(?:#(?<anchor>.*))?/su;
const authorityPattern =
  /^(?:(?<userInfo>(?<user>[^:@]*):?(?<password>[^:@]*))@)?(?<host>[^:]*)(?::(?<port>\d*))?/u;

export const parseAddress = (address: string): AddressParts => {
  const parts = addressPattern.exec(address)?.groups ?? {};
  const { anchor = "", authority = "", path = "", query = "" } = parts;
  const owner = authorityPattern.exec(authority)?.groups ?? {};
  const slash = path.lastIndexOf("/") + 1;
  // A last part without a dot is a folder to AdRoll.
  const isFile = path.slice(slash).includes(".");
  const directory = isFile ? path.slice(0, slash) : path;
  const queryKey = Object.fromEntries(
    query
      .split("&")
      .map((pair) => pair.split("="))
      .flatMap(([name, ...value]) => (name ? [[name, value.join("=")]] : []))
  );
  return {
    anchor,
    authority,
    directory,
    file: isFile ? path.slice(slash) : "",
    host: owner.host ?? "",
    password: owner.password ?? "",
    path,
    port: owner.port ?? "",
    protocol: parts.protocol ?? "",
    query,
    queryKey,
    relative: `${path}${query && `?${query}`}${anchor && `#${anchor}`}`,
    source: address,
    user: owner.user ?? "",
    userInfo: owner.userInfo ?? "",
  };
};

export const hasParameter = (address: string, name: string) =>
  `&${address.split("?")[1] ?? ""}`.includes(`&${name}=`);

/** Put a parameter before the others. */
export const addParameter = (address: string, parameter: string) => {
  const question = address.indexOf("?");
  if (question !== -1) {
    const start = address.slice(0, question + 1);
    return `${start}${parameter}&${address.slice(question + 1)}`;
  }
  const [path = "", ...anchor] = address.split("#");
  return `${path}?${parameter}${anchor.map((part) => `#${part}`).join("")}`;
};

export type Pair = readonly [name: string, value: Value];
/** Join pairs as AdRoll does, from the last to the first and without encoding. */
export const joinPairs = (pairs: readonly Pair[]) =>
  pairs
    .toReversed()
    .map((pair) => pair.join("="))
    .join("&");
export const extendAddress = (address: string, pairs: readonly Pair[]) => {
  const query = joinPairs(pairs);
  if (!query) {
    return address;
  }
  if (!address.includes("?")) {
    return `${address}?${query}`;
  }
  return address.endsWith("&") || address.indexOf("?") === address.length - 1
    ? `${address}${query}`
    : `${address}&${query}`;
};

export const readParameter = (name: string, query: string) => {
  for (const pair of query.split("&")) {
    const [key = "", value] = pair.split("=");
    if (decodeURIComponent(key) === name) {
      return decodeURIComponent(String(value));
    }
  }
  return null;
};
export const queryOf = (values: Fields) =>
  new URLSearchParams(
    Object.entries(fieldsOf(values)).map(([name, value]) => [
      name,
      String(value),
    ])
  ).toString();
