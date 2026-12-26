import { displayClick, searchClick } from "./clicks.js";
import type { Arrival } from "./clicks.js";
import { fromGooglePage } from "./google-page.js";

/** Whether an advertisement or a Google page led the visitor here. */
export const isLanding = (arrival: Arrival, passed: boolean) =>
  !passed &&
  ([
    arrival.campaign,
    arrival.gbraid,
    arrival.source,
    arrival.wbraid,
    displayClick(arrival),
    searchClick(arrival),
  ].some(Boolean) ||
    arrival.gclsrc === "aw.ds" ||
    fromGooglePage());
