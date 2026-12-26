import { getCookie, orgCookie } from "./jar.js";
import type { Logger } from "./logger.js";

const bytesOf = (text: string) => {
  const base64 = text.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
  return Uint8Array.from(binary, (character) => character.codePointAt(0) ?? 0);
};
export const bytesFromBase64 = bytesOf;
export const base64FromBytes = (bytes: Uint8Array) =>
  btoa(String.fromCodePoint(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

/** Read the visitor ID, which is field 1 of a Protocol Buffers message. */
const visitorField = (bytes: Uint8Array) => {
  let offset = 0;
  const integer = () => {
    let value = 0;
    for (let shift = 0; shift < 70; shift += 7) {
      const byte = bytes[offset];
      if (byte === undefined) {
        throw new Error("Invalid varint: buffer ended unexpectedly");
      }
      offset += 1;
      value += (byte % 128) * 2 ** shift;
      if (byte < 128) {
        return value;
      }
    }
    throw new Error("Invalid varint: too long");
  };
  while (offset < bytes.length) {
    const tag = integer();
    const wireType = tag % 8;
    if (wireType === 2) {
      const length = integer();
      const start = offset;
      offset += length;
      if (tag === 10) {
        return new TextDecoder().decode(bytes.slice(start, offset));
      }
    } else if (wireType === 0) {
      integer();
    } else if (wireType === 1 || wireType === 5) {
      offset += wireType === 1 ? 8 : 4;
    } else if (wireType > 5) {
      throw new Error(
        `Malformed kndctr cookie. Unknown wire type: ${wireType}`
      );
    }
  }
  throw new Error("No ECID found in cookie.");
};

/** The Experience Cloud ID (ECID) from the cookie that the service stores. */
export const storedVisitor = (orgId: string, logger: Logger) => {
  const name = orgCookie(orgId, "identity");
  const cookie = getCookie(name);
  if (!cookie) {
    return null;
  }
  try {
    return visitorField(bytesOf(decodeURIComponent(cookie)));
  } catch (error) {
    logger.warn(`Unable to decode ECID from ${name} cookie`, String(error));
    return null;
  }
};
