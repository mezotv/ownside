import type { Diagnostics } from "./diagnostics.js";
import { downloadsPlugin } from "./downloads.js";
import { elementsPlugin } from "./element-interactions.js";
import { formsPlugin } from "./form-interactions.js";
import { frustrationPlugin } from "./frustration.js";
import { performancePlugin } from "./long-tasks.js";
import { networkPlugin } from "./network.js";
import type { Autocapture, AutocaptureOptions } from "./options.js";
import { pageUrlsPlugin } from "./page-urls.js";
import { pageViewsPlugin } from "./page-views.js";
import type { EventPlugin } from "./plugin.js";
import type { Settings } from "./settings.js";
import { vitalsPlugin } from "./vitals.js";

type Feature = keyof AutocaptureOptions;
interface ExtensionHost extends Window {
  chrome?: { runtime?: { id?: string } };
}
const isExtension = () => {
  const host: ExtensionHost = window;
  return host.chrome?.runtime?.id !== undefined;
};
const members = (choice: Autocapture | undefined) =>
  choice === true || choice === false ? undefined : choice;

/** Attribution, sessions, page views, forms, downloads and page addresses run unless turned off. */
export const isOn = (choice: Autocapture | undefined, feature: Feature) => {
  if (choice === true || choice === false) {
    return choice;
  }
  const value = choice?.[feature];
  return value !== false && (!isExtension() || Boolean(value));
};
/** The other features run only when chosen. */
const isChosen = (choice: Autocapture | undefined, feature: Feature) =>
  choice === true || Boolean(members(choice)?.[feature]);

export const optionsOf = <Name extends Feature>(
  choice: Autocapture | undefined,
  feature: Name
) => {
  const value = members(choice)?.[feature];
  // SAFETY: Only the record of a feature is an object; its other values are flags.
  return (value instanceof Object ? value : undefined) as
    | Exclude<AutocaptureOptions[Name], boolean | undefined>
    | undefined;
};

export const createPageViews = (settings: Settings) =>
  pageViewsPlugin(settings, optionsOf(settings.defaultTracking, "pageViews"));

/** The plugins before page views, which can start later. */
export const firstPlugins = ({ defaultTracking }: Settings): EventPlugin[] => [
  ...(isOn(defaultTracking, "fileDownloads") ? [downloadsPlugin()] : []),
  ...(isOn(defaultTracking, "formInteractions")
    ? [formsPlugin(optionsOf(defaultTracking, "formInteractions"))]
    : []),
];
export const lastPlugins = (
  { autocapture, options }: Settings,
  diagnostics: Diagnostics
): EventPlugin[] => {
  const performance = members(autocapture)?.performanceTracking;
  return [
    ...(isChosen(autocapture, "elementInteractions")
      ? [
          elementsPlugin(
            optionsOf(autocapture, "elementInteractions"),
            diagnostics
          ),
        ]
      : []),
    ...(isChosen(autocapture, "frustrationInteractions")
      ? [frustrationPlugin(optionsOf(autocapture, "frustrationInteractions"))]
      : []),
    ...(isChosen(autocapture, "networkTracking")
      ? [
          networkPlugin(
            optionsOf(autocapture, "networkTracking") ??
              options.networkTrackingOptions
          ),
        ]
      : []),
    ...(options.measureVitals || isChosen(autocapture, "webVitals")
      ? [vitalsPlugin(options.measureVitals)]
      : []),
    ...(performance
      ? [
          performancePlugin(
            performance === true ? { mainThreadBlock: true } : performance
          ),
        ]
      : []),
    ...(isOn(autocapture, "pageUrlEnrichment") ? [pageUrlsPlugin()] : []),
  ];
};
