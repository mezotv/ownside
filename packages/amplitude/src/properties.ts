import type { Fields } from "@ownside/core/values";

import { pageViewId, readable, withoutQuery } from "./environment.js";
import type { Logger } from "./logger.js";
import { pageTitle } from "./masking.js";

const prefix = "[Amplitude] ";

/** The names that Amplitude's own events and properties share. */
export const named = (name: string) => `${prefix}${name}`;
export const labeled = (properties: Fields): Fields =>
  Object.fromEntries(
    Object.entries(properties).map(([name, value]) => [named(name), value])
  );

/** The address and the title of the current page. */
export const pageProperties = (logger?: Logger): Fields => {
  const address = readable(location.href, logger);
  return labeled({
    "Page Domain": location.hostname,
    "Page Location": address,
    "Page Path": readable(location.pathname, logger),
    "Page Title": pageTitle(),
    "Page URL": withoutQuery(address),
  });
};
/** The page view that an automatic event belongs to. */
export const pageViewProperty = (): Fields => {
  const id = pageViewId();
  return id ? labeled({ "Page View ID": id }) : {};
};
