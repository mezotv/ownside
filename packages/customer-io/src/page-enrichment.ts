import type { EventContext } from "@ownside/analytics-js/context";
import type { PageContext } from "@ownside/analytics-js/page";
import type { Plugin } from "@ownside/analytics-js/plugin";
import { fieldsOf } from "@ownside/analytics-js/values";

/** Describe the page. The last canonical link replaces its address. */
export const describePage = (): PageContext => {
  const { hash, href, pathname, search } = location;
  const canonical = [...document.querySelectorAll("link[rel='canonical']")]
    .at(-1)
    ?.getAttribute("href");
  const page = {
    path: pathname,
    referrer: document.referrer,
    search,
    title: document.title,
    url: hash || href.endsWith("#") ? href.slice(0, href.indexOf("#")) : href,
  };
  if (canonical) {
    page.path = new URL(canonical, document.baseURI).pathname;
    page.url = canonical.includes("?") ? canonical : canonical + search;
  }
  return page;
};

/** Properties with the name of a page field replace that field. */
const addPage = (context: EventContext) => {
  const { event } = context;
  const page = describePage();
  const properties = fieldsOf(event.properties);
  const own = Object.keys(page).flatMap((key) =>
    properties[key] ? [[key, properties[key]]] : []
  );
  event.context.page = {
    ...page,
    ...Object.fromEntries(own),
    ...fieldsOf(event.context.page),
  };
  return context;
};

/** Describe the page when an event is delivered, not when it is created. */
export const pageEnrichment: Plugin = {
  alias: addPage,
  group: addPage,
  identify: addPage,
  isLoaded: () => true,
  load: () => Promise.resolve(),
  name: "Page Enrichment",
  page(context) {
    const { event } = context;
    event.properties = { ...describePage(), ...event.properties };
    if (event.name) {
      event.properties.name = event.name;
    }
    return addPage(context);
  },
  track: addPage,
  type: "before",
  version: "0.1.0",
};
