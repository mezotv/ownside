import type { Fields } from "@ownside/core/values";

export const sectionSelector =
  'section,[class*="shopify-section"],[id*="shopify-section"]';
const idPrefix = "shopify-section-";
const shortest = 1000;
const cooldown = 5000;

/** Words in the name of a section. The first group that matches wins. */
const kinds: readonly (readonly [string, RegExp])[] = [
  ["footer", /footer/u],
  ["header", /header|announcement|cookie/u],
  ["cart", /cart/u],
  ["search", /search/u],
  ["navigation", /menu|nav|breadcrumb|dock/u],
  ["newsletter", /newsletter|email[-_]signup/u],
  ["blog", /blog|article/u],
  [
    "recommendations",
    /recommendation|related|similar|recently[-_]viewed|complementary|suggestion/u,
  ],
  ["hero", /hero|banner|slideshow/u],
  ["product_grid", /collection|products|product[-_](?:grid|list)|bestseller/u],
  [
    "product_detail",
    /product|bundle|shop[-_]the[-_]look|specification|compare|comparison/u,
  ],
  [
    "social_proof",
    /testimonial|press|review|social|instagram|ugc|logo|trust|guarantee|community|stories/u,
  ],
  ["contact", /contact|faq/u],
  [
    "content",
    /text|story|editorial|brand[-_]intro|column|collapsible|marquee|content/u,
  ],
  [
    "media",
    /video|image|gallery|collage|carousel|media|photography|before[-_]after/u,
  ],
  ["main", /main/u],
];
const nameOf = ({ id }: Element, declared: string | undefined) => {
  if (declared) {
    return declared.toLowerCase();
  }
  if (!id.toLowerCase().startsWith(idPrefix)) {
    return "";
  }
  const name = id
    .slice(idPrefix.length)
    .replace(/^(?:template|sections|apps)--\d+__/iu, "");
  // Shopify adds a random part to the names of its sections.
  const random = /_(?<part>[A-Za-z0-9]{6,8})$/u.exec(name)?.groups?.part ?? "";
  return (
    /[A-Z0-9]/u.test(random) ? name.slice(0, -random.length - 1) : name
  ).toLowerCase();
};
/** Only elements of the page carry data, not drawings. */
const dataOf = (node: Element, name: string) =>
  node instanceof HTMLElement ? node.dataset[name] : undefined;
const describe = (node: Element): Fields => {
  const name = nameOf(node, dataOf(node, "sectionType"));
  const category = kinds.find(([, words]) => words.test(name))?.[0];
  return {
    attributes: Object.fromEntries(
      node
        .getAttributeNames()
        .map((key) => [key, node.getAttribute(key)] as const)
        .filter(([, value]) => value)
    ),
    category: category ?? "unclassified",
    tag_name: node.localName,
  };
};

/** Report sections that stay on the screen for a second or longer. */
export const watchSections = (
  signal: AbortSignal,
  prepare: (kind: "section_enter" | "section_leave", payload: Fields) => Fields,
  report: (signal: Fields) => void
) => {
  interface Visit {
    hash: string;
    start: number;
    entered: Fields;
  }
  const visits = new Map<Element, Visit>();
  const paused = new Map<Element, number>();
  const observer = new IntersectionObserver((entries) => {
    const now = Date.now();
    for (const { isIntersecting, target } of entries) {
      const visit = visits.get(target);
      if (isIntersecting && !visit && now >= (paused.get(target) ?? 0)) {
        const hash = crypto.randomUUID();
        const entered = prepare("section_enter", {
          hash,
          section: describe(target),
          start: now,
        });
        visits.set(target, { entered, hash, start: now });
      } else if (!isIntersecting && visit) {
        visits.delete(target);
        const dwell = now - visit.start;
        if (dwell >= shortest) {
          report(visit.entered);
          report(
            prepare(
              "section_leave",
              // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
              {
                hash: visit.hash,
                section: describe(target),
                end: now,
                dwell_time: dwell,
              }
            )
          );
          paused.set(target, now + cooldown);
        }
      }
    }
  });
  for (const node of document.querySelectorAll(sectionSelector)) {
    observer.observe(node);
  }
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
};
