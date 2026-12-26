import { isPresent } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { ActivityEvent } from "./events.js";
import { pageView } from "./events.js";
import type { Hub } from "./hub.js";
import {
  clearTab,
  forgetBrief,
  saved,
  tab,
  readSaved,
  writeSaved,
  writeTab,
} from "./keys.js";
import type { Sessions } from "./session.js";
import { automaticProperties } from "./visitor.js";

/** Know the visitor and their group, and forget them again. */
export const createIdentity = (hub: Hub, sessions: Sessions) => {
  const { notices, site } = hub;
  const forget = () => {
    hub.state.user = {};
    hub.state.snippetContext = {};
    hub.state.checked = undefined;
    notices.cleared.emit();
    writeTab(tab.user, null);
    for (const key of [saved.localId, saved.user, saved.group]) {
      writeSaved(key, null);
    }
    forgetBrief(saved.nextContent);
    forgetBrief(saved.nextCampaign);
    forgetBrief(saved.nextTactic);
    writeTab(tab.flow, null);
    writeTab(tab.experience, null);
    clearTab(tab.stepAddresses);
    writeSaved(saved.session, null);
    clearTab(tab.checklistSeen);
    hub.mergeUser(automaticProperties(site, true) ?? {});
  };
  const identify = (
    userId: string | number | boolean,
    properties: Fields,
    events: ActivityEvent[] = []
  ) => {
    const previous = hub.userId();
    const changed = previous !== String(userId);
    const renew = hub.state.identified && (changed || sessions.isExpired());
    if (changed) {
      notices.identifying.emit(String(userId));
    }
    if (previous && changed && !properties._isAnonymous) {
      forget();
    }
    if (hub.userId() === undefined) {
      hub.state.user = { ...hub.state.user, userId };
    } else if (changed) {
      hub.state.user = { userId };
      hub.state.snippetContext = {};
    }
    writeSaved(saved.user, String(userId));
    hub.mergeUser({
      _doNotTrack: navigator.doNotTrack?.startsWith("1") ?? false,
      ...properties,
    });
    if (!hub.state.identified) {
      hub.state.identified = true;
      sessions.open();
      if (sessions.isExpired()) {
        sessions.start();
      }
    } else if (renew) {
      sessions.start();
    }
    hub.send({ events, properties: hub.state.user, trigger: true });
    notices.identified.emit();
  };
  return {
    anonymous() {
      const { _localId } = hub.state.user;
      identify(`anon:${String(_localId)}`, { _isAnonymous: true }, [
        pageView(),
      ]);
    },
    forget,
    group(groupId: string | null, properties: Fields) {
      const groupProperties = { ...properties, _lastSeenAt: Date.now() };
      hub.send({ groupId, groupProperties });
      writeSaved(saved.group, String(groupId));
    },
    identify,
    /** Continue with the visitor of an earlier page. */
    resume() {
      const userId = readSaved(saved.user);
      if (isPresent(userId)) {
        identify(userId, {}, [pageView()]);
      }
    },
  };
};
export type Identity = ReturnType<typeof createIdentity>;
