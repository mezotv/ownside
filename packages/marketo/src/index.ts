import { installations as createRegistry } from "@ownside/core/lifecycle";

import type { LinkClick, MunchkinOptions, PageVisit } from "./options.js";
import { Tracker } from "./tracker.js";
import type { MunchkinHost } from "./tracker.js";

export type { LinkClick, MunchkinOptions, PageVisit } from "./options.js";

const createClient = (host: MunchkinHost, granted: boolean) => {
  const tracker = new Tracker(host);
  let account: { id: string; options: MunchkinOptions } | undefined;
  let allowed = granted;
  let refused = false;
  let disposed = false;
  const active = () => allowed && !disposed;
  const init = (munchkinId: string, options: MunchkinOptions = {}) => {
    if (disposed) {
      return;
    }
    account = { id: munchkinId, options: { ...account?.options, ...options } };
    if (allowed) {
      tracker.init(munchkinId, options);
    } else {
      tracker.configure(options);
      if (refused) {
        tracker.clearVisitor();
      }
    }
  };
  const consent = (grant: boolean) => {
    if (disposed || (grant && allowed)) {
      return;
    }
    allowed = grant;
    refused = !grant;
    if (grant) {
      tracker.watch();
      if (account) {
        tracker.init(account.id, account.options);
      }
      return;
    }
    tracker.clearVisitor();
    tracker.stop();
  };
  if (allowed) {
    tracker.watch();
  }
  return {
    clickLink(link: LinkClick) {
      if (active()) {
        tracker.click(link);
      }
    },
    consent,
    createTrackingCookie(force = false) {
      if (active()) {
        tracker.createCookie(force);
      }
    },
    dispose() {
      disposed = true;
      tracker.stop();
    },
    flush: () => tracker.flush(),
    init,
    /** Store or clear Marketo's own opt-out cookie. An opt-out also stops this client. */
    optOut(denied: boolean) {
      if (disposed) {
        return;
      }
      tracker.optOut(denied);
      if (denied) {
        consent(false);
      }
    },
    visitWebPage(page: PageVisit = {}) {
      if (active()) {
        tracker.visit(page);
      }
    },
  };
};

export interface MarketoOptions extends MunchkinOptions {
  munchkinId: string;
  /** Defaults to true. Pass false until the visitor agrees. */
  consent?: boolean;
}

export const createMarketoMunchkin = (options: MarketoOptions) => {
  const { consent = true, munchkinId, ...settings } = options;
  if (!munchkinId.trim()) {
    throw new TypeError("Expected a Munchkin account ID");
  }
  const client = createClient(window, consent);
  client.init(munchkinId.trim(), settings);
  return {
    clickLink: client.clickLink,
    consent: client.consent,
    createTrackingCookie: client.createTrackingCookie,
    dispose: client.dispose,
    flush: client.flush,
    optOut: client.optOut,
    visitWebPage: client.visitWebPage,
  };
};

export type MunchkinCommand =
  | [type: "visitWebPage", page?: PageVisit]
  | [type: "clickLink", link: LinkClick];

const createGlobal = (granted: boolean) => {
  const client = createClient(window, granted);
  const munchkinFunction = (...command: MunchkinCommand) => {
    if (command[0] === "clickLink") {
      client.clickLink(command[1]);
    } else if (command[0] === "visitWebPage") {
      client.visitWebPage(command[1]);
    }
  };
  return {
    CLICK_LINK: "clickLink" as const,
    VISIT_WEB_PAGE: "visitWebPage" as const,
    consent: client.consent,
    createTrackingCookie: client.createTrackingCookie,
    dispose: client.dispose,
    flush: client.flush,
    init: client.init,
    munchkinFunction,
    optOut: client.optOut,
  };
};

export type Munchkin = ReturnType<typeof createGlobal>;
interface Globals {
  Munchkin?: Munchkin;
  MunchkinTracker?: Munchkin;
  mktoMunchkin?: Munchkin["init"];
  mktoMunchkinFunction?: Munchkin["munchkinFunction"];
}
type Host = Window & Globals;
const installations = createRegistry<Host, Munchkin>();

export interface InstallOptions {
  /** Defaults to true. Pass false until the visitor agrees. */
  consent?: boolean;
}

/** Expose window.Munchkin and its aliases, as munchkin.js does. */
export const installMarketoMunchkin = ({
  consent = true,
}: InstallOptions = {}) => {
  const host: Host = window;
  const current = installations.get(host);
  if (current) {
    return current;
  }
  if (host.Munchkin || host.MunchkinTracker) {
    throw new Error("Munchkin is already installed");
  }
  const api = createGlobal(consent);
  const globals: Required<Globals> = {
    Munchkin: api,
    MunchkinTracker: api,
    mktoMunchkin: api.init,
    mktoMunchkinFunction: api.munchkinFunction,
  };
  Object.assign(host, globals);
  installations.set(host, api);
  const cleanup = api.dispose;
  api.dispose = () => {
    cleanup();
    installations.release(host, api);
    if (host.Munchkin === api) {
      delete host.Munchkin;
    }
    if (host.MunchkinTracker === api) {
      delete host.MunchkinTracker;
    }
    if (host.mktoMunchkin === api.init) {
      delete host.mktoMunchkin;
    }
    if (host.mktoMunchkinFunction === api.munchkinFunction) {
      delete host.mktoMunchkinFunction;
    }
  };
  return api;
};
