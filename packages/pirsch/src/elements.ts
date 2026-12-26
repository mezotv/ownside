import { isDownload } from "@ownside/core/page";

import { listOf } from "./types.js";
import type { EventOptions, PirschOptions } from "./types.js";

type Report = (name: string, options: EventOptions) => void;

const standardExtensions = [
  "7z",
  "avi",
  "csv",
  "docx",
  "exe",
  "gz",
  "key",
  "midi",
  "mov",
  "mp3",
  "mp4",
  "mpeg",
  "pdf",
  "pkg",
  "pps",
  "ppt",
  "pptx",
  "rar",
  "rtf",
  "txt",
  "wav",
  "wma",
  "wmv",
  "xlsx",
  "zip",
];
const clicks = ["click", "auxclick"];
const metaAttribute = /^(?:data-)?pirsch-meta-(?<key>.*)$/u;
const metaClass = /^pirsch-meta-(?<key>[^=]*)=(?<value>[^=]+)$/u;
const nameClass = "pirsch-event=";
const durationClass = "pirsch-duration=";

/** Read the digits at the start of a value such as `12s`. */
const wholeNumber = (text: string) =>
  Number(/^\s*[+-]?\d+/u.exec(text)?.[0] ?? 0);

/** Pirsch accepts its attributes with and without the data prefix, also on SVG. */
const readEither = (element: Element, name: string) =>
  element.getAttribute(name) ?? element.getAttribute(`data-${name}`);
const words = (text: string) => text.replaceAll("+", " ");

const readAttributes = (element: Element) => {
  const meta: Record<string, string> = {};
  const options: EventOptions = { meta };
  for (const { name, value } of element.attributes) {
    const key = metaAttribute.exec(name)?.groups?.key;
    if (key !== undefined) {
      meta[key] = value;
    } else if (/^(?:data-)?pirsch-duration/u.test(name)) {
      options.duration = wholeNumber(value);
    }
  }
  options.non_interactive =
    readEither(element, "pirsch-non-interactive") !== null;
  return options;
};

const readClasses = (element: Element) => {
  const meta: Record<string, string> = {};
  const options: EventOptions = {
    meta,
    non_interactive: element.classList.contains("pirsch-non-interactive"),
  };
  let event = "";
  for (const token of element.classList) {
    const { key, value } = metaClass.exec(token)?.groups ?? {};
    if (key !== undefined && value !== undefined) {
      meta[key] = words(value);
    } else if (token.startsWith(nameClass)) {
      event = words(token.slice(nameClass.length));
    } else if (token.startsWith(durationClass)) {
      options.duration = wholeNumber(token.slice(durationClass.length));
    }
  }
  return { event, options };
};

const filePath = (href: string) =>
  /^http/iu.test(href) ? new URL(href).pathname : href;

const isMarkedIgnored = (link: Element) =>
  readEither(link, "pirsch-ignore") !== null ||
  link.classList.contains("pirsch-ignore");

/** Find elements to track. Scanning again adds new elements and skips known ones. */
export const elementScanner = (
  signal: AbortSignal,
  options: PirschOptions,
  send: Report
) => {
  const {
    downloadEventName = "File Download",
    extended = false,
    outboundLinkEventName = "Outbound Link Click",
  } = options;
  const extensions = [
    ...standardExtensions,
    ...listOf(options.downloadExtensions),
  ];
  const known = new WeakMap<Element, Set<string | Element>>();
  // The extended script never marks an event as passive.
  const report: Report = (name, details) =>
    send(name, extended ? { ...details, non_interactive: false } : details);

  const listen = (
    element: Element,
    source: string | Element,
    types: readonly string[],
    listener: () => void
  ) => {
    const sources = known.get(element) ?? new Set();
    if (sources.has(source)) {
      return;
    }
    known.set(element, sources.add(source));
    for (const type of types) {
      element.addEventListener(type, listener, { signal });
    }
  };

  const scanAttributes = (attribute: string) => {
    for (const element of document.querySelectorAll(`[${attribute}]`)) {
      listen(element, attribute, clicks, () => {
        const name = readEither(element, "pirsch-event");
        if (name) {
          report(name, readAttributes(element));
        } else {
          console.error("Expected a value for the Pirsch event attribute");
        }
      });
    }
  };
  const scanClasses = () => {
    for (const element of document.querySelectorAll(
      `[class*='${nameClass}']`
    )) {
      listen(element, "class", clicks, () => {
        const { event, options: details } = readClasses(element);
        if (event) {
          report(event, details);
        } else {
          console.error("Expected a name in the Pirsch event class");
        }
      });
    }
  };
  const scanLinks = () => {
    for (const link of document.querySelectorAll("a")) {
      if (!link.hasAttribute("href") || isMarkedIgnored(link)) {
        continue;
      }
      const { href } = link;
      const track = (name: string, meta: Record<string, string>) =>
        listen(link, "link", clicks, () =>
          report(name, { meta, non_interactive: true })
        );
      if (isDownload(href.toLowerCase(), extensions)) {
        if (!options.disableDownloads) {
          track(downloadEventName, { file: filePath(href) });
        }
      } else if (
        !options.disableOutboundLinks &&
        URL.canParse(href) &&
        new URL(href).hostname !== location.hostname
      ) {
        track(outboundLinkEventName, { url: new URL(href).href });
      }
    }
  };
  /** Rules in the document's meta elements attach events to other elements. */
  const scanRules = () => {
    for (const rule of document.querySelectorAll<HTMLMetaElement>(
      "meta[name~='pirsch-event']"
    )) {
      const event = rule.dataset.pirschEvent;
      const selector = rule.dataset.pirschSelector;
      if (event === undefined || selector === undefined) {
        continue;
      }
      const trigger = rule.dataset.pirschTrigger || "click";
      const meta: Record<string, string> = {};
      for (const { name, value } of rule.attributes) {
        const [, key] = name.split("data-pirsch-meta-");
        if (key && value) {
          meta[key] = value;
        }
      }
      for (const element of document.querySelectorAll(selector)) {
        listen(element, rule, [trigger], () =>
          report(event, {
            meta,
            non_interactive: Object.hasOwn(
              rule.dataset,
              "pirschNonInteractive"
            ),
          })
        );
      }
    }
  };

  const steps = [
    () => scanAttributes("data-pirsch-event"),
    () => scanAttributes("pirsch-event"),
    scanClasses,
    scanLinks,
  ];
  if (!extended) {
    steps.push(scanRules);
  }
  return () => {
    for (const step of steps) {
      try {
        step();
      } catch (error) {
        console.error(error);
      }
    }
  };
};
