const decodeStrict = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    // Malformed escapes are common in campaign links.
  }
};

/** Decode a value, or only its path when the query holds malformed escapes. */
export const decode = (value: string) => {
  const whole = decodeStrict(value);
  if (whole !== undefined) {
    return whole;
  }
  const index = value.indexOf("?");
  const path = index === -1 ? undefined : decodeStrict(value.slice(0, index));
  return path === undefined ? value : path + value.slice(index);
};

export const parsePairs = (text: string, separator = "=") => {
  const pairs = new Map<string, string>();
  for (const part of text.split("&")) {
    const index = part.indexOf(separator);
    if (index !== -1) {
      pairs.set(
        decode(part.slice(0, index)),
        decode(part.slice(index + separator.length))
      );
    }
  }
  return pairs;
};

export const queryPairs = (address: string) => {
  try {
    return parsePairs(new URL(address, location.href).search.slice(1));
  } catch {
    return new Map<string, string>();
  }
};

export type Fields = [name: string, value: string | number | undefined][];

export const encodeFields = (fields: Fields) =>
  fields
    .filter(([, value]) => value !== undefined)
    .map(
      ([name, value]) =>
        `${encodeURIComponent(name)}=${encodeURIComponent(value ?? "")}`
    )
    .join("&");
