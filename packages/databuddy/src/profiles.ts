import { randomId } from "@ownside/core/crypto";
import { writeStorage } from "@ownside/core/storage";
import type { Fields, Value } from "@ownside/core/values";

import { readErrorCode, readErrorText } from "./delivery.js";
import { warn } from "./options.js";
import type { Requests } from "./requests.js";
import { profileKey, providerKey, readProfile } from "./visitor.js";
import type { StoredProfile, Visitor } from "./visitor.js";

const longestId = 128;

export interface IdentifyOptions {
  /** Proves on your server that the ID belongs to this user. */
  signature?: string;
}
export interface ProfileOptions {
  clientId: string;
  isSkipped: () => boolean;
  /** Replace the visitor and everything that is known about them. */
  replaceVisitor: (isOtherTab?: boolean) => void;
  requests: Requests;
  /** Forget what the page has set for the current user. */
  resetPage: () => void;
  visitor: Visitor;
}

const announce = (state: "confirmed" | "forgotten" | "pending") => {
  window.dispatchEvent(
    new CustomEvent("databuddy:provider", { detail: state })
  );
};

/** Connect the visitor to a user that the page or a sign-in provider names. */
export const createProfiles = ({
  clientId,
  isSkipped,
  replaceVisitor,
  requests,
  resetPage,
  visitor,
}: ProfileOptions) => {
  const reported = new Set<string>();
  let changedElsewhere = false;
  let current: { key: string; result: Promise<boolean> } | undefined;
  let providerRequest: AbortController | undefined;
  let round = 0;
  let signed: { id: string; signature: string } | undefined;
  let substitute: { anonymousId: string; sessionId: string } | undefined;

  const suspend = () => {
    visitor.profileId = null;
    substitute = undefined;
    if (providerRequest) {
      providerRequest.abort();
      providerRequest = undefined;
      current = undefined;
    }
  };
  const endProvider = () => {
    if (visitor.providerId) {
      suspend();
      visitor.providerId = undefined;
    }
  };
  const suspendOtherTab = () => {
    if (!changedElsewhere) {
      changedElsewhere = true;
      suspend();
      resetPage();
      visitor.parameters = {};
      announce("forgotten");
    }
  };

  /** Another tab has stored another user. Adopt its visitor once the provider agrees. */
  const followOtherTab = (
    stored: StoredProfile | undefined,
    providerId: string,
    id: string | null
  ) => {
    const agrees = stored
      ? stored.automatic && stored.id === id
      : providerId !== id;
    if (agrees) {
      replaceVisitor(true);
    } else {
      suspendOtherTab();
    }
    return agrees;
  };
  const applyAnswer = (known: string | undefined, id: string | null) => {
    if (known && known !== id) {
      replaceVisitor();
    } else if (id && visitor.providerId === id && !visitor.profileId) {
      visitor.profileId = id;
      announce("confirmed");
    }
  };
  const sign = (id: string, signature: string | undefined) => {
    if (signature) {
      signed = { id, signature };
    } else if (signed?.id !== id) {
      signed = undefined;
    }
  };

  const post = async (id: string, traits: Fields | undefined, turn: number) => {
    const controller = providerRequest;
    const reply = await requests.post(
      "/identify",
      {
        anonymousId: visitor.anonymousId,
        profileId: id,
        signature: signed?.id === id ? signed.signature : undefined,
        traits,
      },
      { client_id: clientId },
      controller ? { signal: controller.signal } : {}
    );
    if (!reply.ok) {
      const code = readErrorCode(reply.data);
      if (code && !reported.has(code)) {
        reported.add(code);
        warn(`identify() wasn't recorded: ${readErrorText(reply.data)}`);
      }
      return false;
    }
    if (controller?.signal.aborted || turn !== round) {
      return false;
    }
    visitor.sentProfile = id;
    return true;
  };
  const send = (id: string, traits?: Fields) => {
    const signature = signed?.id === id ? signed.signature : null;
    const key = JSON.stringify([
      round,
      visitor.anonymousId,
      id,
      traits ?? null,
      signature,
    ]);
    if (current?.key === key) {
      return current.result;
    }
    if (visitor.providerId) {
      providerRequest ??= new AbortController();
    }
    const finish = async () => {
      const isRecorded = await post(id, traits, round);
      if (current?.key === key) {
        current = undefined;
      }
      return isRecorded;
    };
    const result = finish();
    current = { key, result };
    return result;
  };

  return {
    /** Requests of the earlier visitor no longer count. */
    cancel() {
      round += 1;
    },
    clear(isOtherTab = false) {
      endProvider();
      visitor.profileId = null;
      signed = undefined;
      if (!isOtherTab) {
        writeStorage("localStorage", profileKey, null);
        writeStorage("localStorage", providerKey, null);
      }
      visitor.sentProfile = null;
    },
    /** Follow the answer of a sign-in provider. A user that the page named wins. */
    confirm(id?: string | null) {
      if (visitor.profileId && !visitor.providerId) {
        return false;
      }
      if (id === undefined) {
        if (visitor.profileId) {
          suspend();
          announce("pending");
        }
        return false;
      }
      const stored = readProfile();
      const { providerId } = visitor;
      if (
        providerId &&
        (changedElsewhere || (stored && stored.id !== providerId))
      ) {
        return followOtherTab(stored, providerId, id);
      }
      if (stored && !stored.automatic) {
        if (providerId) {
          suspendOtherTab();
        }
        return false;
      }
      applyAnswer(providerId ?? stored?.id, id);
      return true;
    },
    endProvider,
    identify(
      profileId: string,
      traits?: Fields,
      options: IdentifyOptions = {},
      isAutomatic = false
    ): Promise<boolean> {
      const id = String(profileId ?? "").trim();
      if (id.length > longestId) {
        warn(
          `identify() was skipped because the ID is longer than ${longestId} characters. Pass a shorter ID.`
        );
        return Promise.resolve(false);
      }
      if (!id || isSkipped()) {
        return Promise.resolve(false);
      }
      const isNews = isAutomatic && visitor.profileId !== id;
      if (isAutomatic) {
        visitor.providerId = id;
      } else if (visitor.providerId && visitor.providerId !== id) {
        replaceVisitor();
      } else {
        endProvider();
      }
      visitor.profileId = id;
      sign(id, options.signature?.trim());
      writeStorage("localStorage", providerKey, isAutomatic ? id : null);
      writeStorage("localStorage", profileKey, id);
      const isKnown = visitor.sentProfile === id;
      if (isNews) {
        announce("confirmed");
      }
      const hasTraits = Object.keys(traits ?? {}).length > 0;
      return isKnown && !hasTraits
        ? Promise.resolve(true)
        : send(id, hasTraits ? traits : undefined);
    },
    /** IDs for events. An unconfirmed user gets others, so that nothing links to them. */
    ids() {
      if (visitor.providerId && !visitor.profileId) {
        substitute ??= {
          anonymousId: `anon_${randomId()}`,
          sessionId: `sess_${randomId()}`,
        };
        return { ...substitute, isUnconfirmed: true };
      }
      const { anonymousId, sessionId } = visitor;
      return { anonymousId, isUnconfirmed: false, sessionId };
    },
    reset(isAnnounced: boolean) {
      changedElsewhere = false;
      if (isAnnounced) {
        announce("forgotten");
      }
    },
    resume() {
      changedElsewhere = false;
    },
    setGroupTraits(groupType: string, groupKey: string, traits: Value) {
      if (!isSkipped()) {
        requests.post(
          "/group",
          { groupKey, groupType, traits },
          { client_id: clientId }
        );
      }
    },
    setTraits(traits: Fields) {
      if (visitor.profileId && !isSkipped()) {
        send(visitor.profileId, traits);
      }
    },
    suspend,
    suspendOtherTab,
  };
};
export type Profiles = ReturnType<typeof createProfiles>;
