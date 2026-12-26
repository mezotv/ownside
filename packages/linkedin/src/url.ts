// RFC 3492, section 6.2. The browser URL API serializes hostnames as ASCII,
// while Website Actions reports the internationalized display form.
const labelPattern = /(?<=^|[./])xn--[a-z0-9-]{1,59}(?=$|[./:?#])/giu;
const escapedPoint = /%u(?<point>[a-f\d]{4})/giu;
const www = /^(?<scheme>https?:\/\/)?www\./iu;
const adapt = (increment: number, length: number, first: boolean) => {
  let delta = Math.floor(increment / (first ? 700 : 2));
  delta += Math.floor(delta / length);
  let bias = 0;
  while (delta > 455) {
    delta = Math.floor(delta / 35);
    bias += 36;
  }
  return bias + Math.floor((36 * delta) / (delta + 38));
};

const decode = (label: string) => {
  const encoded = label.slice(4).toLowerCase();
  const separator = encoded.lastIndexOf("-");
  const basic = separator > 0 ? encoded.slice(0, separator) : "";
  const output = [...basic];
  let cursor = basic.length ? separator + 1 : 0;
  let bias = 72;
  let offset = 0;
  let point = 128;
  if (cursor === encoded.length) {
    return label;
  }
  while (cursor < encoded.length) {
    const start = offset;
    let weight = 1;
    for (let step = 36; ; step += 36) {
      const code = encoded.codePointAt(cursor);
      if (code === undefined || code === 45) {
        return label;
      }
      cursor += 1;
      const digit = code >= 97 ? code - 97 : code - 22;
      offset += digit * weight;
      if (!Number.isSafeInteger(offset)) {
        return label;
      }
      const threshold = Math.min(26, Math.max(1, step - bias));
      if (digit < threshold) {
        break;
      }
      weight *= 36 - threshold;
    }
    const length = output.length + 1;
    bias = adapt(offset - start, length, start === 0);
    point += Math.floor(offset / length);
    if (point > 0x10_ff_ff || (point >= 0xd8_00 && point <= 0xdf_ff)) {
      return label;
    }
    offset %= length;
    output.splice(offset, 0, String.fromCodePoint(point));
    offset += 1;
  }
  const decoded = output.join("");
  try {
    // Reject invalid IDN labels, including control characters and bidi violations.
    return new URL(`https://${decoded}.test`).hostname ===
      `${label.toLowerCase()}.test`
      ? decoded
      : label;
  } catch {
    return label;
  }
};

export const displayLink = (url: string) =>
  url
    .replaceAll(escapedPoint, (raw: string, hex: string) => {
      const point = Number.parseInt(hex, 16);
      return point >= 0xd8_00 && point <= 0xdf_ff
        ? raw
        : encodeURI(String.fromCodePoint(point));
    })
    .replaceAll(labelPattern, decode);

export const displayPage = (url: string) => displayLink(url).replace(www, "$1");
