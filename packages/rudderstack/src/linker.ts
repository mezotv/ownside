const separator = "*";
const key = /^[\w.-]+$/u;

const table = Array.from({ length: 256 }, (_unused, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    // eslint-disable-next-line no-bitwise -- A cyclic redundancy check works on bits.
    value = value & 1 ? 3_988_292_384 ^ (value >>> 1) : value >>> 1;
  }
  return value;
});
const checksum = (text: string) => {
  let value = -1;
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    // eslint-disable-next-line no-bitwise -- A cyclic redundancy check works on bits.
    value = (value >>> 8) ^ (table[(value ^ code) & 255] ?? 0);
  }
  // eslint-disable-next-line no-bitwise -- A cyclic redundancy check works on bits.
  return ((-1 ^ value) >>> 0).toString(36);
};

const isCurrent = (ids: string, expected: string) => {
  const browser = [
    navigator.userAgent,
    new Date().getTimezoneOffset(),
    navigator.language,
  ].join(separator);
  const minute = Math.floor(Date.now() / 60_000);
  return [minute, minute - 1].some(
    (time) => checksum([browser, time, ids].join(separator)) === expected
  );
};
const decode = (text: string) =>
  new TextDecoder().decode(
    Uint8Array.from(
      atob(text.endsWith("..") ? text.slice(0, -2) : text),
      (character) => character.codePointAt(0) ?? 0
    )
  );

/**
 * Read the anonymous ID that Google's AMP linker added to an address. The
 * checksum binds the value to this browser for about two minutes.
 */
export const anonymousIdFromLinker = (linker: string) => {
  const [release, expected, ...pairs] = linker.split(separator);
  if (
    Number(release) !== 1 ||
    !expected ||
    pairs.length < 2 ||
    pairs.length % 2 !== 0 ||
    !isCurrent(pairs.join(separator), expected)
  ) {
    return;
  }
  const values = new Map<string, string>();
  for (let index = 0; index < pairs.length; index += 2) {
    const name = pairs[index] ?? "";
    if (key.test(name)) {
      values.set(name, decode(pairs[index + 1] ?? ""));
    }
  }
  return values.get("rs_amp_id");
};
