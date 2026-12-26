const encoded = /%(?<code>[\da-f]{2})/giu;
const unreserved = /^[\w.~-]$/u;
const special = /[.+?^${}()|[\]\\/]/gu;

/** Decode characters that need no encoding and join repeated slashes. */
const normalizePath = (path: string) =>
  path
    .replaceAll(encoded, (match, code: string) => {
      const character = String.fromCodePoint(Number.parseInt(code, 16));
      return unreserved.test(character) ? character : match;
    })
    .replaceAll(/\/{2,}/gu, "/");

const segmentMatches = (pattern: string, segment: string) => {
  const source = pattern
    .split("*")
    .map((text) => text.replaceAll(special, String.raw`\$&`))
    .join(".*");
  return new RegExp(`^${source}$`, "isu").test(segment);
};

const applyMask = (segments: string[], pattern: string) => {
  const parts = (
    pattern.length > 1 ? pattern.replace(/\/$/u, "") : pattern
  ).split("/");
  const masked: string[] = [];
  for (const [index, part] of parts.entries()) {
    if (part === "**") {
      if (segments.slice(index).some(Boolean)) {
        masked.push("*");
      }
      return masked.join("/") || "/";
    }
    const segment = segments[index];
    if (segment === undefined || !segmentMatches(part, segment)) {
      return;
    }
    masked.push(part);
  }
  return [...masked, ...segments.slice(parts.length)].join("/");
};

/** Replace the parts of a path that the first matching pattern marks with a star. */
export const maskPath = (path: string, patterns: readonly string[] = []) => {
  const segments = normalizePath(path).split("/");
  for (const pattern of patterns) {
    const masked = pattern.includes("*")
      ? applyMask(segments, normalizePath(pattern))
      : undefined;
    if (masked !== undefined) {
      return masked;
    }
  }
  return path;
};

const isSkipped = (path: string, pattern: string) => {
  const target = normalizePath(path).toLowerCase();
  const rule = normalizePath(pattern).toLowerCase();
  const star = rule.indexOf("*");
  if (rule === target || star === -1) {
    return rule === target;
  }
  if (/^\*+$/u.test(rule.slice(star))) {
    return target.startsWith(rule.slice(0, star));
  }
  const segments = target.split("/");
  const parts = rule.split("/");
  const open = parts.indexOf("**");
  const compared = open === -1 ? parts : parts.slice(0, open);
  return (
    (open !== -1 || parts.length === segments.length) &&
    compared.every((part, index) => {
      const segment = segments[index];
      return segment !== undefined && segmentMatches(part, segment);
    })
  );
};

const hashRoute = /^#(?<bang>!?)(?<path>\/[^?#]*)/u;
/** Read the path from the fragment of a page that routes with fragments. */
export const hashPath = (hash: string) => hashRoute.exec(hash)?.groups?.path;

const maskHash = (hash: string, patterns: readonly string[] | undefined) => {
  const { bang = "", path } = hashRoute.exec(hash)?.groups ?? {};
  return path === undefined ? "" : `#${bang}${maskPath(path, patterns)}`;
};

export interface SkipRules {
  skipPatterns?: readonly string[];
  trackHashChanges?: boolean;
}
export const isSkippedPage = (
  { hash, pathname }: Pick<URL, "hash" | "pathname">,
  { skipPatterns = [], trackHashChanges = false }: SkipRules
) => {
  const route = trackHashChanges ? hashPath(hash) : undefined;
  return skipPatterns.some(
    (pattern) =>
      isSkipped(pathname, pattern) ||
      (route !== undefined && isSkipped(route, pattern))
  );
};

export interface AddressRules {
  /** Keep the path in the fragment. */
  keepHash?: boolean;
  /** Patterns apply to this origin only. */
  origin?: string;
  patterns: readonly string[] | undefined;
  /** Resolve relative addresses against this page. */
  relativeTo?: string;
}

const isWeb = ({ protocol }: URL) =>
  protocol === "http:" || protocol === "https:";

const cleanRelative = (
  address: string,
  { patterns, relativeTo }: AddressRules
) => {
  const [path = ""] = address.split(/[?#]/u, 1);
  if (relativeTo === undefined || !URL.canParse(path, relativeTo)) {
    return "";
  }
  const { pathname } = new URL(path, relativeTo);
  const masked = maskPath(pathname, patterns);
  return masked === pathname ? path : masked;
};

/** Remove credentials, the query and the fragment from an address, and mask its path. */
export const cleanAddress = (address: string, rules: AddressRules): string => {
  const { keepHash = false, origin, patterns } = rules;
  const isPath = /^\/(?!\/)/u.test(address);
  if (!isPath && !/^[a-z][a-z\d+.-]*:|^\//iu.test(address)) {
    return cleanRelative(address, rules);
  }
  const base = isPath ? "https://relative.invalid" : undefined;
  if (!URL.canParse(address, base)) {
    return "";
  }
  const url = new URL(address, base);
  if (!isWeb(url)) {
    return "";
  }
  const applied =
    isPath || origin === undefined || url.origin === origin
      ? patterns
      : undefined;
  const path =
    maskPath(url.pathname, applied) +
    (keepHash ? maskHash(url.hash, applied) : "");
  return isPath ? path : url.origin + path;
};

/** Clean every address in an error message or stack. Line numbers stay. */
export const cleanText = (text: string, rules: AddressRules) =>
  text.replaceAll(/\bhttps?:\/\/[^\s"'<>]+/giu, (match) => {
    const [ending = ""] = /[)\]}.,;!]+$/u.exec(match) ?? [];
    const address = match.slice(0, match.length - ending.length);
    const [position = ""] = /(?::\d+){1,2}$/u.exec(address) ?? [];
    const file = address.slice(0, address.length - position.length);
    return file.includes("/", 8)
      ? cleanAddress(file, rules) + position + ending
      : cleanAddress(address, rules) + ending;
  });

/** Keep only the origin and path of a web address. */
export const withoutQuery = (address: string) => {
  if (!URL.canParse(address)) {
    return "";
  }
  const url = new URL(address);
  return isWeb(url) ? url.origin + url.pathname : "";
};

/** Find an address on one of these domains, or on a subdomain, other than this site. */
export const linkedAddress = (
  address: string,
  domains: readonly string[],
  origin: string
) => {
  if (!URL.canParse(address, origin)) {
    return;
  }
  const url = new URL(address, origin);
  const hostname = url.hostname.toLowerCase();
  const isLinked = domains.some((domain) => {
    const [name = ""] = domain
      .trim()
      .toLowerCase()
      .replace(/^[a-z][a-z\d+.-]*:\/\//u, "")
      .split(/[/:?#]/u, 1);
    const suffix = name.replace(/^\.+/u, "");
    return suffix && (hostname === suffix || hostname.endsWith(`.${suffix}`));
  });
  return isWeb(url) && url.origin !== origin && isLinked ? url : undefined;
};
