import { isElement } from "@ownside/replay/dom";

import { isExcluded } from "../nodes.js";
import type { NodeRecord } from "../nodes.js";
import { resourceTypes } from "../resources.js";
import type { CreateWatcher } from "../scope.js";
import { baseAddress } from "../scrub.js";

const absolute = /^(?:[a-z_-]+:|\/\/)/iu;
const longestImage = 300;
/** The attributes that make the browser load something. */
const loading = new Map([
  ["embed", "src"],
  ["image", "href"],
  ["img", "src"],
  ["object", "data"],
  ["source", "src"],
  ["use", "href"],
]);

const typeOf = (name: string, rel: string | undefined) => {
  if (name === "link" && /^\s*(?:stylesheet\s*)+$/iu.test(rel ?? "")) {
    return resourceTypes.css;
  }
  if (name === "img" || name === "picture") {
    return resourceTypes.image;
  }
  return name === "use" || name === "image"
    ? resourceTypes.svg
    : resourceTypes.other;
};

const sourcesOf = (srcset: string) =>
  [...srcset.matchAll(/(?<url>\S*[^\s,])(?:\s+[^,]*)?(?:,|$)/gu)].map(
    ({ groups }) => groups?.url ?? ""
  );

const backgroundsOf = (element: Element) => {
  // SAFETY: Elements without a style give undefined.
  const { style } = element as Partial<ElementCSSInlineStyle>;
  const image = style?.backgroundImage ?? "";
  return image.length > longestImage
    ? []
    : [...image.matchAll(/url\(["']?(?<url>.+?)["']?\)/gu)].map(
        ({ groups }) => groups?.url?.trim() ?? ""
      );
};

/** Collect the addresses of what elements show, as they are recorded. */
export const watchAddresses: CreateWatcher = (scope) => {
  const { page, scrub, signal, urlIds, view } = scope;
  const add = (address: string, type: number | undefined) => {
    if (signal.aborted || !absolute.test(address)) {
      return;
    }
    if (type !== undefined) {
      const base = scrub.strictUrl(baseAddress(view));
      void page.resources.add(
        URL.canParse(address, base) ? new URL(address, base).href : address,
        type
      );
    }
    urlIds.add(address);
  };

  const onAdd = (record: NodeRecord) => {
    const { masked, node } = record;
    if (!isElement(node) || isExcluded(record) || masked) {
      return;
    }
    const recorded = new Map(scrub.attributes(node, 0));
    const name = node.localName;
    const rel = recorded.get("rel");
    const addresses = [recorded.get(loading.get(name) ?? "")];
    if (name === "link" && rel?.includes("stylesheet")) {
      addresses.push(recorded.get("href"));
    }
    if (name === "img" || name === "source") {
      for (const source of sourcesOf(recorded.get("srcset") ?? "")) {
        addresses.push(scrub.url(source));
      }
    }
    if (recorded.has("style")) {
      for (const image of backgroundsOf(node)) {
        addresses.push(scrub.url(image));
      }
    }
    const found = addresses.filter(Boolean);
    const loads = found.length > 0;
    if (!loads && urlIds.enabled) {
      found.push(...["src", "href", "data"].map((key) => recorded.get(key)));
    }
    const urls = found.filter((address) => address !== undefined);
    if (urls.length > 0) {
      const type = loads ? typeOf(name, rel) : undefined;
      page.idle.add(() => {
        for (const url of urls) {
          add(url, type);
        }
      });
    }
  };
  return { onAdd, onAttributes: onAdd };
};
