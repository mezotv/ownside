import { memberOf } from "@ownside/core/forms";

const schema = /schema\.org/iu;
const person = /person/iu;
const wrap = (element: Element, body: string) => {
  const copy = memberOf(element, "cloneNode").call(element, false);
  if (!(copy instanceof Element)) {
    return "";
  }
  const shell = memberOf(copy, "outerHTML");
  const end = shell.lastIndexOf("</");
  return end === -1 ? shell : shell.slice(0, end) + body + shell.slice(end);
};

const structured = () => {
  const result: string[] = [];
  for (const script of document.querySelectorAll(
    'script[type="application/ld+json"]'
  )) {
    if (!schema.test(script.innerHTML)) {
      continue;
    }
    try {
      const data: null | string | number | boolean | { "@type"?: string } =
        JSON.parse(script.innerHTML);
      if (data && data instanceof Object && person.test(data["@type"] ?? "")) {
        result.push(
          wrap(script, JSON.stringify({ "@type": data["@type"], ph: true }))
        );
      } else if (!person.test(script.innerHTML)) {
        result.push(wrap(script, JSON.stringify(data)));
      }
    } catch {
      /* Skip malformed structured data. */
    }
  }
  return result.length ? result : undefined;
};

const insideItem = (element: Element) => {
  const parent = memberOf(element, "parentElement");
  return parent && memberOf(parent, "closest").call(parent, "[itemscope]");
};

const microdata = () => {
  const result: string[] = [];
  for (const item of document.querySelectorAll("[itemscope]")) {
    const type = memberOf(item, "getAttribute").call(item, "itemtype");
    if (!type || !schema.test(type) || insideItem(item)) {
      continue;
    }
    if (person.test(type)) {
      continue;
    }
    const properties = [
      ...memberOf(item, "querySelectorAll").call(item, "[itemprop]"),
    ]
      .filter(
        (field) =>
          !memberOf(field, "closest").call(field, "[itemtype*='Person' i]") &&
          !memberOf(field, "matches").call(field, "input,textarea,select") &&
          !memberOf(field, "querySelector").call(
            field,
            "input,textarea,select,[itemscope]"
          )
      )
      .map((field) => memberOf(field, "outerHTML"));
    if (properties.length) {
      result.push(wrap(item, properties.join("")));
    }
  }
  return result.length ? result : undefined;
};

export const metadata = (tid: string) => {
  const start = performance.now();
  const links = new Map<string, string>();
  for (const link of document.querySelectorAll(
    "head link[rel='alternate'][hreflang]"
  )) {
    const lang = link.getAttribute("hreflang");
    const href = link.getAttribute("href");
    if (lang && href) {
      links.set(lang, href);
    }
  }
  const canonical =
    document
      .querySelector('head link[rel="canonical"]')
      ?.getAttribute("href") || undefined;
  const og = Array.from(
    document.querySelectorAll('meta[property^="og:"]'),
    (element) => element.outerHTML
  ).join("");
  const jsonld = structured();
  const md = microdata();
  // Maintain the same property order as Pinterest's text/plain JSON endpoint.
  const alternates = {
    canonical,
    hreflang: links.size ? Object.fromEntries(links) : undefined,
  };
  const markup = {
    meta: og ? { og } : undefined,
    sdo: jsonld || md ? { jsonld, md } : undefined,
  };
  return JSON.stringify({
    urls: { loc: location.href, ...alternates },
    ...markup,
    aux: { micro_s: Math.round((performance.now() - start) * 1000) },
    tid,
  });
};
