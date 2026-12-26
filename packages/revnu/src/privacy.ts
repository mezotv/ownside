const emailLike = /[^\s/@]+@[^\s/@]+\.[^\s/@]+/iu;
const digitRun = /\+?\d[\d\s().-]{7,}\d/gu;
const punctuation = /[+\s().-]/u;
const redacted = "_redacted_";
const decodeLimit = 10;
const valueLimit = 128;
const clickIdLimit = 512;

/** Whatever follows one of these path segments is treated as a secret. */
const secretLabels = new Set([
  "auth",
  "callback",
  "confirm",
  "confirmation",
  "invite",
  "invitation",
  "magic",
  "password-reset",
  "password_reset",
  "passwordreset",
  "reset",
  "token",
  "verify",
  "verification",
]);

const phoneNumbers = (text: string) =>
  (text.match(digitRun) ?? []).filter((candidate) => {
    const { length } = candidate.replaceAll(/\D/gu, "");
    return length >= 10 && length <= 15;
  });

/** Undo repeated encoding, so that it cannot hide an address or a phone number. */
const decodePath = (path: string) => {
  let current = path;
  try {
    for (let round = 0; round < decodeLimit; round += 1) {
      const next = decodeURIComponent(current);
      if (next === current) {
        break;
      }
      current = next;
    }
  } catch {
    return;
  }
  return /%[\da-f]{2}/iu.test(current)
    ? undefined
    : current.replaceAll("\\", "/");
};

const cleanPath = (path: string) => {
  const decoded = decodePath(path);
  if (decoded === undefined) {
    return `/${redacted}`;
  }
  const result: string[] = [];
  const segments = decoded.split("/");
  for (const [index, segment] of segments.entries()) {
    const personal = emailLike.test(segment) || phoneNumbers(segment).length;
    result.push(personal ? redacted : encodeURIComponent(segment));
    if (secretLabels.has(segment.toLowerCase())) {
      if (segments.slice(index + 1).some(Boolean)) {
        result.push(redacted);
      }
      break;
    }
  }
  return result.join("/");
};

/** Keep the origin and a path without personal data. The query and fragment are dropped. */
export const cleanUrl = (address: string) => {
  if (!address) {
    return;
  }
  try {
    const { origin, pathname } = new URL(address, location.origin);
    return origin + cleanPath(pathname);
  } catch {
    // The page can report a referrer that is not a URL.
  }
};

const cleanText = (value: string | null | undefined) => {
  const text = value?.trim();
  const personal =
    !text ||
    emailLike.test(text) ||
    phoneNumbers(text).some((candidate) => punctuation.test(candidate));
  return personal ? undefined : text;
};

/** Campaign labels are shortened, and dropped if they look personal. */
export const cleanLabel = (value: string | null | undefined) =>
  cleanText(value)?.slice(0, valueLimit);

/** A shortened click ID matches nothing, so long ones are dropped. */
export const cleanClickId = (value: string | null | undefined) => {
  const text = cleanText(value);
  return text && text.length <= clickIdLimit ? text : undefined;
};
