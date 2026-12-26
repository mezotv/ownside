import type { Value } from "@ownside/core/values";
import { isPresent, isText } from "@ownside/core/values";

export const isBlank = (value: Value) => !isText(value) || value.trim() === "";
export const trimmed = (value: Value) => (isText(value) ? value.trim() : "");

const special = /[.+?^${}()|[\]\\]/gu;
const wildcard = (pattern: string) =>
  new RegExp(`^${pattern.split("*").join(".*")}$`, "u");

/** Match a name against patterns in which `*` stands for any text. */
export const matchesName = (patterns: readonly string[], name: string) =>
  patterns.some((pattern) =>
    wildcard(pattern.replaceAll(special, String.raw`\$&`)).test(name)
  );

const comparable = (address: string, isProtocolKept: boolean) => {
  const bare = (
    isProtocolKept ? address : address.replace(/^https?:\/\//u, "")
  ).replace(/^www\./u, "");
  return bare.endsWith("/") ? bare.slice(0, -1) : bare;
};

export interface AddressMatch {
  isEvery?: boolean;
  isNegated?: boolean;
  isProtocolKept?: boolean;
}
/** Match an address against patterns. A final slash is optional on both sides. */
export const matchesAddress = (
  patterns: string | readonly string[],
  address: string,
  { isEvery, isNegated, isProtocolKept = false }: AddressMatch = {}
) => {
  const target = comparable(address, isProtocolKept);
  const hasSlash = address.endsWith("/");
  const matches = (pattern: string) => {
    const escaped = comparable(pattern, isProtocolKept).replaceAll(
      special,
      String.raw`\$&`
    );
    const found = wildcard(
      hasSlash ? escaped.replace("/*", "*") : escaped
    ).test(target);
    return found !== Boolean(isNegated);
  };
  const list = Array.isArray(patterns) ? patterns : [patterns];
  return isEvery ? list.every(matches) : list.some(matches);
};

const email =
  /^(?:[^<>()[\]\\.,;:\s@"]+(?:\.[^<>()[\]\\.,;:\s@"]+)*|".+")@(?:\[\d{1,3}(?:\.\d{1,3}){3}\]|(?:[a-z\-\d]+\.)+[a-z]{2,})$/iu;
export const isEmail = (text: string) => email.test(text);

/** Write parameters in order. Empty values keep only their name. */
export const queryOf = (parameters: Record<string, Value>) =>
  Object.entries(parameters)
    .map(([name, value]) =>
      isPresent(value) && value !== ""
        ? `${name}=${encodeURIComponent(String(value))}`
        : name
    )
    .join("&");

const digits = (length: number) =>
  Array.from({ length }, () => 1 + Math.floor(Math.random() * 9)).join("");
export const cacheKey = () => `${Date.now()}-${digits(4)}`;
export const createId = (productKey: string) =>
  `${productKey}-${Date.now()}-${digits(8)}`;

/** The product key at the start of a visitor or session ID. */
export const keyOfId = (id: string) =>
  (id.split(".", 1)[0] ?? "").split("-").slice(0, -2).join("-");
/** Channels of one product share visitors, so the channel part does not count. */
const productOf = (key: string) => {
  const parts = key.split("-");
  const kept = parts.filter((_, index) => index !== 2);
  return [...kept, ...(parts.length < 4 ? ["1"] : [])].join("-");
};
export const isSameProduct = (first: string, second: string) =>
  first === second || productOf(first) === productOf(second);
/** Keys of the web app channel end in 2. Other channels also track forms. */
export const isWebAppKey = (key: string) => key.split("-")[2] === "2";

/** Keys whose channel is 4 belong to web views of desktop apps. */
export const isDesktopKey = (key: string) => key.split("-")[2] === "4";

/** Decode a part of an address. A broken escape stays as it is. */
export const decoded = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};
