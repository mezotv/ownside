import { later } from "@ownside/core/client";
import {
  formAction,
  observeFormChanges,
  observeFormSubmits,
} from "@ownside/core/forms";
import type { FormStart } from "@ownside/core/forms";
import { closestLink, observeClicks, observeRoutes } from "@ownside/core/page";
import { observeScrollDepth } from "@ownside/core/scroll";
import type { Fields } from "@ownside/core/values";
import { observeYouTube } from "@ownside/core/youtube";
import type { VideoStatus } from "@ownside/core/youtube";

import { matchesDomain } from "./linker-settings.js";
import type { AnalyticsSettings, EnhancedMeasurement } from "./settings.js";
import { visibleText } from "./visible-text.js";

type Report = (name: string, fields: Fields) => void;

const documents =
  /^(?:pdf|xlsx?|docx?|txt|rtf|csv|exe|key|pp[st]|pptx|7z|pkg|rar|gz|zip|avi|mov|mp4|mpe?g|wmv|midi?|mp3|wav|wma)$/iu;
const routeDelay = 1000;
const scrollDepth = 90;
const videoSteps = [10, 25, 50, 75];
const videoEvents = new Map<VideoStatus, string>([
  ["complete", "video_complete"],
  ["progress", "video_progress"],
  ["start", "video_start"],
]);

const withoutFragment = (url: string) => url.split("#")[0] ?? url;
/** The words of an element as a visitor reads them. */
const textOf = (element: Element) =>
  (visibleText(element) || element.textContent || "")
    .replaceAll(/\s+/gu, " ")
    .trim();
/** Hits leave out attributes that an element does not have. */
const attribute = (element: Element, name: string) =>
  element.getAttribute(name) || undefined;

const measureClicks = (
  signal: AbortSignal,
  { downloads, outboundClicks }: EnhancedMeasurement,
  linkedDomains: AnalyticsSettings["linkedDomains"],
  report: Report
) => {
  const isOutbound = (host: string) => {
    const own = location.hostname.replace(/^www\d*\./u, "").toLowerCase();
    return (
      host !== "" &&
      host !== own &&
      !host.endsWith(`.${own}`) &&
      !matchesDomain(host, linkedDomains ?? [])
    );
  };
  observeClicks(signal, (event) => {
    const link = closestLink(event.target);
    if (!link || event.defaultPrevented) {
      return;
    }
    const { hostname, href, pathname } = link;
    const address = {
      link_id: attribute(link, "id"),
      link_url: withoutFragment(href),
    };
    if (outboundClicks && isOutbound(hostname.toLowerCase())) {
      report("click", {
        ...address,
        link_classes: attribute(link, "class"),
        link_domain: hostname.replace(/^www\d*\./u, ""),
        outbound: true,
      });
    }
    const extension = pathname.includes(".")
      ? (pathname.split(".").at(-1)?.split("/")[0] ?? "")
      : "";
    if (downloads && documents.test(extension)) {
      report("file_download", {
        ...address,
        file_extension: extension,
        file_name: pathname,
        link_text: textOf(link) || undefined,
      });
    }
  });
};

const measureForms = (signal: AbortSignal, report: Report) => {
  const started = new Set<string>();
  const begin = (
    form: HTMLFormElement,
    first?: Pick<FormStart, "field" | "position">
  ) => {
    if (started.has(form.id)) {
      return;
    }
    started.add(form.id);
    report(
      "form_start",
      Object.fromEntries([
        ["form_id", attribute(form, "id")],
        ["form_name", attribute(form, "name")],
        ["form_destination", formAction(form)],
        ["form_length", form.elements.length],
        ["first_field_id", first && attribute(first.field, "id")],
        ["first_field_name", first && attribute(first.field, "name")],
        ["first_field_type", first && attribute(first.field, "type")],
        ["first_field_position", first?.position],
      ])
    );
  };
  observeFormChanges(signal, ({ form, ...first }) => begin(form, first));
  observeFormSubmits(signal, (form) => {
    begin(form);
    report(
      "form_submit",
      Object.fromEntries([
        ["form_id", attribute(form, "id")],
        ["form_name", attribute(form, "name")],
        ["form_destination", formAction(form)],
      ])
    );
  });
};

const measureHistory = (signal: AbortSignal, report: Report) => {
  let address = withoutFragment(location.href);
  let cancel: (() => void) | undefined;
  const changed = () => {
    const previous = address;
    address = withoutFragment(location.href);
    if (address !== previous) {
      report("page_view", { page_location: address, page_referrer: previous });
    }
  };
  observeRoutes(signal, ["pop", "push", "replace"], () => {
    cancel?.();
    cancel = later(signal, routeDelay, changed);
  });
};

const measureSearch = (
  { siteSearch = [], siteSearchDetails = [] }: EnhancedMeasurement,
  report: Report
) => {
  const query = new URLSearchParams(location.search);
  const term = siteSearch
    .map((name) => query.get(name))
    .find((value) => value !== null);
  if (term) {
    const details = siteSearchDetails.flatMap((name): [string, string][] => {
      const value = query.get(name);
      return value === null ? [] : [[`q_${name}`, value]];
    });
    report("view_search_results", {
      search_term: term,
      ...Object.fromEntries(details),
    });
  }
};

/** Measure what a visitor does, for the kinds that the property has switched on. */
export const measure = (
  signal: AbortSignal,
  { enhancedMeasurement = {}, linkedDomains }: AnalyticsSettings,
  report: Report
) => {
  const { downloads, forms, history, outboundClicks, scrolls, videos } =
    enhancedMeasurement;
  measureSearch(enhancedMeasurement, report);
  if (downloads || outboundClicks) {
    measureClicks(signal, enhancedMeasurement, linkedDomains, report);
  }
  if (forms) {
    measureForms(signal, report);
  }
  if (history) {
    measureHistory(signal, report);
  }
  if (scrolls) {
    observeScrollDepth(
      signal,
      { vertical: { unit: "percent", values: [scrollDepth] } },
      ({ threshold }) => report("scroll", { percent_scrolled: threshold })
    );
  }
  if (videos) {
    observeYouTube(signal, { percentages: videoSteps }, (video) => {
      const name = videoEvents.get(video.status);
      if (name) {
        report(
          name,
          Object.fromEntries([
            ["video_current_time", video.currentTime],
            ["video_duration", video.duration],
            ["video_percent", video.percent],
            ["video_provider", "youtube"],
            ["video_title", video.title],
            ["video_url", video.url],
            ["visible", video.visible],
          ])
        );
      }
    });
  }
};
