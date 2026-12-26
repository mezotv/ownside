import { gzipSync } from "@ownside/core/gzip";
import type { Value } from "@ownside/core/values";

const headLength = 10;
const tailLength = 8;
const modulus = 65_521;

/** The Adler-32 checksum that ends a zlib stream, as four bytes. */
const adler = (bytes: Uint8Array) => {
  let low = 1;
  let high = 0;
  for (const byte of bytes) {
    low = (low + byte) % modulus;
    high = (high + low) % modulus;
  }
  return [Math.floor(high / 256), high % 256, Math.floor(low / 256), low % 256];
};
const toBase64 = (bytes: Uint8Array) => {
  let text = "";
  for (const byte of bytes) {
    text += String.fromCodePoint(byte);
  }
  return btoa(text)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/[=]+$/u, "");
};
export const encodeText = (text: string) =>
  toBase64(new TextEncoder().encode(text));

/** Compress data into the zlib and base64url form of the `jzb` parameter. */
export const squeeze = (value: Value) => {
  const text = JSON.stringify(value) ?? "null";
  const packed = gzipSync(text);
  return toBase64(
    Uint8Array.from([
      0x78,
      0x9c,
      ...packed.subarray(headLength, packed.length - tailLength),
      ...adler(new TextEncoder().encode(text)),
    ])
  );
};

/** The CRC-32 checksum of a text. A gzip stream carries it near its end. */
export const checksumOf = (text: string) => {
  const packed = gzipSync(text);
  const tail = packed.length - tailLength;
  return new DataView(packed.buffer, packed.byteOffset).getUint32(tail, true);
};
