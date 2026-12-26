export const withoutProtocol = (address: string) =>
  address.replace(/^(?:.+?:)?\/\//u, "");
export const withoutHash = (address: string) => address.split("#", 1)[0] ?? "";
export const withoutQuery = (address: string) => address.split("?", 1)[0] ?? "";
export const withoutSlash = (address: string) => address.replace(/\/$/u, "");

/** The address in the form that rules compare: lower case, no protocol or hash. */
export const pageAddress = () =>
  withoutSlash(
    withoutHash(withoutProtocol(globalThis.location.href.toLowerCase()))
  );

const escaped = (text: string) =>
  text.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`);
/** Read a raw query value. Names match in any case. */
export const queryValue = (
  name: string,
  address = globalThis.location.href.toLowerCase()
) =>
  new RegExp(`[?&]${escaped(name)}=(?<value>[^&#]*)`, "iu").exec(address)
    ?.groups?.value || null;
