/** Tell text apart from the other forms that an option accepts. */
export const isString = <Item>(value: Item | string): value is string =>
  Object.prototype.toString.call(value) === "[object String]";

const reserved = /[!'()*~]/gu;

/** Encode a value the way that every Adobe service expects. */
export const escapeText = (text: string) =>
  encodeURIComponent(text).replaceAll(
    reserved,
    (letter) => `%${letter.codePointAt(0)?.toString(16).toUpperCase()}`
  );

export const unescapeText = (text: string) => {
  const spaced = text.replaceAll("+", " ");
  try {
    return decodeURIComponent(spaced);
  } catch {
    // Old cookies and links can hold single bytes instead of UTF-8.
    return spaced.replaceAll(/%(?<code>[\da-f]{2})/giu, (_, code: string) =>
      String.fromCodePoint(Number.parseInt(code, 16))
    );
  }
};

/** Read one parameter of an address. `present` also reports a name without a value. */
export const queryParameter = (
  name: string,
  address: string,
  delimiter = "&",
  distinguishMissing = false
) => {
  const start = address.indexOf("?");
  if (!name || start === -1) {
    return "";
  }
  let query = `${delimiter}${address.slice(start + 1)}${delimiter}`;
  const bare = query.includes(`${delimiter}${name}${delimiter}`);
  const assigned = query.includes(`${delimiter}${name}=${delimiter}`);
  if (!distinguishMissing || !(bare || assigned)) {
    const hash = query.indexOf("#");
    if (hash !== -1) {
      query = query.slice(0, hash) + delimiter;
    }
    const found = query.indexOf(`${delimiter}${name}=`);
    if (found === -1) {
      return "";
    }
    const value = query.slice(found + delimiter.length + name.length + 1);
    return unescapeText(value.slice(0, value.indexOf(delimiter)));
  }
};

const searchParameters = [
  ["google", ["q", "ie", "start", "search_key", "word", "kw", "cd"]],
  ["yahoo.co", ["p", "ei"]],
  ["baidu.", ["wd", "word"]],
] as const;
const originPattern = /^(?:https?:\/\/)?(?<host>[^/]+)/iu;
const longest = 255;

/** Keep the search terms of a long referrer inside the part that is stored. */
export const shortenReferrer = (referrer: string) => {
  const mark = referrer.indexOf("?");
  if (referrer.length <= longest || mark <= 0) {
    return referrer;
  }
  const address = referrer.slice(0, mark);
  const query = referrer.slice(mark + 1);
  const match = originPattern.exec(address);
  const origin = match?.[0] ?? address;
  const path = address.slice(origin.length);
  const host = match?.groups?.host?.toLowerCase() ?? "";
  const names: readonly string[] | undefined =
    path && query
      ? searchParameters.find(([engine]) => host.includes(engine))?.[1]
      : undefined;
  if (!names) {
    return referrer;
  }
  const pairs = query.split("&");
  if (pairs.length < 2) {
    return referrer;
  }
  const isTerm = (pair: string) => {
    const [name = ""] = pair.split("=");
    return pair.indexOf("=") > 0 && names.includes(name);
  };
  const terms = pairs.filter(isTerm);
  const rest = pairs.filter((pair) => !isTerm(pair));
  const ordered =
    terms.length && rest.length ? [...terms, ...rest].join("&") : query;
  const trailing = terms.length && rest.length ? rest.join("&").length : 0;
  const room = longest - 2 - (ordered.length - trailing) - origin.length;
  return `${origin}${room > 0 ? path.slice(0, room) : ""}?${ordered}`;
};

/** The visitor's clock: `day/month/year hours:minutes:seconds weekday offset`. */
export const clockText = (date: Date) =>
  `${date.getDate()}/${date.getMonth()}/${date.getFullYear()} ${date.getHours()}:${date.getMinutes()}:${date.getSeconds()} ${date.getDay()} ${date.getTimezoneOffset()}`;

const pad = (value: number, size = 2) => String(value).padStart(size, "0");
/** An ISO time with a separate offset, for destinations. */
export const zonedText = (date: Date) => {
  const offset = date.getTimezoneOffset();
  const absolute = new Date(Math.abs(offset) * 60_000);
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${offset > 0 ? "-" : "+"}${pad(absolute.getUTCHours())}:${pad(absolute.getUTCMinutes())}`;
};

export const randomInteger = (limit: number) =>
  Math.floor(Math.random() * limit);

const hexadecimal = (first: number) =>
  Array.from({ length: 16 }, (_, index) =>
    randomInteger(index ? 16 : first)
      .toString(16)
      .toUpperCase()
  ).join("");
export const fallbackVisitorId = () => `${hexadecimal(8)}-${hexadecimal(4)}`;

const spacing = /\s+/gu;
/** Collapse the spacing of text on the page. */
export const tidyText = (text: string) => text.replaceAll(spacing, " ").trim();
