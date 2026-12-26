/** The last place that a line of a stack trace names. */
const frame =
  /(?<lead>[(@]|\s+at\s+(?:\S+[\s@]+)?)(?<file>[^\s(@]\S*?)(?<place>(?::\d+)*\)?\s*)$/u;
const extensions = [
  "chrome-extension",
  "safari-extension",
  "moz-extension",
  "webkit-masked-url",
  "safari-web-extension",
];

export interface Place {
  column?: string | undefined;
  line?: string | undefined;
  uri: string;
}

/** Find the file, line and column that a stack trace names first. */
export const placeOf = (stack: string | null | undefined): Place | null => {
  for (const line of stack?.split("\n") ?? []) {
    const { file, place } = frame.exec(line)?.groups ?? {};
    if (file) {
      const [row, column] = place?.match(/\d+/gu) ?? [];
      return { column, line: row, uri: file };
    }
  }
  return null;
};

export const absolute = (uri: string) =>
  URL.canParse(uri, document.baseURI)
    ? new URL(uri, document.baseURI).href
    : uri;

/** Code in the page itself has the address of the page. */
export const nameInline = (uri: string, page = window.location.href) => {
  const [address = ""] = page.split("#");
  const file = address.split("/").pop();
  return uri && [page, address, file].includes(uri) ? "inline" : uri;
};

/** Change every address in a stack trace. */
export const mapStack = (stack: string, change: (uri: string) => string) =>
  stack
    .split("\n")
    .map((line) =>
      line.replace(
        frame,
        (_match, lead: string, file: string, place: string) =>
          `${lead}${change(file)}${place}`
      )
    )
    .join("\n");

const matchesDomain = (host: string, domain: string) =>
  host === domain || host.endsWith(`.${domain}`);

/** Tell if a crash comes from a list of domains, or undefined if that is unknown. */
export const comesFrom = (
  domains: readonly string[],
  stack: string | null | undefined,
  uri?: string | null
) => {
  const source = uri || placeOf(stack)?.uri;
  const address = source && absolute(source);
  const host =
    address && URL.canParse(address) ? new URL(address).host : undefined;
  return host
    ? domains.some((domain) => matchesDomain(host, domain))
    : undefined;
};

export const isExtension = (uri: string | undefined) => {
  const source = uri?.trim().toLowerCase();
  return extensions.some((scheme) => source?.startsWith(`${scheme}://`));
};
