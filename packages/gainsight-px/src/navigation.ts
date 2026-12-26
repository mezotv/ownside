const protocols = new Set(["http:", "https:", "mailto:", "tel:"]);
/**
 * Whether PX can lead people to an address. The account writes these addresses, and
 * one with `javascript:` would run code in the page.
 */
export const canVisit = (address: string) =>
  protocols.has(URL.parse(address, document.baseURI)?.protocol ?? "");
