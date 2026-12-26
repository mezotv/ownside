const word = "px-auto-resolve";
const token = `$${word}`;
const prefix = `${token}-prefix`;
const whole = `${token}-current-url`;

/** Fill each placeholder with the part of the current text at the same position. */
const fill = (current: string, pattern: string, separator: string) => {
  if (!pattern || !current || pattern === separator) {
    return pattern === separator ? "" : pattern;
  }
  if (pattern === token || pattern === separator + token) {
    return current.startsWith(separator) ? current.slice(1) : current;
  }
  const known = current.split(separator);
  return pattern
    .split(separator)
    .map((part, index) => (part === token ? (known[index] ?? part) : part))
    .filter(Boolean)
    .join(separator);
};
const decode = (text: string) => decodeURIComponent(text);
const hostOf = ({ hostname, host, port }: URL) =>
  decode(port === "80" || port === "443" ? hostname : host);
const partsOf = (address: URL) => {
  const isRoute =
    /^#!?\//u.test(address.hash) && address.pathname.endsWith("/");
  return {
    hash: isRoute ? "" : address.hash,
    path: decode(address.pathname + (isRoute ? address.hash : "")),
  };
};
const fillQuery = (current: string, pattern: string) => {
  if (!current) {
    return pattern.slice(1);
  }
  const known = decode(current).slice(1).split("&");
  return decode(pattern)
    .slice(1)
    .split("&")
    .map((pair, index) => fill(known[index] ?? "", pair, "="))
    .join("&");
};
const isPath = (hash: string) => !hash.startsWith("#/") && hash.includes("/");
const split = (hash: string) => hash.replace("/", "#");
const fillHash = (current: string, pattern: string) => {
  const filled = fill(
    isPath(current) ? split(current) : current,
    isPath(pattern) ? split(pattern) : pattern,
    "#"
  );
  return isPath(pattern) ? filled.replace("#", "/") : filled;
};
/** Keep the origin and as much of the address as the rest does not replace. */
const fillPrefix = (address: string, rest: string) => {
  const current = new URL(address);
  const { pathname, protocol, search } = current;
  const origin = `${protocol}//${hostOf(current)}`;
  switch (rest[0]) {
    case "/": {
      return origin + rest;
    }
    case "?": {
      return origin + pathname + rest;
    }
    case "#": {
      return origin + pathname + search + rest;
    }
    default: {
      return address;
    }
  }
};

/** Resolve an address in which parts come from the current page. */
export const resolveAddress = (address: string, pattern: string): string => {
  if (pattern.startsWith(whole)) {
    return address + pattern.slice(whole.length);
  }
  if (pattern.startsWith(prefix)) {
    return fillPrefix(address, pattern.slice(prefix.length));
  }
  if (!pattern.includes(word)) {
    return pattern;
  }
  if (pattern === token) {
    return address;
  }
  const current = new URL(address);
  const target = new URL(
    pattern.startsWith(token) ? `${current.protocol}//${pattern}` : pattern,
    address
  );
  const from = partsOf(current);
  const to = partsOf(target);
  const path = fill(from.path, to.path, "/");
  const query =
    current.search || (target.search && target.search !== `?${token}`)
      ? fillQuery(current.search, target.search)
      : "";
  const hash = fillHash(from.hash, to.hash);
  return [
    target.protocol,
    "//",
    fill(hostOf(current), hostOf(target), "."),
    path || to.path === "/" ? `/${path}` : "",
    query ? `?${query}` : "",
    hash ? `#${hash.replace(/^#/u, "")}` : "",
  ].join("");
};
