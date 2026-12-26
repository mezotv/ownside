import { closestLink, isDownload, observeClicks } from "@ownside/core/page";

import type { InitOptions, Properties, Revenue, Track } from "./types.js";

const standardExtensions = [
  "7z",
  "avi",
  "csv",
  "dmg",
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
const searchDepth = 4;
const nameClass = /plausible-event-name(?:=|--)./u;
const eventClass = /plausible-event-(?<key>.+)(?:=|--)(?<value>.+)/u;
const revenueClass = /plausible-revenue-(?<key>.+)(?:=|--)(?<value>.+)/u;

const extensionsFor = (setting: InitOptions["fileDownloads"]) => {
  if (!setting) {
    return;
  }
  const { addFileExtensions, fileExtensions = standardExtensions } =
    setting === true ? {} : setting;
  return addFileExtensions
    ? [...addFileExtensions, ...standardExtensions]
    : fileExtensions;
};

const isTagged = (element: Element) =>
  [...element.classList].some((name) => nameClass.test(name));

/** The element and its closest three parents. */
const nearby = (element: Element) => {
  const elements: Element[] = [];
  let current: Element | null = element;
  while (current && elements.length < searchDepth) {
    elements.push(current);
    current = current.parentElement;
  }
  return elements;
};

const readClasses = (element: Element) => {
  const props: Properties = {};
  const revenue: Record<string, string> = {};
  let name: string | undefined;
  for (const token of element.classList) {
    const event = eventClass.exec(token)?.groups;
    if (event?.key && event.value) {
      const value = event.value.replaceAll("+", " ");
      if (event.key.toLowerCase() === "name") {
        name = value;
      } else {
        props[event.key] = value;
      }
    }
    const amount = revenueClass.exec(token)?.groups;
    if (amount?.key && amount.value) {
      revenue[amount.key] = amount.value;
    }
  }
  const money: Revenue = revenue;
  return { name, props, revenue: money };
};

/** Report links, downloads, forms and elements tagged with Plausible class names. */
export const observeElements = (
  signal: AbortSignal,
  {
    fileDownloads,
    formSubmissions = false,
    outboundLinks = false,
  }: InitOptions,
  track: Track
) => {
  const extensions = extensionsFor(fileDownloads);
  observeClicks(signal, ({ target }) => {
    const link = closestLink(target);
    // A tagged link reports its own event instead.
    if (!link || nearby(link).some(isTagged)) {
      return;
    }
    if (outboundLinks && link.host && link.host !== location.host) {
      track("Outbound Link: Click", { props: { url: link.href } });
      return;
    }
    const [url = ""] = link.href.split("?", 1);
    if (extensions && isDownload(url, extensions)) {
      track("File Download", { props: { url } });
    }
  });
  observeClicks(signal, ({ target }) => {
    if (!(target instanceof Element)) {
      return;
    }
    const elements = nearby(target);
    // Clicks inside a form are reported when the form is submitted.
    if (elements.some((element) => element instanceof HTMLFormElement)) {
      return;
    }
    const tagged = elements.findLast(isTagged);
    if (!tagged) {
      return;
    }
    const { name, props, revenue } = readClasses(tagged);
    const link = elements.findLast(
      (element) => element instanceof HTMLAnchorElement
    );
    if (link) {
      props.url = link.href;
    }
    if (name) {
      track(name, { props, revenue });
    }
  });
  if (formSubmissions) {
    document.addEventListener(
      "submit",
      ({ target }) => {
        if (
          target instanceof HTMLFormElement &&
          (target.noValidate || target.checkValidity()) &&
          !nearby(target).some(isTagged)
        ) {
          track("Form: Submission");
        }
      },
      { capture: true, signal }
    );
  }
  document.addEventListener(
    "submit",
    ({ target }) => {
      if (!(target instanceof Element)) {
        return;
      }
      const source = isTagged(target) ? target : target.parentElement;
      if (!source) {
        return;
      }
      const { name, props, revenue } = readClasses(source);
      if (name) {
        track(name, { props, revenue });
      }
    },
    { signal }
  );
};
