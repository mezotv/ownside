import { readStructuredData } from "@ownside/core/automation";
import { memberOf } from "@ownside/core/forms";
import { observeHistory } from "@ownside/core/navigation";

const clean = (value: string) =>
  value.trim().replaceAll(/\s+/gu, " ").slice(0, 256);

const graphKey =
  /^(?:og|product|music|video|article|book|profile|website|twitter):/u;
const schema =
  /^(?:https?:\/\/schema\.org\/)?(?:Product|Offer|AggregateOffer)$/u;
const commerceFields = new Set([
  "name",
  "sku",
  "image",
  "brand",
  "description",
  "price",
  "priceCurrency",
  "availability",
  "productID",
  "url",
  "category",
  "gtin",
  "mpn",
]);
const clip = (text: string) => text.trim().slice(0, 500);

interface Product {
  "@type"?: string;
  "@context"?: string;
}

const jsonProducts = (json: readonly string[]) => {
  if (json.join("").length > 30_000) {
    return "[]";
  }
  const products = [];
  for (const source of json) {
    const item: Product | null = JSON.parse(source);
    if (
      !item ||
      !item["@type"] ||
      Object(item["@type"]) === item["@type"] ||
      !schema.test(item["@type"])
    ) {
      continue;
    }
    products.push(
      Object.fromEntries(
        Object.entries(item).filter(([key, value]) => {
          if (key === "@context") {
            return (
              value === "https://schema.org" || value === "http://schema.org"
            );
          }
          return (
            (key === "@type" || commerceFields.has(key)) &&
            Object(value) !== value &&
            (value === String(value) || Number.isFinite(value))
          );
        })
      )
    );
  }
  return JSON.stringify(products);
};

const insideItem = (element: Element) => {
  const parent = memberOf(element, "parentElement");
  return parent && memberOf(parent, "closest").call(parent, "[itemscope]");
};

const microProducts = () => {
  const items = [];
  for (const scope of document.querySelectorAll("[itemscope][itemtype]")) {
    const type = memberOf(scope, "getAttribute").call(scope, "itemtype") ?? "";
    if (
      !schema.test(type) ||
      memberOf(scope, "querySelector").call(scope, "[itemscope]") ||
      insideItem(scope)
    ) {
      continue;
    }
    const { microdata } = readStructuredData(scope);
    const properties = new Map<string, string | string[]>();
    for (const [key, values] of Object.entries(microdata)) {
      if (!commerceFields.has(key)) {
        continue;
      }
      const multiple =
        key === "image" && type.endsWith("Product") && values.length > 1;
      properties.set(
        key,
        multiple ? values.map(clip) : clip(values.at(-1) ?? "")
      );
    }
    items.push({
      dimensions: {
        h: memberOf(scope, "clientHeight"),
        w: memberOf(scope, "clientWidth"),
      },
      properties: Object.fromEntries(properties),
      subscopes: [],
      type,
    });
  }
  const value = JSON.stringify(items);
  return value.length > 30_000 ? "[]" : value;
};

export const metadata = (structured = false) => {
  const openGraph = new Map<string, string | string[]>();
  const meta = new Map<string, string>();
  for (const tag of document.querySelectorAll<HTMLMetaElement>(
    "meta[property],meta[name]"
  )) {
    const property = tag.getAttribute("property") || tag.name;
    const content = clip(tag.content);
    if (graphKey.test(property)) {
      const previous = openGraph.get(property);
      if (property === "og:image" && previous !== undefined) {
        if (Array.isArray(previous)) {
          previous.push(content);
        } else {
          openGraph.set(property, [previous, content]);
        }
      } else {
        openGraph.set(property, content);
      }
    }
    const name = tag.name || property;
    if (name === "description" || name === "keywords" || name === "keyword") {
      meta.set(name, content);
    }
  }
  const title = document.querySelector("title")?.textContent;
  return {
    content_data: {
      json_ld: structured
        ? jsonProducts(readStructuredData(document).jsonLd)
        : "[]",
      meta: JSON.stringify(
        {
          "meta:description": meta.get("description"),
          "meta:keywords": meta.get("keywords") || meta.get("keyword"),
          title:
            title === undefined || title === null ? undefined : clip(title),
        },
        ["title", "meta:description", "meta:keywords"]
      ),
      microdata: structured ? microProducts() : "[]",
      open_graph: JSON.stringify(Object.fromEntries(openGraph)),
    },
    page_trigger: "PageView",
  };
};

const elementPath = (element: Element) => {
  const path: string[] = [];
  let current: Element | null = element;
  while (current) {
    const parent: Element | null = memberOf(current, "parentElement");
    if (!parent) {
      break;
    }
    const tag = memberOf(current, "tagName");
    let index = 1;
    let sibling = memberOf(current, "previousElementSibling");
    while (sibling) {
      if (memberOf(sibling, "tagName") === tag) {
        index += 1;
      }
      sibling = memberOf(sibling, "previousElementSibling");
    }
    path.unshift(`${tag.toLowerCase()}[${index}]`);
    current = parent;
  }
  return `/HTML/${path.join("/")}`;
};
export const click = (target: Element) => {
  const rect = memberOf(target, "getBoundingClientRect").call(target);
  return {
    page_trigger: "Click",
    trigger_element: {
      inner_text: clean(memberOf(target, "textContent") ?? ""),
      num_child_buttons: memberOf(target, "querySelectorAll").call(
        target,
        "button"
      ).length,
      position: { x: rect.x, y: rect.y },
      tag: memberOf(target, "tagName"),
      timestamp: new Date().toISOString(),
      xpath: elementPath(target),
    },
  };
};
export type Action = ReturnType<typeof metadata> | ReturnType<typeof click>;
export const observe = (navigate: () => void) => {
  const restore = observeHistory(history, navigate);
  window.addEventListener("popstate", navigate);
  window.addEventListener("hashchange", navigate);
  return () => {
    restore();
    window.removeEventListener("popstate", navigate);
    window.removeEventListener("hashchange", navigate);
  };
};
