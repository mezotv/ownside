import { every, later } from "@ownside/core/client";
import {
  fieldsOf,
  isNumber,
  isText,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import {
  isSamePage,
  matchesAddress,
  matchesAnyAddress,
  openAddress,
  sharesPath,
  webAddress,
  withoutTracking,
} from "./addresses.js";
import { pause } from "./bus.js";
import type { References } from "./flow.js";
import type { Hub } from "./hub.js";
import {
  readTab,
  readTabFields,
  tab,
  writeTab,
  writeTabFields,
} from "./keys.js";

/** The step that goes on when the visitor reaches another page. */
export interface Stored extends Fields {
  experienceId?: string;
  stepId?: string;
}
export const readStored = (): Stored | undefined =>
  // SAFETY: Both named members are optional; readers check the rest.
  readTabFields(tab.experience) as Stored | undefined;
export const forgetStored = () => writeTab(tab.experience, null);

export interface NavigationRequest extends Fields {
  /** How many other pages the visitor may open before the step gives up. */
  pageCheckLimit?: number;
  type?: "redirect" | "waitForUrl";
  url?: string;
  urlPattern?: string;
}
interface Target {
  stepId: string;
  url: string;
}
interface Armed {
  pageCheckLimit?: number | undefined;
  resolved: boolean;
  resumeOnNextLoad?: boolean | undefined;
  stepId: string;
  urlPattern: string;
}
interface Return extends Target {
  cancel: () => void;
  timestamp: number;
}

const addressInterval = 500;
const returnLimit = 30_000;
const resumeLimit = 30_000;
const reportLimit = 2000;
const patience = 2;
const here = () => location.href;
const accepts = ({ url, urlPattern }: Fields) =>
  isText(url)
    ? matchesAddress(url, here())
    : matchesAnyAddress(textOf(urlPattern) ?? "/", here());

/** Tell whether a stored step waits for the page that is open now. */
export const canStay = (stored: Stored | undefined) => {
  if (stored?.type !== "waitForUrl") {
    return;
  }
  const { navigationResolved, remainingPagesToCheck: left } = stored;
  const isLost = isNumber(left) && left <= 0;
  const isElsewhere =
    navigationResolved === true &&
    !(isText(stored.resolvedUrl) && matchesAddress(stored.resolvedUrl, here()));
  return isLost || isElsewhere ? undefined : stored.experienceId;
};
/** A link of the page can open the next page before the step has changed. */
export const opensHere = (stored: Stored) => {
  if (!stored.navigationResolved || !stored.resumeOnNextLoad) {
    return false;
  }
  const age = performance.timeOrigin - Number(stored.timestamp);
  return (
    stored.documentOrigin !== performance.timeOrigin &&
    age >= 0 &&
    age < resumeLimit &&
    matchesAnyAddress(textOf(stored.urlPattern) ?? "/", here())
  );
};
const pagesLeft = (experienceId: string, limit: number | undefined) => {
  const stored = readStored();
  const left = stored?.remainingPagesToCheck;
  return stored?.experienceId === experienceId && isNumber(left)
    ? left
    : (limit ?? patience);
};
const resolve = (stored: Stored) =>
  writeTabFields(tab.experience, {
    ...stored,
    navigationResolved: true,
    resolvedUrl: here(),
  });
const dropResume = (experienceId?: string) => {
  const stored = readStored();
  if (
    stored?.resumeOnNextLoad &&
    (experienceId === undefined || stored.experienceId === experienceId)
  ) {
    const {
      documentOrigin: _origin,
      resumeOnNextLoad: _resume,
      ...rest
    } = stored;
    writeTabFields(tab.experience, rest);
  }
};
const addressKey = (experienceId: string) =>
  `${tab.stepAddresses}${experienceId}`;

/** Moves steps between pages and remembers where each step was shown. */
export const createNavigator = (hub: Hub) => {
  const { signal } = hub;
  const waiting = new Map<string, () => void>();
  const returns = new Map<string, Return>();
  let unsent = false;
  hub.notices.sent.on(signal, () => {
    unsent = false;
  });

  /** Give events a moment to leave before the page changes. */
  const settled = async (experienceId: string) => {
    const sent = async () => {
      if (unsent) {
        await hub.notices.sent.next();
      }
    };
    await Promise.race([
      Promise.all([hub.announced(experienceId), sent()]),
      pause(signal, reportLimit),
    ]);
  };
  const isOwnReturn = (experienceId: string, target: Return) => {
    const stored = readStored();
    return (
      stored?.experienceId === experienceId &&
      stored.stepId === target.stepId &&
      stored.url === target.url &&
      stored.timestamp === target.timestamp
    );
  };
  const forgetReturn = (experienceId: string, target: Return) => {
    target.cancel();
    returns.delete(experienceId);
    if (isOwnReturn(experienceId, target)) {
      forgetStored();
    }
  };
  const expire = (experienceId: string, target: Return) => {
    target.cancel();
    target.cancel = later(signal, returnLimit, () =>
      forgetReturn(experienceId, target)
    );
  };

  /** The navigation of one step of one experience. */
  const forStep = (
    experienceId: string,
    stepId: string | undefined,
    { campaignId = null, tacticId = null }: References
  ) => {
    const base = { campaignId, experienceId, tacticId };
    const wait = async (urlPattern: string) => {
      const { promise, resolve: finish } = Promise.withResolvers<boolean>();
      const ended = new AbortController();
      const active = AbortSignal.any([signal, ended.signal]);
      const look = () => {
        if (!matchesAnyAddress(urlPattern, here())) {
          return;
        }
        ended.abort();
        waiting.delete(experienceId);
        const stored = readStored();
        if (stored?.experienceId === experienceId) {
          resolve(stored);
        }
        finish(true);
      };
      window.addEventListener("popstate", look, { signal: active });
      window.addEventListener("hashchange", look, { signal: active });
      every(active, addressInterval, look);
      waiting.get(experienceId)?.();
      waiting.set(experienceId, () => ended.abort());
      await promise;
    };
    /** The step stood for this page, and the visitor came by another way. */
    const settle = () => {
      const stored = readStored();
      if (
        stored?.experienceId === experienceId &&
        stored.type === "waitForUrl" &&
        !stored.navigationResolved &&
        stored.stepId === stepId &&
        isText(stored.urlPattern) &&
        isText(stored.lastCheckedUrl) &&
        !matchesAddress(stored.lastCheckedUrl, here()) &&
        matchesAnyAddress(stored.urlPattern, here())
      ) {
        resolve(stored);
      }
    };
    return {
      /** Remember a step for the page that a link is about to open. */
      arm({ pageCheckLimit, resolved, resumeOnNextLoad, ...target }: Armed) {
        writeTabFields(tab.experience, {
          ...base,
          lastCheckedUrl: here(),
          remainingPagesToCheck: pagesLeft(experienceId, pageCheckLimit),
          stepId: target.stepId,
          timestamp: Date.now(),
          type: "waitForUrl",
          urlPattern: target.urlPattern,
          ...(resolved
            ? { navigationResolved: true, resolvedUrl: here() }
            : null),
          ...(resolved && resumeOnNextLoad
            ? {
                documentOrigin: performance.timeOrigin,
                resumeOnNextLoad: true,
              }
            : null),
        });
      },
      clearAddresses: () => writeTab(addressKey(experienceId), null),
      dropResume: () => dropResume(experienceId),
      /** Go to the page of the step, or wait until the visitor opens it. */
      async go(request: NavigationRequest) {
        if (accepts(request)) {
          settle();
          return;
        }
        const { type, url, urlPattern } = request;
        if (type !== "redirect" && type !== "waitForUrl") {
          return;
        }
        writeTabFields(tab.experience, {
          ...base,
          ...request,
          lastCheckedUrl: here(),
          remainingPagesToCheck: pagesLeft(
            experienceId,
            request.pageCheckLimit
          ),
          stepId,
          timestamp: Date.now(),
          type,
        });
        if (type === "redirect") {
          await settled(experienceId);
          openAddress(signal, url ?? "");
          return;
        }
        await wait(urlPattern ?? "/");
      },
      isReturning: () => returns.has(experienceId),
      /** Go back to the page on which the step was shown before. */
      prepareReturn(target: Target) {
        const address = webAddress(target.url);
        if (address?.origin !== location.origin) {
          return false;
        }
        const timestamp = Date.now();
        const entry: Return = {
          cancel: () => returns.delete(experienceId),
          stepId: target.stepId,
          timestamp,
          url: address.href,
        };
        writeTabFields(tab.experience, {
          ...base,
          lastCheckedUrl: here(),
          matchUrl: `${address.origin}${address.pathname}`,
          remainingPagesToCheck: patience,
          stepId: target.stepId,
          timestamp,
          type: "redirect",
          url: address.href,
        });
        if (!isOwnReturn(experienceId, entry)) {
          return false;
        }
        expire(experienceId, entry);
        returns.set(experienceId, entry);
        return true;
      },
      recordAddress(shownStep: string) {
        const known = fieldsOf(parseFields(readTab(addressKey(experienceId))));
        const address = withoutTracking(here());
        if (webAddress(here()) && known[shownStep] !== address) {
          writeTabFields(addressKey(experienceId), {
            ...known,
            [shownStep]: address,
          });
        }
      },
      async return() {
        const entry = returns.get(experienceId);
        if (!entry) {
          return;
        }
        await settled(experienceId);
        if (returns.get(experienceId) === entry && !signal.aborted) {
          openAddress(signal, entry.url);
          expire(experienceId, entry);
        }
      },
      /** The page of an earlier step, when it is not the one that is open. */
      returnAddress(earlierStep: string) {
        const known = fieldsOf(parseFields(readTab(addressKey(experienceId))));
        const address = textOf(known[earlierStep]);
        return address && !isSamePage(address, here()) ? address : undefined;
      },
    };
  };

  return {
    /** Stop waiting for a page, for one experience or for all. */
    cancel(experienceId?: string) {
      dropResume(experienceId);
      if (experienceId !== undefined) {
        waiting.get(experienceId)?.();
        waiting.delete(experienceId);
        return;
      }
      for (const stop of waiting.values()) {
        stop();
      }
      waiting.clear();
    },
    /** The experience is on the page again, so no return is under way. */
    finishReturn(experienceId: string) {
      const entry = returns.get(experienceId);
      if (entry) {
        forgetReturn(experienceId, entry);
      }
    },
    forStep,
    forgetAddresses: (experienceId: string) =>
      writeTab(addressKey(experienceId), null),
    isReturning: (experienceId: string) => returns.has(experienceId),
    /** Something was reported that a change of the page must wait for. */
    report() {
      unsent = true;
    },
  };
};
export type Navigator = ReturnType<typeof createNavigator>;
export type Navigation = ReturnType<Navigator["forStep"]>;
/** Compare a stored address with the open page, without the query if it says so. */
export const reaches = (stored: Stored) => {
  if (isText(stored.matchUrl)) {
    return sharesPath(stored.matchUrl, here());
  }
  return accepts(stored);
};
