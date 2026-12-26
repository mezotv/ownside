import { every } from "@ownside/core/client";
import { copyValue, fieldsOf, isFields, isText } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { startActivity } from "./activity.js";
import { startCustomEvents } from "./clicks.js";
import { startClickstream } from "./clickstream.js";
import { createContent } from "./content.js";
import type { Extensions } from "./content.js";
import { activity, pageView } from "./events.js";
import { createHub } from "./hub.js";
import { createIdentity } from "./identity.js";
import { startIntegrations } from "./integrations.js";
import { allowWrites } from "./keys.js";
import { startMetrics } from "./metrics.js";
import { createSessions } from "./session.js";
import { createSite } from "./settings.js";
import type { BundleSettings, PageSettings } from "./settings.js";
import { createTransport } from "./transport.js";
import { automaticProperties } from "./visitor.js";

export interface AppcuesOptions {
  accountId: string;
  /** The account data of Appcues' loader, usually `window.AppcuesBundleSettings`. */
  bundle?: BundleSettings;
  /**
   * Record clicks and changed fields for accounts with Appcues' clickstream, but only
   * inside elements that match this selector. Without it nothing is recorded.
   */
  clickstream?: { within: string };
  /** Start at once. Set to `false` to wait for `consent(true)`. */
  consent?: boolean;
  onReady?: () => void;
  region?: "eu" | "us";
  /** The page options, usually `window.AppcuesSettings`. */
  settings?: PageSettings;
}
export interface ContentReference {
  campaignId?: string | null;
  tacticId?: string | null;
}

const addressInterval = 500;

/** Everything that runs between consent and its withdrawal. */
export const createEngine = (
  signal: AbortSignal,
  options: AppcuesOptions,
  extensions: Extensions
) => {
  const { accountId, bundle = {}, region = "us", settings = {} } = options;
  const site = createSite(accountId, region, bundle, () => settings);
  allowWrites(signal);
  const hub = createHub(signal, site);
  const sessions = createSessions(hub);
  const transport = createTransport(hub);
  const identity = createIdentity(hub, sessions);
  /** Resolve when the visitor is known. */
  const user = async () => {
    if (!hub.state.identified) {
      await hub.notices.identified.next();
    }
    return copyValue(hub.state.user);
  };
  const content = createContent(hub, identity, transport, extensions, user);
  startMetrics(hub, transport);
  startActivity(hub, sessions, transport, content.changePage);
  startIntegrations(hub);
  startCustomEvents(hub);
  if (options.clickstream) {
    startClickstream(hub, transport, options.clickstream.within);
  }

  const page = (name?: Fields | string | null, properties: Fields = {}) => {
    const named = isText(name) ? { ...properties, name } : properties;
    const attributes = isFields(name) ? name : named;
    hub.send({ events: [pageView(attributes)], trigger: true });
  };
  const watchAddress = () => {
    if (!settings.enableURLDetection) {
      return;
    }
    let known = location.href;
    every(signal, addressInterval, () => {
      if (location.href !== known) {
        known = location.href;
        page();
      }
    });
  };

  return {
    anonymous: identity.anonymous,
    clearShow: content.clearShow,
    content: content.inspect,
    experience: content.experience,
    group(first?: Fields | string | null, second: Fields = {}) {
      const properties = { ...(isFields(first) ? first : fieldsOf(second)) };
      const { groupId } = properties;
      delete properties.groupId;
      const id = isFields(first) || !first ? groupId || null : first;
      identity.group(
        id === null ? null : String(id),
        id === null ? {} : properties
      );
    },
    hub,
    identify(first?: Fields | string | null, second: Fields = {}) {
      const properties = { ...(isFields(first) ? first : fieldsOf(second)) };
      const fallback = properties.userId || hub.state.user.userId;
      delete properties.userId;
      const userId =
        isFields(first) || first === undefined || first === null
          ? fallback
          : first;
      if (userId === undefined || userId === null) {
        hub.mergeUser(properties);
      } else {
        identity.identify(String(userId), properties, [pageView()]);
      }
    },
    loadLaunchpad: content.loadLaunchpad,
    page,
    reset: identity.forget,
    settings: () => ({ ...site.bundle }),
    show: content.show,
    start() {
      identity.resume();
      hub.mergeUser(automaticProperties(site, true) ?? {});
      content.start();
      void content.check();
      watchAddress();
    },
    track(name: string, properties: Fields = {}) {
      if (name) {
        hub.send({ events: [activity(name, properties)], trigger: true });
      }
    },
    user,
  };
};
export type Engine = ReturnType<typeof createEngine>;
