// Website Actions masks common personal identifiers in page and click context.
const masks: [RegExp, string][] = [
  [
    /(?<![\p{L}\p{M}\p{N}_.!#$%&'*+/=?^_`{|}~-])[\p{L}\p{M}\p{N}_.!#$%&'*+/=?^_`{|}~-]+(?:@|%40)[\p{L}\p{M}\p{N}_.-]+\.[\p{L}\p{M}\p{N}_-]+/gu,
    "***@***.***",
  ],
  [
    /\b(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\b/gu,
    "***.***.***.***",
  ],
  [/\b\d{4,7}(?:[ -]?\d{4,7}){2,5}(?:[ -]\d{1,2})?\b/gu, "****-****-****-****"],
  [
    /\b(?:\d{1,2}[-/]\d{1,2}[-/]\d{2,4}|\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}-[A-Z]{3,9}-\d{2,4})\b/giu,
    "**/**/****",
  ],
  [/(?<prefix>^|[ :])\d{5}-\d{4}\b/gu, "*****"],
  [
    /(?<prefix>^|[^\d.$-])(?:\+\d{1,3}[ .-]?)?(?:\(\d{2,5}\)[ .-]?)?(?=[\d. -]{1,29}[. -])\d(?:[ .-]?\d){6,14}(?!\d|-|\.\d)/gu,
    "***-***-****",
  ],
  [/(?<prefix>^|[ :])\d{5}\b/gu, "*****"],
  [/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/gu, "****-***-****"],
  [
    /\b(?:[A-Z]\d{12}|[A-Z]\d{3}-\d{3}-\d{2}-\d{3}-\d|[A-Z]\d{3}-?\d{4}-?\d{4,5}|[A-Z9]{5}\d{6}[A-Z9]{2}\d{1,2})\b/gu,
    "****-****-****",
  ],
  [
    /\b(?:[A-Z]{6}\d{2}[A-Z]\d{2}[A-Z0-9]{4}[A-Z]|\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2})\b/gu,
    "****************",
  ],
  [
    /\b(?:\d{3} \d{3} \d{4}|[1-9][A-CE-HJ-NPR-TY0-9]{3}-?[A-CE-HJ-NPR-TY][A-CE-HJ-NPR-TY0-9]{2}-?[A-CE-HJ-NPR-TY]{2}\d{2}|\d{9}[A-Z]{1,2}|[A-Z]\d{9})\b/gu,
    "***-**-***",
  ],
  [/\b(?:[A-Z]{2}\d{2}\s?[A-Z]{3}|\d[A-Z]{3}\d{3})\b/gu, "*******"],
];

/** Decoded text, with the place in the source that each code unit came from. */
interface View {
  ends: number[];
  starts: number[];
  text: string;
}
const layers = 3;
const escapes = /%u[\da-f]{4}|(?:%[\da-f]{2})+/giu;
const sequence = (run: string) => {
  const lead = Number.parseInt(run.slice(1, 3), 16);
  if (lead < 0xc0) {
    return run.slice(0, 3);
  }
  if (lead < 0xe0) {
    return run.slice(0, 6);
  }
  return run.slice(0, lead < 0xf0 ? 9 : 12);
};
const decodeSequence = (raw: string) => {
  if (/^%u/iu.test(raw)) {
    return String.fromCodePoint(Number.parseInt(raw.slice(2), 16));
  }
  try {
    return decodeURIComponent(raw);
  } catch {
    // Keep a malformed sequence as it is.
    return "";
  }
};

/** Remove one layer of percent encoding. In a form, a plus sign is a space. */
const decode = (view: View, form: boolean): View => {
  const { text } = view;
  const next: View = { ends: [], starts: [], text: "" };
  const query = form ? text.search(/[?#]/u) : -1;
  const add = (decoded: string, from: number, to: number) => {
    next.text += decoded;
    while (next.starts.length < next.text.length) {
      next.starts.push(view.starts[from] ?? 0);
      next.ends.push(view.ends[to - 1] ?? 0);
    }
  };
  const copy = (from: number, to: number) => {
    for (let index = from; index < to; index += 1) {
      const unit = text.charAt(index);
      const space = unit === "+" && query !== -1 && index > query;
      add(space ? " " : unit, index, index + 1);
    }
  };
  let position = 0;
  for (const { 0: match, index } of text.matchAll(escapes)) {
    copy(position, index);
    position = index;
    const end = index + match.length;
    while (position < end) {
      const rest = text.slice(position, end);
      const raw = /^%u/iu.test(rest) ? rest : sequence(rest);
      const decoded = decodeSequence(raw);
      if (decoded) {
        add(decoded, position, position + raw.length);
        position += raw.length;
      } else {
        copy(position, position + 3);
        position += 3;
      }
    }
  }
  copy(position, text.length);
  return next;
};

const escaped = /%(?:u[\da-f]{4}|[\da-f]{2})/iu;
const isEncoded = (text: string) => {
  const query = text.search(/[?#]/u);
  return escaped.test(text) || (query !== -1 && text.lastIndexOf("+") > query);
};
const viewsOf = (text: string) => {
  const units = Array.from({ length: text.length }, (_, index) => index);
  const raw = { ends: units.map((unit) => unit + 1), starts: units, text };
  const views: View[] = [raw];
  for (const form of [false, true]) {
    let view: View = raw;
    for (let layer = 0; layer < layers; layer += 1) {
      const next = decode(view, form);
      if (next.text === view.text) {
        break;
      }
      views.push(next);
      view = next;
    }
  }
  return views;
};

/** The parts of the source that match in any view. Overlapping parts are joined. */
const matchesIn = (views: View[], pattern: RegExp) => {
  const found = views.flatMap(({ ends, starts, text }) =>
    Array.from(text.matchAll(pattern), ({ 0: match, groups, index }) => ({
      end: ends[index + match.length - 1] ?? 0,
      start: starts[index + (groups?.prefix?.length ?? 0)] ?? 0,
    }))
  );
  const joined: typeof found = [];
  for (const range of found.toSorted((a, b) => a.start - b.start)) {
    const last = joined.at(-1);
    if (last && range.start < last.end) {
      last.end = Math.max(last.end, range.end);
    } else {
      joined.push(range);
    }
  }
  return joined;
};
/** Digits of an escape can look like the start of a number. Keep escapes whole. */
const afterEscape = (source: string, start: number) => {
  for (const offset of [1, 2]) {
    if (/^%[\da-f]{2}/iu.test(source.slice(Math.max(0, start - offset)))) {
      return start - offset + 3;
    }
  }
  return start;
};

const redactEncoded = (value: string) => {
  let source = value;
  let views = viewsOf(source);
  for (const [pattern, replacement] of masks) {
    const ranges = matchesIn(views, pattern);
    if (!ranges.length) {
      continue;
    }
    let result = "";
    let position = 0;
    for (const { end, start } of ranges) {
      result += source.slice(position, afterEscape(source, start));
      result += replacement;
      position = end;
    }
    source = result + source.slice(position);
    views = viewsOf(source);
  }
  return source;
};

/** Mask the text itself and what is left after decoding it. Keep the rest as it is. */
export const redact = (value: string) => {
  if (isEncoded(value)) {
    return redactEncoded(value);
  }
  let result = value;
  for (const [pattern, replacement] of masks) {
    result = result.replace(
      pattern,
      pattern.source.startsWith("(?<prefix>") ? `$1${replacement}` : replacement
    );
  }
  return result;
};
