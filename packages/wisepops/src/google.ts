import { isCallable } from "@ownside/core/callable";
import { isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

type Tracker = Record<"get", (name: string) => string>;
interface AnalyticsQueue {
  (task: () => void): void;
  (
    command: string,
    hit: "event",
    category: string,
    action: string,
    label: Value,
    options: { nonInteraction: boolean }
  ): void;
  getAll?: () => Tracker[];
}
type LegacyEvent = [string, string, string, Value, undefined, boolean];
interface GooglePage extends Window {
  GoogleAnalyticsObject?: string;
  _gaq?: { push?: (event: LegacyEvent) => void };
  dataLayer?: (Fields | IArguments)[];
  google_tag_manager?: Record<string, Fields | null | undefined>;
  gtag?: (command: "event", name: string, fields: Fields) => void;
}
const pageOf = (view: Window) =>
  // SAFETY: Every added member is optional, so any window has this shape.
  view as GooglePage;
const analyticsOf = (view: GooglePage) => {
  const name = view.GoogleAnalyticsObject || "ga";
  // SAFETY: Google's snippet names its own command function here. It is checked below.
  const { [name]: queue } = view as GooglePage &
    Record<string, AnalyticsQueue | undefined>;
  return isCallable(queue) && isCallable(queue.getAll) ? queue : undefined;
};

export type GoogleEvent =
  | "wisepops_click"
  | "wisepops_click_notification"
  | "wisepops_complete_notification"
  | "wisepops_display"
  | "wisepops_experiment_exposure"
  | "wisepops_form_submit"
  | "wisepops_open_feed"
  | "wisepops_see_notification";
/** The names that Universal Analytics and older versions get. */
const legacyNames = new Map<string, string>(
  Object.entries<string>({
    wisepops_click: "Click",
    wisepops_display: "Display",
    wisepops_form_submitemail: "Signup",
    wisepops_form_submitphone: "Phone",
    wisepops_form_submitsurvey: "Survey completion",
  })
);
const measurement = /^G-[A-Z0-9]{7,20}$/u;

const containerIds = (view: GooglePage) =>
  view.dataLayer
    ? Object.entries(view.google_tag_manager ?? {})
        .filter(([, container]) => container?.dataLayer)
        .map(([id]) => id)
    : [];
/** Whether the page configured a GA4 property through gtag.js. */
const hasTag = (view: GooglePage) =>
  isCallable(view.gtag) &&
  (view.dataLayer ?? []).some((entry) => {
    const [command, id]: Value[] = Array.isArray(entry)
      ? []
      : [...(Symbol.iterator in entry ? entry : [])];
    return command === "config" && isText(id) && id.startsWith("G-");
  });

/** Tell the page's own Google Analytics about an event. */
export const reportToGoogle = (
  name: GoogleEvent,
  fields: Fields = {},
  host: Window = window
) => {
  const view = pageOf(host);
  const legacy =
    legacyNames.get(`${name}${String(fields.form_type ?? "")}`) ?? name;
  if (hasTag(view)) {
    view.gtag?.("event", name, { ...fields, non_interaction: true });
  } else if (containerIds(view).some((id) => measurement.test(id))) {
    const entries = Object.entries(fields).map(([key, value]) => [
      `wisepops_${key}`,
      isText(value) ? value : JSON.stringify(value),
    ]);
    view.dataLayer?.push({ event: name, ...Object.fromEntries(entries) });
  }
  const analytics = analyticsOf(view);
  if (analytics) {
    analytics(() => {
      const sent = new Set(view.gtag ? containerIds(view) : []);
      for (const tracker of analytics.getAll?.() ?? []) {
        const id = tracker.get("trackingId");
        if (!sent.has(id)) {
          sent.add(id);
          analytics(
            `${tracker.get("name")}.send`,
            "event",
            "WisePops",
            legacy,
            fields.label,
            { nonInteraction: true }
          );
        }
      }
    });
  } else if (!view.gtag) {
    view._gaq?.push?.([
      "_trackEvent",
      "WisePops",
      legacy,
      fields.label,
      undefined,
      true,
    ]);
  }
};
