/** Parameters that name a visitor, a visit or a browser. */
const visitorParameter =
  /(?<lead>[?&])(?:__hs(?:fp|sc|tc)|hs(?:fp|sc|tc)|hutk)=[^&#]*/giu;

/** Take the visitor out of an address, and leave the rest of its text alone. */
export const withoutVisitor = (address: string) =>
  address
    .replaceAll(visitorParameter, "$<lead>")
    .replaceAll(/&{2,}/gu, "&")
    .replaceAll("?&", "?")
    .replaceAll(/[?&](?=#|$)/gu, "");

/** The links of the page, also in open shadow roots. */
const findLinks = (root: Document | ShadowRoot): HTMLAnchorElement[] => [
  ...root.querySelectorAll("a"),
  ...[...root.querySelectorAll("*")].flatMap(({ shadowRoot }) =>
    shadowRoot ? findLinks(shadowRoot) : []
  ),
];

/** Remember the links that carry a visitor, so that they can stop carrying it. */
export const createLinkRecord = () => {
  const links = new Map<HTMLAnchorElement, { after: string; before: string }>();
  const visitors = new Set<string>();
  return {
    /** Take the visitor out of every link, and out of the copies that a page made. */
    restore() {
      for (const [link, { after, before }] of links) {
        const address = link.getAttribute("href");
        if (address === after) {
          link.setAttribute("href", before);
        } else if (address !== null) {
          link.setAttribute("href", withoutVisitor(address));
        }
      }
      if (visitors.size > 0) {
        for (const link of findLinks(document)) {
          const address = link.getAttribute("href") ?? "";
          if ([...visitors].some((visitor) => address.includes(visitor))) {
            link.setAttribute("href", withoutVisitor(address));
          }
        }
      }
      links.clear();
      visitors.clear();
    },
    write(link: HTMLAnchorElement, after: string, visitor?: string) {
      const current = link.getAttribute("href") ?? "";
      const known = links.get(link);
      links.set(link, {
        after,
        before: known?.after === current ? known.before : current,
      });
      if (visitor) {
        visitors.add(visitor);
      }
      link.setAttribute("href", after);
    },
  };
};
export type LinkRecord = ReturnType<typeof createLinkRecord>;
