import { installations as createRegistry } from "@ownside/core/lifecycle";
import { accountClaims } from "@ownside/events/accounts";

import { startActions } from "./actions.js";
import {
  clearAttribution,
  currentUrl,
  hashEmail,
  image,
  lasting,
  newPage,
} from "./browser.js";
import type { LinkedInWindow, UserData, Lintrk } from "./browser.js";
import { collectUrl, endpoint, mapConversion, partnerIds } from "./protocol.js";
import type { Page, Conversion, PartnerId, TrackOptions } from "./protocol.js";

export type { LinkedInWindow, Lintrk, UserData } from "./browser.js";
export type {
  Conversion,
  ConversionType,
  PartnerId,
  TrackOptions,
} from "./protocol.js";

export interface LinkedInOptions extends InstallOptions {
  partnerId: PartnerId | PartnerId[];
}

export interface InstallOptions {
  diagnostics?: boolean;
  websiteActions?: boolean;
  consent?: boolean;
  /** Send with requests that outlive the page, in place of images. */
  keepalive?: boolean;
}

const claim = (route: string, ids: readonly PartnerId[]) => {
  const claims = accountClaims(route);
  for (const id of ids) {
    claims.add(`linkedin:${id}`);
  }
  return claims.release;
};

const client = (
  browser: LinkedInWindow,
  ids: Page["ids"],
  config: InstallOptions
) => {
  let page: Page | undefined;
  let hem: string | null = null;
  let allowed = config.consent !== false;
  let disposed = false;
  let cleanup: (() => void) | undefined;
  let requests = new AbortController();
  const switches = { dwell: true, script: true };
  const context = () => {
    page ??= newPage(browser, ids, () => hem);
    return page;
  };
  const activate = () => {
    if (allowed && config.websiteActions && !cleanup) {
      cleanup = startActions(browser, context(), switches);
    }
  };
  const send = (event: TrackOptions = {}, auto = false) => {
    if (!allowed) {
      return;
    }
    const current = context();
    const url = collectUrl(
      current,
      currentUrl(browser),
      event,
      browser._linkedin_event_id
    );
    const loaded = () => {
      if (current === page) {
        activate();
      }
    };
    const notify = auto ? loaded : event.commandCallback;
    if (config.keepalive) {
      lasting(browser, url, requests.signal, notify);
    } else {
      image(browser, url, requests.signal, notify);
    }
  };
  const error = (message: string) => {
    const pid = encodeURIComponent(ids().join(","));
    const href = encodeURIComponent(currentUrl(browser));
    image(
      browser,
      `${endpoint}/insight_tag_errors.gif?v=2&pid=${pid}&error=${encodeURIComponent(message)}&href=${href}`,
      requests.signal
    );
  };
  let revision = 0;
  const setUserData = async (data: UserData) => {
    if (!allowed) {
      return;
    }
    const initial = context();
    revision += 1;
    const current = revision;
    let result: string | null = null;
    try {
      result = await hashEmail(data.email, () => {
        if (config.diagnostics && allowed && page === initial) {
          error(
            "version: 1000050 | Failed to hash string. No crypto API available."
          );
        }
      });
    } catch {
      result = null;
    }
    if (allowed && page === initial && revision === current) {
      hem = result;
    }
  };
  const lintrk: Lintrk = (command = "track", event = {}) => {
    if (!allowed) {
      return;
    }
    try {
      switch (command?.toString().trim().toLowerCase()) {
        case "track": {
          send(event);
          break;
        }
        case "setuserdata": {
          setUserData(event);
          break;
        }
        default: {
          error(`Lintrk was called with invalid command, ${command}.`);
        }
      }
    } catch (error_) {
      error(error_ instanceof Error ? error_.message : String(error_));
    }
  };
  const stop = (erase: boolean) => {
    const stopped = requests;
    const end = cleanup;
    allowed = false;
    requests = new AbortController();
    cleanup = undefined;
    page = undefined;
    hem = null;
    if (erase) {
      clearAttribution(browser);
    }
    // Last, because an abort listener can grant consent again.
    end?.();
    stopped.abort();
  };
  const setConsent = (granted: boolean) => {
    if (disposed) {
      return;
    }
    if (granted) {
      allowed = true;
    } else {
      stop(true);
    }
  };
  return {
    activate,
    automatic() {
      send({}, true);
    },
    conversion(input: Conversion) {
      send(mapConversion(input));
    },
    dispose() {
      disposed = true;
      stop(false);
    },
    init() {
      if (allowed) {
        context();
      }
    },
    lintrk,
    pageView(event: TrackOptions = {}) {
      send(event);
      activate();
    },
    setConsent,
    setUserData,
    track(event: TrackOptions = {}) {
      send(event);
    },
  };
};

export const createLinkedIn = (options: LinkedInOptions) => {
  const configured = Array.isArray(options.partnerId)
    ? options.partnerId
    : [options.partnerId];
  const ids = partnerIds({ _linkedin_data_partner_ids: configured });
  if (
    !ids.length ||
    configured.some((id) => !ids.some((valid) => String(valid) === String(id)))
  ) {
    throw new TypeError("LinkedIn needs numeric partner IDs");
  }
  const runtime = client(window, () => ids, options);
  const { pageView, conversion, track, setConsent, setUserData } = runtime;
  const release = claim("createLinkedIn()", ids);
  const dispose = () => {
    release();
    runtime.dispose();
  };
  return { conversion, dispose, pageView, setConsent, setUserData, track };
};

interface Installation {
  dispose: () => void;
  lintrk: Lintrk;
  setConsent: (granted: boolean) => void;
}

const installations = createRegistry<LinkedInWindow, Installation>();

export const installLinkedIn = (options: InstallOptions = {}): Installation => {
  const browser: LinkedInWindow = window;
  const existing = installations.get(browser);
  if (existing && existing.lintrk === browser.lintrk) {
    return existing;
  }
  const previous = browser.lintrk;
  const runtime = client(browser, () => partnerIds(browser), {
    websiteActions: true,
    ...options,
  });
  runtime.init();
  const release = claim("installLinkedIn()", partnerIds(browser));
  browser.lintrk = runtime.lintrk;
  for (const queued of previous?.q?.splice(0) ?? []) {
    runtime.lintrk(...queued);
  }
  let auto = false;
  let disposed = false;
  const begin = () => {
    if (browser._wait_for_lintrk || browser._already_called_lintrk) {
      runtime.activate();
      return;
    }
    runtime.automatic();
    browser._already_called_lintrk = true;
    auto = true;
  };
  if (options.consent !== false) {
    begin();
  }
  const installation = {
    dispose() {
      disposed = true;
      release();
      runtime.dispose();
      installations.release(browser, installation);
      if (browser.lintrk !== runtime.lintrk) {
        return;
      }
      if (previous) {
        browser.lintrk = previous;
      } else {
        delete browser.lintrk;
      }
      if (auto) {
        delete browser._already_called_lintrk;
      }
    },
    lintrk: runtime.lintrk,
    setConsent(granted: boolean) {
      runtime.setConsent(granted);
      if (granted && !disposed) {
        begin();
      }
    },
  };
  installations.set(browser, installation);
  return installation;
};
