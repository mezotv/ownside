/** Base64 of the UTF-8 text. Klaviyo stores its cookie and tokens this way. */
export const encode = (text: string) => {
  const bytes = new TextEncoder().encode(text.replaceAll("\r\n", "\n"));
  return btoa(Array.from(bytes, (byte) => String.fromCodePoint(byte)).join(""));
};

export const decode = (text: string) => {
  try {
    const clean = text.replaceAll(/[^\w+/]/gu, "").replaceAll("_", "");
    const bytes = Uint8Array.from(
      atob(clean),
      (letter) => letter.codePointAt(0) ?? 0
    );
    return new TextDecoder().decode(bytes);
  } catch {
    return "";
  }
};
