import type { LayerValue } from "./values.js";
import { givenText, listOf, recordOf, textOf } from "./values.js";

const ports = new Map([
  ["http:", "80"],
  ["https:", "443"],
]);
/** Text that is no address counts as a path of the page. */
const parse = (text: string) =>
  URL.canParse(text, document.baseURI)
    ? new URL(text, document.baseURI)
    : new URL(document.baseURI);

export const withoutFragment = (text: string) => text.replace(/#.*$/su, "");
export const hostOf = (text: string, stripWww = false) => {
  const host = parse(text).hostname.toLowerCase();
  return stripWww ? host.replace(/^www\d*\./u, "") : host;
};

export interface QuerySettings {
  ignoreEmpty?: boolean;
  keys: readonly string[];
}
const decode = (text: string) => {
  const spaced = text.replaceAll("+", " ");
  try {
    return decodeURIComponent(spaced);
  } catch {
    return spaced;
  }
};
const readQuery = (text: string, { ignoreEmpty, keys }: QuerySettings) => {
  const pairs = parse(text)
    .search.slice(1)
    .split("&")
    .map((pair) => {
      const [name = "", ...rest] = pair.split("=");
      return { name: decode(name), value: decode(rest.join("=")) };
    });
  for (const key of keys) {
    const found = pairs.find(
      ({ name, value }) => name === key && !(ignoreEmpty && value === "")
    );
    if (found) {
      return found.value;
    }
  }
};

export interface AddressSettings {
  component: string;
  defaultPages?: readonly string[];
  query?: QuerySettings;
  stripWww?: boolean;
}

/** Read one part of an address. */
export const readAddress = (
  text: string,
  { component, defaultPages = [], query, stripWww }: AddressSettings
): string | undefined => {
  switch (component) {
    case "PROTOCOL": {
      return parse(text).protocol.replace(":", "");
    }
    case "HOST": {
      return hostOf(text, stripWww);
    }
    case "PORT": {
      const { port, protocol } = parse(text);
      return port || (ports.get(protocol) ?? "");
    }
    case "PATH": {
      const { pathname } = parse(text);
      const path = pathname.startsWith("/") ? pathname : `/${pathname}`;
      const parts = path.split("/");
      if (defaultPages.includes(parts.at(-1) ?? "")) {
        parts[parts.length - 1] = "";
      }
      return parts.join("/");
    }
    case "EXTENSION": {
      const parts = parse(text).pathname.split(".");
      return parts.length > 1 ? (parts.at(-1)?.split("/")[0] ?? "") : "";
    }
    case "FRAGMENT": {
      return parse(text).hash.slice(1);
    }
    case "QUERY": {
      return query
        ? readQuery(text, query)
        : parse(text).search.replace("?", "");
    }
    default: {
      return withoutFragment(text);
    }
  }
};

const belongsTo = (host: string, given: string) => {
  const domain = hostOf(
    /^https?:\/\//iu.test(given) ? given : `http://${given}`,
    true
  );
  return domain !== "" && (host === domain || host.endsWith(`.${domain}`));
};
/** Whether an address leaves the page's host and the domains that belong to it. */
export const isOutbound = (text: string, affiliated: LayerValue) => {
  if (text === "") {
    return false;
  }
  const host = hostOf(text, true);
  if (belongsTo(host, location.hostname)) {
    return false;
  }
  const domains = Array.isArray(affiliated)
    ? listOf(affiliated)
    : givenText(affiliated).replaceAll(/\s+/gu, "").split(",").filter(Boolean);
  return !domains.some((entry) => {
    const { domain, is_regex: isPattern } = recordOf(entry);
    if (entry instanceof RegExp) {
      return entry.test(host);
    }
    if (isPattern) {
      try {
        // oxlint-disable-next-line require-unicode-regexp -- Accounts write patterns that only the older syntax allows.
        return new RegExp(givenText(domain)).test(host);
      } catch {
        return false;
      }
    }
    return belongsTo(
      host,
      domain === undefined ? textOf(entry) : textOf(domain)
    );
  });
};
