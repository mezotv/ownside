const hidden = "[redacted]";
const tooDense =
  "[binary data redacted - not supported by PostHog MCP analytics]";
const textLimit = 2048;
const urlLimit = 8192;
const parameterLimit = 128;

const projectKey = /\bph[a-z]_[A-Za-z0-9_-]{20,}\b/gu;
const spaces = /[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/gu;
const email = /[\w.%+-]{1,64}@[A-Za-z0-9.-]{1,255}\.[A-Za-z]{2,24}/gu;
const octet = String.raw`(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)`;
const ipv4 = new RegExp(String.raw`\b(?:${octet}\.){3}${octet}\b`, "gu");
const ipv6 = /(?<![\w:])(?=[\da-f:]*:[\da-f:]*:)[\da-f:]{2,39}(?![\w:])/giu;
const socialSecurity = /\b\d{3}[ .-]\d{2}[ .-]\d{4}\b/gu;
const americanPhone =
  /(?<![\w+])(?:\+?1[ ./-]?)?(?:\(\d{3}\)[ ./-]?|\d{3}[ ./-])\d{3}[ ./-]\d{4}(?!\w)/gu;
const internationalPhone = /(?<!\w)\+\d{1,3}(?:[ ./()-]{0,2}\d){7,13}(?!\w)/gu;
const digitGroups = /(?<!\w)\d+(?:[ ./-]\d+)*(?!\w)/gu;
const address = /[a-z][a-z0-9+.-]{0,63}:[^\s<>"]+/giu;
const secretName =
  /(?:^|[-_./;])(?:auth|authorization|cookie|token|secret|password|passwd|pwd|credential|signature|sig|key|hmac|sas|bearer|jwt|session|sessionid)(?:[-_./;]|$)|^(?:api|access|private|refresh|client)-?(?:key|token|secret)$|^(?:code|AWSAccessKeyId|GoogleAccessId|Policy)$/iu;

const isIpv6 = (text: string) => URL.canParse(`http://[${text}]`);
/** The check digit that payment card numbers carry. */
const isCard = (digits: string) => {
  let sum = 0;
  for (const [index, digit] of [...digits].toReversed().entries()) {
    const value = Number(digit) * (index % 2 === 1 ? 2 : 1);
    sum += value > 9 ? value - 9 : value;
  }
  return sum % 10 === 0;
};
/** Find card numbers in digits that may be split by separators. */
const removeCards = (text: string) =>
  text.replaceAll(digitGroups, (run) => {
    const groups = [...run.matchAll(/\d+/gu)];
    let result = "";
    let position = 0;
    let first = 0;
    while (first < groups.length) {
      let digits = "";
      let last: RegExpExecArray | undefined;
      for (const group of groups.slice(first)) {
        digits += group[0];
        if (digits.length > 19) {
          break;
        }
        if (digits.length >= 13 && isCard(digits)) {
          last = group;
        }
      }
      if (last) {
        result += run.slice(position, groups[first]?.index) + hidden;
        position = last.index + last[0].length;
        first = groups.indexOf(last) + 1;
      } else {
        first += 1;
      }
    }
    return result + run.slice(position);
  });

const hidesValue = (name: string, value: string) =>
  secretName.test(name) ||
  (value.includes(";") &&
    value.split(";").some((part) => secretName.test(part.split("=")[0] ?? "")));

/** Remove secrets from the query, the fragment and the login part of a URL. */
const redactUrl = (given: string, depth: number): string => {
  const [, core = given, suffix = ""] =
    /^(?<core>.*?)(?<suffix>[.,;:!?)\]}']*)$/su.exec(given) ?? [];
  const url = given.length > urlLimit ? null : URL.parse(core);
  if (!url) {
    return hidden + suffix;
  }
  const redactQuery = (query: string) => {
    const values = new URLSearchParams();
    let changed = false;
    for (const [name, value] of new URLSearchParams(query)) {
      let safe = value.replaceAll(projectKey, hidden);
      if (hidesValue(name, value)) {
        safe = hidden;
      } else if (depth === 0) {
        safe = safe.replaceAll(address, (nested) => redactUrl(nested, 1));
      } else if (safe.search(address) !== -1) {
        safe = hidden;
      }
      changed ||= safe !== value;
      values.append(name, safe);
    }
    return { changed, text: values.toString() };
  };
  const fragment = url.hash.slice(1);
  const parameters = Math.max(
    url.search.split("&").length,
    fragment.split("&").length
  );
  if (parameters > parameterLimit) {
    return hidden + suffix;
  }
  let changed = false;
  if (url.username || url.password) {
    url.username = hidden;
    url.password = "";
    changed = true;
  }
  const query = redactQuery(url.search);
  if (query.changed) {
    url.search = query.text;
    changed = true;
  }
  if (fragment.includes("=")) {
    const start = fragment.indexOf("?") + 1;
    const parts = redactQuery(fragment.slice(start));
    if (parts.changed) {
      url.hash = fragment.slice(0, start) + parts.text;
      changed = true;
    }
  }
  return (changed ? url.href : core) + suffix;
};

const isDense = (text: string) =>
  text.length >= 10_240 &&
  /^(?:data:[^,\s]*;base64,)?[A-Za-z0-9+/_\n\r-]+=*$/iu.test(text);

/** Cut long text between words, so that no part of a secret remains. */
const shorten = (text: string) =>
  text.length > textLimit * 4
    ? text.slice(0, textLimit * 4).replace(/\S+$/u, "")
    : text;

/** Remove secrets and personal data from text that an AI agent wrote. */
export const redactToolText = (given: string) => {
  if (isDense(given)) {
    return tooDense;
  }
  return removeCards(
    shorten(given)
      .replaceAll(projectKey, hidden)
      .replaceAll(spaces, " ")
      .replaceAll(email, hidden)
      .replaceAll(ipv4, hidden)
      .replaceAll(ipv6, (text) => (isIpv6(text) ? hidden : text))
  )
    .replaceAll(socialSecurity, hidden)
    .replaceAll(americanPhone, hidden)
    .replaceAll(internationalPhone, hidden)
    .replaceAll(address, (url) => redactUrl(url, 0))
    .slice(0, textLimit);
};
