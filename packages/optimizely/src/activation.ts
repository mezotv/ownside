import { isCallable } from "@ownside/core/callable";
import { every, later } from "@ownside/core/client";
import { observeRoutes, whenParsed } from "@ownside/core/page";
import { isFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { toError } from "./emitter.js";
import { activePages, registerPages } from "./page-states.js";
import {
  activateManually,
  activatePages,
  deactivate,
  isActivatedAtOnce,
  pagesOfType,
} from "./pages.js";
import type { PageActivator, PageCheck, PageDefinition } from "./project.js";
import { fillProfile } from "./providers.js";
import { describe, isParsed, reach } from "./runtime.js";
import type { Moment, Runtime } from "./runtime.js";
import { trackActivation, trackRedirect } from "./tracking.js";
import {
  currentVisitorId,
  mergeBuckets,
  newVisitorId,
  setVisitor,
} from "./visitor.js";

const pollInterval = 50;
/** Page code stops being asked two seconds after the document is parsed. */
const pollLimit = 2000;

const codeOf = <Code extends PageActivator | PageCheck>(
  page: PageDefinition
) => {
  const { activationCode: code } = page;
  if (!isCallable(code)) {
    throw new Error(`Page ${describe(page)} has no activation function`);
  }
  // SAFETY: The activation type of the page decides which function it carries.
  return code as Code;
};
/** Run now, or at a later moment of the activation while there is no visitor. */
export const whenReady = (
  { deferred, visitor }: Runtime,
  moment: Moment,
  task: () => void
) => {
  if (visitor.id) {
    task();
  } else {
    deferred[moment].push(task);
  }
};
export const changePage = (
  runtime: Runtime,
  page: PageDefinition,
  isActive: boolean,
  tags?: Fields
) =>
  whenReady(runtime, "postViewsActivated", () => {
    if (isActive) {
      activateManually(runtime, page, tags);
    } else {
      deactivate(runtime, page);
    }
  });

/** Give the page's own code a function that activates the page. */
const runActivator = (runtime: Runtime, page: PageDefinition) => {
  const { events, pageStates } = runtime;
  const state = {
    get isActive() {
      return Boolean(pageStates[page.id]?.isActive);
    },
    pageId: page.id,
  };
  const activate = (options: Fields = {}) => {
    const { isActive = true, tags } = options;
    if (runtime.signal.aborted) {
      return;
    }
    changePage(
      runtime,
      page,
      Boolean(isActive),
      isFields(tags) ? tags : undefined
    );
    runtime.usage.call("v1.page");
    runtime.save();
  };
  try {
    codeOf<PageActivator>(page)(activate, state);
  } catch (error) {
    const cause = toError(error);
    const failure = new Error(
      `(${String(cause)}) in activationCode for ${describe(page)}`
    );
    failure.name = "ActivationCodeError";
    events.fail(failure, { originalError: String(cause), userError: true });
  }
};
/** Ask the page's own code again and again whether the page is ready. */
const pollCheck = (runtime: Runtime, page: PageDefinition) => {
  const { log, signal } = runtime;
  const startTime = Date.now();
  let parsedTime = isParsed() ? startTime : undefined;
  const stopped = new AbortController();
  const stop = () => stopped.abort();
  const check = () => {
    try {
      if (codeOf<PageCheck>(page)()) {
        stop();
        activatePages(runtime, [page]);
        runtime.save();
        return;
      }
    } catch (error) {
      log.debug("A page is not ready", describe(page), String(error));
    }
    parsedTime ??= isParsed() ? Date.now() : undefined;
    if (parsedTime !== undefined && Date.now() - parsedTime > pollLimit) {
      stop();
      log.warn("Failed to activate a page in time", describe(page));
    }
  };
  const active = AbortSignal.any([signal, stopped.signal]);
  every(active, pollInterval, check);
  later(active, 0, check);
};
/** Find the pages to check now and prepare the ones that wait for code. */
const preparePages = (runtime: Runtime, pages: PageDefinition[]) => {
  const immediate: PageDefinition[] = [];
  for (const page of pages) {
    if (runtime.signal.aborted) {
      break;
    }
    const { activationType: type } = page;
    if (isActivatedAtOnce(page)) {
      immediate.push(page);
    } else if (type === "callback") {
      runActivator(runtime, page);
    } else if (type === "polling") {
      pollCheck(runtime, page);
    } else if (type !== "manual") {
      runtime.events.fail(new Error(`Unknown view activationType: ${type}`));
    }
  }
  return immediate;
};

/** Check the pages that follow the address or the document again. */
const recheck = (runtime: Runtime, type: string) => {
  const pages = pagesOfType(runtime, type).filter(
    ({ id }) => runtime.pageStates[id]
  );
  activatePages(runtime, pages);
  runtime.save();
};
export const observeAddress = (runtime: Runtime) => {
  const { signal } = runtime;
  const check = () => {
    if (!signal.aborted) {
      recheck(runtime, "url_changed");
    }
  };
  observeRoutes(signal, ["hash", "pop", "push", "replace"], (kind) => {
    if (kind === "push" || kind === "replace") {
      // The router of the page finishes its own work first.
      queueMicrotask(check);
    } else {
      check();
    }
  });
};
const observed = new WeakSet<Runtime>();
/** Watch the document, only for projects with pages that depend on it. */
const observeDocument = (runtime: Runtime) => {
  const { signal } = runtime;
  if (observed.has(runtime) || !pagesOfType(runtime, "dom_changed").length) {
    return;
  }
  observed.add(runtime);
  whenParsed(signal, () => {
    const observer = new MutationObserver(() =>
      recheck(runtime, "dom_changed")
    );
    observer.observe(document.documentElement, {
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    });
    signal.addEventListener("abort", () => observer.disconnect());
  });
};

/** Choose the visitor, decide every campaign and report the visit. */
const start = async (runtime: Runtime) => {
  const { activation, catalog, events, signal } = runtime;
  reach(runtime, "preActivate");
  const now = Date.now();
  activation.id = String(now);
  activation.timestamp = now;
  const pages = Object.values(catalog.pages);
  registerPages(runtime, pages);
  setVisitor(runtime, currentVisitorId(runtime) || newVisitorId());
  const redirected = trackRedirect(runtime);
  mergeBuckets(runtime);
  reach(runtime, "postVisitorProfileLoad");
  runtime.track(redirected);
  // Every step below can call listeners, and one of them can end consent.
  if (signal.aborted) {
    return;
  }
  const located = fillProfile(runtime);
  trackActivation(runtime);
  if (signal.aborted) {
    return;
  }
  observeDocument(runtime);
  for (const page of preparePages(runtime, pages)) {
    activatePages(runtime, [page]);
  }
  reach(runtime, "postViewsActivated");
  if (!activePages(runtime).length) {
    events.lifecycle("campaignsDecided", { pageIds: [] });
  }
  reach(runtime, "postActivate");
  events.lifecycle("activated");
  await Promise.all([redirected, located]);
};
export const activate = async (runtime: Runtime) => {
  if (runtime.signal.aborted) {
    return;
  }
  try {
    await start(runtime);
    if (!runtime.signal.aborted) {
      runtime.events.lifecycle("activateDeferredDone");
    }
  } catch (error) {
    runtime.events.fail(toError(error));
  }
};
