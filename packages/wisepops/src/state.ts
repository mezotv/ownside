import { createHistory, historyName } from "./history.js";
import type { Logger } from "./logger.js";
import { createProperties } from "./properties.js";
import { createBrowserStorage, createCookies } from "./providers.js";
import type { Provider } from "./providers.js";
import { createSession } from "./session.js";
import type { WisepopsSite } from "./site.js";
import { createVisitor } from "./visitor.js";
import { createPause, createVisits } from "./visits.js";

/**
 * Everything that Wisepops keeps in the browser. It lives in cookies, or in
 * browser storage after the page asked for that.
 */
export const createState = (site: WisepopsSite, logger: Logger) => {
  const retention = { sessionOnly: false };
  const cookies = createCookies(retention);
  const browser = createBrowserStorage(retention);
  let inBrowser = browser.get(historyName) !== null;
  const provider = (): Provider => (inBrowser ? browser : cookies);

  const session = createSession(provider(), logger);
  const history = createHistory(provider(), logger, site.accountId ?? "");
  let granted: boolean | null = history.granted();
  const properties = createProperties(provider(), logger);
  const visits = createVisits(provider());
  const pause = createPause(provider());
  const visitor = createVisitor(provider(), { logger, site });
  const containers = [session, history, properties, visits, pause, visitor];
  const move = () => {
    for (const container of containers) {
      container.use(provider());
    }
  };
  const save = () => {
    for (const container of containers) {
      container.save();
    }
  };
  return {
    debug: () => ({
      browserStorageUsed: inBrowser,
      consentGranted: granted,
      customProperties: properties.data(),
      noShowCampaigns: pause.campaigns(),
      noShowTime: pause.until(),
      persistentData: history.data(),
      sessionData: session.data(),
      visits: visits.times(),
    }),
    /** Keep the state beyond the browser session. */
    grant() {
      if (granted === true) {
        return;
      }
      granted = true;
      retention.sessionOnly = false;
      move();
      history.setConsent(true);
    },
    history,
    pause,
    properties,
    session,
    setCookieDays(days: number) {
      cookies.setDays(days);
      save();
    },
    setCookieSize(size: number) {
      cookies.setMaxSize(size);
      save();
    },
    /** Decide how long the state lasts before the visitor answered. */
    setDefaultConsent(allowed: boolean) {
      if (!allowed && granted === true) {
        return;
      }
      granted = allowed;
      retention.sessionOnly = !allowed;
      move();
    },
    useBrowserStorage(wanted: boolean) {
      if (wanted === inBrowser) {
        return;
      }
      if (wanted && !browser.available()) {
        throw new Error("Browser storage not available");
      }
      inBrowser = wanted;
      move();
    },
    visitor,
    visits,
  };
};
export type State = ReturnType<typeof createState>;
