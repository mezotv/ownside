import { fieldsOf, parseValue } from "@ownside/core/values";

import type { Engine } from "./engine.js";
import type { Host } from "./host.js";
import { isTitleHidden } from "./page-facts.js";

const rare = 100_000;
const activity = [
  "mousemove",
  "mouseup",
  "mousedown",
  "keydown",
  "keypress",
  "keyup",
  "mouseenter",
  "scroll",
  "resize",
  "dblclick",
  "touchstart",
  "touchmove",
  "touchend",
  "touchcancel",
  "pointerover",
  "pointerenter",
  "pointerdown",
  "pointermove",
  "pointerup",
  "pointercancel",
  "pointerout",
  "pointerleave",
];
const pauseLength = 30_000;

const reported = new Set([
  "clearEventPropertiesOnNewUser",
  "classicSDKCompatibility",
  "compressCookies",
  "customEvents",
  "csSettings",
  "disableInteractionEvents",
  "disablePageviewAutocapture",
  "disableSessionReplay",
  "eventPropertiesStorage",
  "ingestServer",
  "appServer",
  "metadataStorage",
  "privacy",
  "salesforceAura",
  "supportedDomains",
  "restrictCookiesToSubdomain",
]);

/** Activity keeps the session open while Auryc records it. */
export const keepAurycSession = (engine: Engine) => {
  const host: Host = window;
  for (const type of activity) {
    let next = 0;
    window.addEventListener(
      type,
      () => {
        const now = Date.now();
        if (now >= next) {
          next = now + pauseLength;
          if (
            host.auryc &&
            !host._uxa &&
            engine.isLoaded &&
            !engine.visitor.isExpired()
          ) {
            engine.visitor.touch(now);
          }
        }
      },
      { capture: true, passive: true, signal: engine.signal }
    );
  }
};
/** Now and then, tell Heap how the library is set up. */
export const reportSetup = ({ settings, telemetry }: Engine) => {
  telemetry.sample(10_000, "secure", location.protocol === "https:");
  const config = Object.entries(settings).filter(
    ([name, value]) => reported.has(name) && !Array.isArray(value)
  );
  telemetry.sample(
    100,
    "config",
    fieldsOf(parseValue(JSON.stringify(Object.fromEntries(config))))
  );
  const isFramed = window.self !== window.top;
  telemetry.sample(
    isFramed ? 100 : rare,
    isFramed ? "inline frame" : "non-inline frame",
    settings.privacy?.enableSecureCookies
  );
  if (document.querySelector("[heap-ignore]")) {
    telemetry.sample(rare, "heap-ignore-present", 1);
  }
  if (isTitleHidden()) {
    telemetry.sample(rare, "page-title-redacted", 1);
  }
  telemetry.sample(
    rare,
    "disable-text-capture",
    String(Boolean(settings.privacy?.disableTextCapture))
  );
};
