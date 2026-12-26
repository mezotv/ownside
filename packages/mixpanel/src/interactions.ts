import { isCallable } from "@ownside/core/callable";
import { later } from "@ownside/core/client";
import { memberOf } from "@ownside/core/forms";
import type { Fields } from "@ownside/core/values";

import type { Logger } from "./logger.js";
import type { Callback } from "./options.js";

export type ElementQuery = string | Element | Iterable<Element>;
/** Return false to keep the visitor on the page. */
export type ElementCallback = (
  timedOut: boolean,
  properties: Fields
) => boolean | undefined;
export type ElementProperties = Fields | ((element: Element) => Fields);
export interface InteractionHost {
  readonly config: { track_links_timeout: number };
  readonly logger: Logger;
  readonly signal: AbortSignal;
  track: (event: string, properties: Fields, callback: Callback) => void;
}

const isSelector = (query: ElementQuery): query is string =>
  Object(query) !== query;
const select = (query: ElementQuery) => {
  if (isSelector(query)) {
    return [...document.querySelectorAll(query)];
  }
  if (query instanceof Element) {
    return [query];
  }
  // SAFETY: Text and single elements returned above, so only a list remains.
  return [...(query as Iterable<Element>)];
};

/** Report an interaction, then continue with what the browser would have done. */
const observe = (
  host: InteractionHost,
  type: "click" | "submit",
  query: ElementQuery,
  {
    after,
    event: name,
    properties,
  }: {
    after?: ElementCallback | undefined;
    event: string;
    properties?: ElementProperties | undefined;
  },
  start: (event: Event, element: Element) => () => void
) => {
  const elements = select(query);
  if (elements.length === 0) {
    host.logger.error(`The query (${String(query)}) matches no elements`);
    return;
  }
  for (const element of elements) {
    const respond = (event: Event) => {
      const details = isCallable(properties)
        ? properties(element)
        : { ...properties };
      if (element instanceof HTMLAnchorElement && element.href) {
        details.url = element.href;
      }
      const finish = start(event, element);
      let finished = false;
      const complete = (timedOut: boolean) => {
        if (!finished) {
          finished = true;
          if (after?.(timedOut, details) !== false) {
            finish();
          }
        }
      };
      later(host.signal, host.config.track_links_timeout, () => complete(true));
      host.track(name, details, () => complete(false));
    };
    memberOf(element, "addEventListener").call(element, type, respond, {
      signal: host.signal,
    });
  }
  return true;
};

export type InteractionArguments = [
  query: ElementQuery,
  event: string,
  properties?: ElementProperties,
  callback?: ElementCallback,
];
export const trackLinks = (
  host: InteractionHost,
  [query, event, properties, callback]: InteractionArguments
) =>
  observe(
    host,
    "click",
    query,
    { after: callback, event, properties },
    (click, element) => {
      const link = element instanceof HTMLAnchorElement ? element : undefined;
      const { ctrlKey, metaKey, button } =
        click instanceof MouseEvent
          ? click
          : { button: 0, ctrlKey: false, metaKey: false };
      const elsewhere =
        button === 1 || metaKey || ctrlKey || link?.target === "_blank";
      if (!elsewhere) {
        click.preventDefault();
      }
      return () => {
        if (!elsewhere && link?.href) {
          later(host.signal, 0, () => {
            location.href = link.href;
          });
        }
      };
    }
  );
export const trackForms = (
  host: InteractionHost,
  [query, event, properties, callback]: InteractionArguments
) =>
  observe(
    host,
    "submit",
    query,
    { after: callback, event, properties },
    (submit, element) => {
      submit.preventDefault();
      return () => {
        later(host.signal, 0, () => {
          if (element instanceof HTMLFormElement) {
            // A field can hide the method, and a page can replace it.
            const method = isCallable(element.submit)
              ? element.submit
              : memberOf(element, "submit");
            method.call(element);
          }
        });
      };
    }
  );
