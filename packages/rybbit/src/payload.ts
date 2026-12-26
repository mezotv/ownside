/** Cut text without splitting a surrogate pair. */
export const truncate = (text: string, limit: number) => {
  if (text.length <= limit) {
    return text;
  }
  const last = text.codePointAt(limit - 1) ?? 0;
  return text.slice(0, last > 0xff_ff ? limit - 1 : limit);
};

/** Hash routes such as #/cart and #!/cart are paths. Other fragments are optional. */
export const pagePath = ({ hash, pathname }: URL, fragments: boolean) => {
  const route = /^#!?(?<path>\/.*)$/su.exec(hash)?.groups?.path;
  return route ?? pathname + (fragments ? hash : "");
};

type PathMatcher = (path: string) => string | undefined;
/**
 * The address of a page in a recording, or undefined when nothing may be recorded there.
 * Rybbit's own script uses the path patterns for events only.
 */
export const recordedAddress = (
  url: URL,
  rules: {
    fragments: boolean;
    maskPath: PathMatcher;
    query: boolean;
    skipPath: PathMatcher;
  }
) => {
  const path = pagePath(url, rules.fragments);
  if (rules.skipPath(path) !== undefined) {
    return;
  }
  const mask = rules.maskPath(path);
  if (mask === undefined) {
    return url.href;
  }
  const separator = mask.startsWith("/") ? "" : "/";
  return `${url.origin}${separator}${mask}${rules.query ? url.search : ""}`;
};

const propertyPrefix = "data-rybbit-prop-";
/** Read event properties from data-rybbit-prop- attributes. */
export const readProperties = (element: Element) => {
  const properties: Record<string, string> = {};
  for (const { name, value } of element.attributes) {
    if (name.startsWith(propertyPrefix)) {
      properties[name.slice(propertyPrefix.length)] = value;
    }
  }
  return properties;
};
