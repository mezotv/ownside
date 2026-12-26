const digits =
  "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ-_";

/** One character of the alphabet that Google uses for consent states. */
export const consentDigit = (value: number) => digits.charAt(value);

const base64 = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (byte) => String.fromCodePoint(byte)).join(""));

export const webSafe = (bytes: Uint8Array) =>
  base64(bytes)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll(/[=]+$/gu, "");

export const encodeText = (text: string) =>
  webSafe(new TextEncoder().encode(text));

/** Linker values keep their padding as dots. */
export const encodeLinkerValue = (text: string) =>
  base64(new TextEncoder().encode(text))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", ".");

export const decodeLinkerValue = (text: string) => {
  const plain = text
    .replaceAll("-", "+")
    .replaceAll("_", "/")
    .replaceAll(".", "=");
  const bytes = Uint8Array.from(
    atob(plain),
    (character) => character.codePointAt(0) ?? 0
  );
  return new TextDecoder().decode(bytes);
};

/** Pack numbered flags into bytes, lowest bit first. */
export const encodeFlags = (flags: Iterable<number>) => {
  const bytes: number[] = [];
  for (const flag of flags) {
    const index = Math.floor(flag / 8);
    while (bytes.length <= index) {
      bytes.push(0);
    }
    const bit = 2 ** (flag % 8);
    const current = bytes[index] ?? 0;
    if (Math.floor(current / bit) % 2 === 0) {
      bytes[index] = current + bit;
    }
  }
  return webSafe(Uint8Array.from(bytes));
};

// oxlint-disable-next-line no-bitwise -- A checksum is defined in terms of bits.
const xor = (left: number, right: number) => (left ^ right) >>> 0;

const checksumTable = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let step = 0; step < 8; step += 1) {
    const half = Math.floor(value / 2);
    value = value % 2 === 1 ? xor(half, 0xed_b8_83_20) : half;
  }
  return value;
});

/** CRC-32 over character codes, in base 36. */
export const checksum = (text: string) => {
  let value = 0xff_ff_ff_ff;
  for (let index = 0; index < text.length; index += 1) {
    // oxlint-disable-next-line unicorn/prefer-code-point -- The protocol hashes UTF-16 units.
    const slot = xor(value, text.charCodeAt(index)) % 256;
    value = xor(Math.floor(value / 256), checksumTable[slot] ?? 0);
  }
  return xor(value, 0xff_ff_ff_ff).toString(36);
};

/** The hash that Google cookies have used since the first analytics script. */
export const cookieHash = (text: string) => {
  let hash = text ? 0 : 1;
  for (let index = text.length - 1; index >= 0; index -= 1) {
    // oxlint-disable-next-line unicorn/prefer-code-point -- The protocol hashes UTF-16 units.
    const code = text.charCodeAt(index);
    hash = ((hash * 64) % 0x10_00_00_00) + code + code * 0x40_00;
    const high = Math.floor((hash % 0x10_00_00_00) / 0x20_00_00);
    hash = high === 0 ? hash : xor(hash, high);
  }
  return hash;
};

export type Query = Record<string, string | undefined>;

/** Encode a query. Undefined members are left out. */
export const encodeQuery = (fields: Query) =>
  Object.entries(fields)
    .flatMap(([name, value]) =>
      value === undefined
        ? []
        : [`${encodeURIComponent(name)}=${encodeURIComponent(value)}`]
    )
    .join("&");

export const randomInteger = () => Math.round(Math.random() * 2_147_483_647);
