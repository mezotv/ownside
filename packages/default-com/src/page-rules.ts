import { pagePath } from "./known-forms.js";
import { parseUrl } from "./protocol.js";

const blocked = [
  /^(?:log[-_]?in|sign[-_]?in|account|checkout|oauth)/iu,
  /^admin(?:[.;]|$)/iu,
];
const mostDecodings = 3;

const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};
/** A part of a path with everything that its encoding can hide. */
const readings = (part: string) => {
  const found = [part];
  let current = part;
  for (let count = 0; count < mostDecodings; count += 1) {
    const next = decode(current);
    if (next === current) {
      break;
    }
    found.push(...next.split(/[/\\]/u));
    current = next;
  }
  return found;
};

/** Read a path that can also be written as a whole address. */
export const pathOf = (text: string | undefined) => {
  const value = text?.trim();
  if (!value) {
    return;
  }
  return /^[a-z][\d+.a-z-]*:\/\//iu.test(value)
    ? parseUrl(value) && pagePath(new URL(value).pathname)
    : pagePath(value);
};
/** The page's own markup can turn off everything about forms. */
export const isFormless = () =>
  document.querySelector('meta[name="default:pixel"][content="noform"]') !==
  null;
/** Default never records pages for signing in, accounts and payments. */
export const isRecorded = () => {
  const path = pathOf(location.pathname) ?? location.pathname;
  const parts = path.split("/").flatMap(readings);
  return (
    !isFormless() &&
    !parts.some((part) => blocked.some((pattern) => pattern.test(part)))
  );
};
