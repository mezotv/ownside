import { dialog } from "./experience-dialog.js";
import { knowledgeBase, store, survey } from "./experience-forms.js";
import {
  contentDirection,
  experienceStyle,
  experienceTheme,
  floating,
  inline,
  persistent,
  rootStyle,
} from "./experience-look.js";
import { animate, scrollIntoView, toggle } from "./experience-motion.js";
import {
  advanceOnError,
  coreEvents,
  delay,
  dismissible,
  middlewareEvents,
  navigation,
  sequential,
} from "./experience-order.js";
import { overlay } from "./experience-overlay.js";
import type { Trait } from "./experience-types.js";

/** The traits of Appcues, by the names that its builder saves. */
export const standardTraits = new Map<string, Trait>([
  ["@appcues/advance-on-error", advanceOnError],
  ["@appcues/animate", animate],
  ["@appcues/content-direction", contentDirection],
  ["@appcues/coreEvents", coreEvents],
  ["@appcues/delay", delay],
  ["@appcues/dialog", dialog],
  ["@appcues/dismissible", dismissible],
  ["@appcues/experienceStyle", experienceStyle],
  ["@appcues/experienceTheme", experienceTheme],
  ["@appcues/floating", floating],
  ["@appcues/inline", inline],
  ["@appcues/knowledge-base-integration", knowledgeBase],
  ["@appcues/navigation", navigation],
  ["@appcues/overlay", overlay],
  ["@appcues/persistent", persistent],
  ["@appcues/rootStyle", rootStyle],
  ["@appcues/scroll-into-view", scrollIntoView],
  ["@appcues/sdk-middleware-events", middlewareEvents],
  ["@appcues/sequential", sequential],
  ["@appcues/store", store],
  ["@appcues/survey", survey],
  ["@appcues/toggle", toggle],
]);
