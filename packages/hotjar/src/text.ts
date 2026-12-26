const toBinary = (text: string) =>
  Array.from(new TextEncoder().encode(text), (byte) =>
    String.fromCodePoint(byte)
  ).join("");

/** Base64 of the UTF-8 text. */
export const encodeText = (text: string) => btoa(toBinary(text));

export const decodeText = (text: string) => {
  try {
    const bytes = Uint8Array.from(
      atob(text),
      (character) => character.codePointAt(0) ?? 0
    );
    return new TextDecoder().decode(bytes);
  } catch {
    // The page or an extension can write anything into the storage.
  }
};
