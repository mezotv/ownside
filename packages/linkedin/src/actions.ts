import { observeHistory } from "@ownside/core/navigation";

import { inApp, randomId } from "./browser.js";
import type { LinkedInWindow, WebsiteActions } from "./browser.js";
import { clickFields } from "./click.js";
import { dwell } from "./dwell.js";
import { excluded } from "./exclusions.js";
import type { Page } from "./protocol.js";
import { redact } from "./redact.js";
import { deliver } from "./transport.js";
import { displayPage } from "./url.js";

const historyEvent = "ORIBI_historyChanged";
const bots = /bot|crawler|spider|crawling/iu;
const trailingDot = /\.$/u;

const translated = () => {
  const classes = document.documentElement.classList;
  return (
    Boolean(document.querySelector("#goog-gt-tt")) &&
    (classes.contains("translated-ltr") || classes.contains("translated-rtl"))
  );
};

/** What the page switched off. It outlives a withdrawal and a new grant. */
export interface ActionSwitches {
  dwell: boolean;
  script: boolean;
}

export const startActions = (
  browser: LinkedInWindow,
  page: Page,
  switches: ActionSwitches
) => {
  const app = inApp(browser);
  const previous = browser.ORIBILI;
  if (
    previous?.scriptInitialized ||
    previous?.scriptInitializedPending ||
    app.skipActions ||
    browser.location.protocol === "file:" ||
    page.ids().some((id) => excluded.has(String(id)))
  ) {
    return;
  }
  let debug = false;
  const control = new AbortController();
  const enabled = () =>
    switches.script &&
    !control.signal.aborted &&
    !bots.test(browser.navigator.userAgent);
  const state: WebsiteActions = {
    ...previous,
    _DEBUG: {
      disableScript() {
        switches.script = false;
      },
      enableScript() {
        switches.script = true;
      },
      setDebug(value) {
        debug = Boolean(value);
      },
    },
    enableDwellTracking:
      switches.dwell && previous?.enableDwellTracking !== false,
    minDwellSegmentMs: 0,
    pageInstanceId: randomId(),
    scriptInitialized: true,
    scriptInitializedPending: false,
  };
  const tagVersion = 1_000_050;
  browser.ORIBILI = Object.assign(state, {
    li_fat_id: page.liFatId,
    li_giant: page.liGiant,
    pageLoadId: page.pageLoadId,
    partnerIdsCallback: page.ids,
    propsCallback: () => ({ hem: page.userHash() }),
    tagVersion,
  });
  const emit = async (
    fields: { signalType: "PAGE_VISIT" | "CLICK" },
    url: string,
    immediate = false
  ) => {
    if (!enabled()) {
      return;
    }
    const requestId = randomId();
    const payload = {
      domain: displayPage(browser.location.hostname.replace(trailingDot, "")),
      hem: page.userHash(),
      isLinkedInApp: app.active,
      isTranslated: translated(),
      liFatId: app.active ? null : page.liFatId,
      liGiant: app.active ? null : page.liGiant,
      misc: { psbState: -4 },
      pageLoadId: page.pageLoadId,
      pageTitle: url ? redact(document.title) : undefined,
      pids: page.ids().map(Number),
      scriptVersion: tagVersion,
      time: Date.now(),
      url: redact(url),
      websiteSignalRequestId: requestId,
      ...fields,
    };
    try {
      await deliver(
        JSON.stringify(payload),
        immediate,
        app.active,
        enabled,
        () => app.sent(requestId),
        control.signal
      );
    } catch (error) {
      if (debug) {
        console.warn("LinkedIn Website Actions", error);
      }
    }
  };
  const timer = dwell(
    browser,
    state,
    control.signal,
    enabled,
    (segment, immediate) => emit(segment, "", immediate)
  );
  let current = "";
  const visit = (event?: Event) => {
    const href =
      event instanceof HashChangeEvent && event.newURL
        ? event.newURL
        : browser.location.href;
    if (!switches.script || !document.title || href === current) {
      return;
    }
    if (event) {
      timer.navigate();
      state.pageInstanceId = randomId();
      timer.reset();
    }
    current = href;
    const fields = {
      pageInstanceId: state.pageInstanceId,
      signalType: "PAGE_VISIT",
    } as const;
    emit(fields, displayPage(href));
  };
  const options = { signal: control.signal };
  const restore = observeHistory(browser.history, (args) => {
    browser.dispatchEvent(
      Object.assign(new CustomEvent(historyEvent), { arguments: args })
    );
  });
  visit();
  timer.reset();
  document.addEventListener(
    "mousedown",
    (event) => {
      if (!enabled()) {
        return;
      }
      const fields = clickFields(event.target);
      if (fields) {
        emit(fields, displayPage(browser.location.href));
      }
    },
    { ...options, capture: true }
  );
  for (const name of ["hashchange", "popstate", historyEvent]) {
    browser.addEventListener(name, visit, options);
  }
  return () => {
    switches.dwell = state.enableDwellTracking !== false;
    restore();
    if (browser.ORIBILI === state) {
      if (previous) {
        browser.ORIBILI = previous;
      } else {
        delete browser.ORIBILI;
      }
    }
    // Last, because an abort listener can start the actions again.
    control.abort();
  };
};
