import type { CreateWatcher } from "../scope.js";
import { watchAddresses } from "./addresses.js";
import { watchAnimations } from "./animations.js";
import { watchCanvas } from "./canvas.js";
import { watchConsole } from "./console.js";
import {
  watchDialogElements,
  watchFullscreen,
  watchPopovers,
  watchStates,
} from "./elements.js";
import { watchFrames } from "./frames.js";
import { watchInputs } from "./inputs.js";
import { watchPageEvents } from "./page-events.js";
import { watchPerformance } from "./performance.js";
import { watchPointer, watchSyntheticClicks } from "./pointer.js";
import { watchRequests } from "./requests.js";
import { watchSelection } from "./selection.js";
import { watchStyles } from "./styles.js";
import { watchTools } from "./tools.js";

/** Everything that is recorded in each window. */
export const watchers: CreateWatcher[] = [
  watchRequests,
  watchAnimations,
  watchCanvas,
  watchConsole,
  watchFrames,
  watchStates,
  watchDialogElements,
  watchFullscreen,
  watchInputs,
  watchStyles,
  watchSelection,
  watchPerformance,
  watchPopovers,
  watchTools,
  watchPointer,
  watchPageEvents,
  watchAddresses,
];
/** Taps whose click the page suppressed are only looked for in the page itself. */
export const topWatchers: CreateWatcher[] = [watchSyntheticClicks];
