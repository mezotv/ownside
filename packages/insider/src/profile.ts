import { later } from "@ownside/core/client";
import {
  fieldsOf,
  isFields,
  isText,
  parseFields,
  parseValue,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { addQuery, pageParameter } from "./addresses.js";
import { eventOrDelay } from "./bus.js";
import type { Campaigns } from "./campaigns.js";
import { inDays, inFuture, SECOND } from "./clock.js";
import { debug, LEVEL } from "./debug.js";
import { EVENTS } from "./events.js";
import type { HitSender } from "./hits.js";
import { NAMES } from "./names.js";
import type { Reply } from "./network.js";
import type { PageFacts } from "./page-facts.js";
import { describePageView } from "./page-view.js";
import type { Predictive } from "./predictive.js";
import type { Site } from "./site.js";
import { decodeText, hashText } from "./text.js";
import { identifiersOf, readUser } from "./user-data.js";
import { describeUser, isContact } from "./user-event.js";

export interface Unification {
  campaignId?: number | string | undefined;
  /** An address that the visitor just entered. */
  email?: string | undefined;
  force?: boolean;
  /** A reference to the visitor from a link that Insider made. */
  reference?: string;
  /** A form was sent. The profile of the page visitor stays as it is. */
  separate?: boolean;
  /** Ask for the visitor and the person in the form in one request. */
  together?: boolean;
  user?: Fields | undefined;
  /** Says whether the first campaigns can stop waiting. */
  waited?: boolean;
}
const validId = /^[A-Za-z\d][A-Za-z\d.-]{0,99}$/u;

declare global {
  interface Window {
    spApiUserData?: Fields[];
  }
}

const idFrom = (text: string | null) => {
  const stored = parseValue(text);
  return isFields(stored) ? stored.data : text;
};
const legacyUser = () => window.spApiUserData?.[0];

/** Send the page view and the profile, after asking who the visitor is. */
export const createProfile = (
  site: Site,
  options: {
    campaigns: Campaigns;
    facts: () => PageFacts;
    hits: HitSender;
    predictive: Predictive;
  }
) => {
  const { bus, data, flow, hosts, memory, network, settings, signal, store } =
    site;
  const { visitor, worker } = site;
  const { campaigns, hits, predictive } = options;
  const partner = settings.partner.pName;
  let facts: PageFacts | undefined;
  let form: Fields | undefined;
  let isLead = false;
  let mayDescribeUser = true;
  let unifiedId: string | null = null;
  let foreignId: string | undefined;
  let cancelWait: (() => void) | undefined;

  const user = () => {
    const matches =
      settings.partner.unification && data.current()?.user !== undefined;
    const legacy = legacyUser();
    return !matches && legacy
      ? { ...legacy }
      : readUser({ data, form, isLead, matches });
  };
  const currentId = () => visitor.id ?? "";
  const leadId = () =>
    flow.essentialOnly ? memory.leadId : store.get(NAMES.leadId);
  const setLeadId = (id: string) => {
    if (flow.essentialOnly) {
      memory.leadId = id;
    } else {
      store.set(NAMES.leadId, id, { expires: inFuture(10 * SECOND) });
    }
  };
  const userId = () => (isLead && String(leadId() || "")) || currentId();
  /** Another tab of the site can meanwhile belong to somebody else. */
  const isForeign = () =>
    Boolean(unifiedId && foreignId) &&
    currentId() === foreignId &&
    currentId() !== unifiedId &&
    userId() === currentId() &&
    Object.keys(user()).length > 0;

  const describe = () =>
    describeUser(
      site,
      user(),
      { lead: store.get(NAMES.leadId), user: userId() },
      legacyUser()
    );
  const sender = {
    deliver(event: Fields) {
      worker.whenReady(() => {
        worker.ask("getPushStorageData", (push) => {
          const contact = isContact(
            event,
            push.insdrSubsId || store.get(NAMES.pushToken),
            store.get(NAMES.unifiedBy)
          );
          const payload = { ...event, contact };
          if (!isForeign() && (store.get(NAMES.contact) || false) !== contact) {
            // A new contact gets all attributes again.
            store.remove(NAMES.customAttributes);
            store.set(NAMES.contact, contact, { expires: inDays(365) });
            sender.send();
            return;
          }
          const hash = hashText(JSON.stringify(payload));
          if (hash === store.get(NAMES.userHash)) {
            return;
          }
          store.set(NAMES.userHash, hash, { expires: inDays(365) });
          if (
            !contact &&
            Object.keys(fieldsOf(event.custom_attributes)).length === 0
          ) {
            return;
          }
          hits.send(payload);
          store.remove(NAMES.leadId);
        });
      });
    },
    send() {
      const event = describe();
      if (hits.isComplete(event)) {
        sender.deliver(event);
      }
    },
  };

  const sendPageView = () => {
    facts ??= options.facts();
    const known = isLead ? undefined : facts;
    const payload = describePageView(site, campaigns, known, userId());
    const url = settings.predictive.hitAPIExtraPayloadActive
      ? addQuery(hosts.hit, [
          ["userId", currentId()],
          ["partnerName", partner],
          ["pageType", String(known?.pageType)],
          ["eventType", "pageView"],
          ["currentUrl", String(known?.url)],
        ])
      : hosts.hit;
    if (hits.isComplete(payload)) {
      hits.send(payload, url);
    }
  };
  const sendBoth = () => {
    const isFirst = !store.session.get(NAMES.firstPageView);
    sendPageView();
    if (isForeign()) {
      debug(
        "Hit user event skipped: spUID %s was written by another tab.",
        LEVEL.debug,
        currentId()
      );
    } else if (!settings.partner.cuebs || mayDescribeUser) {
      sender.send();
    }
    if (isFirst) {
      store.session.set(NAMES.firstPageView, 1);
    }
  };
  const sendRequests = () => {
    const isFirst = !store.session.get(NAMES.firstPageView);
    later(
      signal,
      isFirst ? settings.partner.userEventFirstSendDelay : 0,
      () => {
        cancelWait?.();
        if (store.get(NAMES.userLocation)) {
          sendBoth();
          return;
        }
        // Wait a moment for the city, which is part of the page view.
        const waiting = new AbortController();
        cancelWait = () => waiting.abort();
        eventOrDelay(
          AbortSignal.any([signal, waiting.signal]),
          bus,
          EVENTS.locationReady,
          SECOND,
          sendBoth
        );
      }
    );
  };
  /** The old ID must not receive push messages for the new one. */
  const releaseId = () =>
    hits.send(
      Object.fromEntries([
        ["version", "1.0"],
        ["partner_name", partner],
        ["user_id", currentId()],
        ["event", "user"],
        ["webpush_optin", false],
      ])
    );

  const describeRequest = (request: Unification): Fields =>
    Object.fromEntries([
      ["partner", partner],
      ...(request.separate ? [] : [["insider_id", currentId()]]),
      ["identifiers", identifiersOf(user(), request.email)],
      ["source", "web"],
      ...(request.reference && !request.separate
        ? [["ref_id", request.reference]]
        : []),
    ]);
  const isNeeded = (payload: Fields, force = false) => {
    const count = Object.keys(fieldsOf(payload.identifiers)).length;
    const isComplete = payload.ref_id ? count === 0 : count > 0;
    return (
      isComplete &&
      (force ||
        hashText(JSON.stringify(payload)) !== store.get(NAMES.userDataHash))
    );
  };
  const announce = (request: Unification, status: string, lead?: string) => {
    if (status !== "error") {
      bus.dispatch(EVENTS.unification, request.campaignId);
    }
    bus.dispatch(`${EVENTS.submitForm}${String(request.campaignId)}`, lead);
    if (request.waited && settings.partner.euscfs) {
      bus.dispatch("hit:userUnification:completed", status);
    }
  };
  const accept = (request: Unification, id: string, lead: string) => {
    // The original remembers the request with the ID from before the answer.
    const payload = describeRequest(request);
    if (id !== currentId()) {
      releaseId();
    }
    if (request.separate) {
      setLeadId(lead);
    } else {
      visitor.set(id);
      if (request.together) {
        setLeadId(lead);
      }
    }
    unifiedId = currentId();
    store.set(NAMES.userDataHash, hashText(JSON.stringify(payload)), {
      expires: inDays(365),
    });
    store.set(NAMES.unifiedBy, Object.keys(fieldsOf(payload.identifiers)), {
      expires: inDays(365),
    });
    debug(
      "The user is unified and the new userId is set as %s",
      LEVEL.debug,
      id
    );
    bus.dispatch(EVENTS.userIdUpdate, id);
    predictive.load(sendRequests, true);
  };
  const receive = (request: Unification, { ok, text }: Reply) => {
    if (!ok) {
      mayDescribeUser = false;
      announce(request, "error");
      sendRequests();
      return;
    }
    const reply = request.together ? parseFields(text) : undefined;
    const id = request.together ? String(reply?.spUID ?? "") : text;
    const lead = request.together ? String(reply?.leadSPUID ?? "") : text;
    const isValid = Boolean(id && lead);
    if (isValid) {
      accept(request, id, lead);
    } else {
      sendRequests();
    }
    bus.dispatch(EVENTS.unification, request.campaignId);
    bus.dispatch(`${EVENTS.submitForm}${String(request.campaignId)}`, lead);
    bus.dispatch(EVENTS.registered);
    if (request.waited && settings.partner.euscfs) {
      bus.dispatch(
        "hit:userUnification:completed",
        isValid ? "success" : "error"
      );
    }
  };
  const unify = (request: Unification) => {
    mayDescribeUser = true;
    form = request.user ?? form;
    const payload = describeRequest(request);
    const isPending = Boolean(store.session.get(NAMES.loginPending));
    if (isPending) {
      store.session.remove(NAMES.loginPending);
    }
    const migration = settings.partner.rmuns;
    if (
      (isPending ||
        (migration?.enabled &&
          !flow.analyticsOnly &&
          store.get(NAMES.remigrate) !== migration.key)) &&
      Object.keys(fieldsOf(payload.identifiers)).length > 0
    ) {
      store.remove(NAMES.userDataHash);
      store.set(NAMES.remigrate, migration?.key, { expires: inDays(365) });
    }
    if (!isNeeded(payload, request.force)) {
      sendRequests();
      setLeadId(currentId());
      announce(request, "skipped");
      return;
    }
    debug("Unification request sent.");
    network.postJson(
      request.together
        ? `${hosts.carrier}v2/contact/ucd/unification`
        : hosts.identity,
      payload,
      {
        timeout: 10 * SECOND,
        ...(request.together && { headers: { partner } }),
      },
      (reply) => receive(request, reply)
    );
  };
  const adoptFromLink = () => {
    const id = pageParameter("unifiedUserID");
    if (!id) {
      return;
    }
    if (!validId.test(id)) {
      debug(
        "unifiedUserID is not in the user id format, the user is not unified.",
        LEVEL.warning
      );
      return;
    }
    releaseId();
    visitor.set(id);
    bus.dispatch(EVENTS.userIdUpdate, id);
  };
  const watchOtherTabs = () => {
    window.addEventListener(
      "storage",
      (event) => {
        const id = idFrom(event.newValue);
        if (
          event.key === NAMES.userId &&
          isText(id) &&
          id !== "" &&
          idFrom(event.oldValue) !== id
        ) {
          foreignId = id;
        }
      },
      { signal }
    );
  };

  return {
    leadId,
    /** Send attributes that the page collected, together with the profile. */
    sendAttributes(attributes: Fields) {
      const event = describeUser(
        {
          ...site,
          memory: { ...memory, additionalAttributes: attributes },
        },
        {},
        { lead: store.get(NAMES.leadId), user: currentId() }
      );
      memory.additionalAttributes = attributes;
      hits.send(event);
    },
    start() {
      mayDescribeUser = true;
      if (flow.essentialOnly) {
        return;
      }
      watchOtherTabs();
      if (store.get(NAMES.partnerName) !== partner) {
        store.remove(NAMES.customAttributes);
      }
      facts = options.facts();
      site.session.rememberSource();
      if (!settings.partner.unification) {
        sendRequests();
        bus.dispatch(EVENTS.registered);
        return;
      }
      adoptFromLink();
      if (pageParameter("msKey")) {
        const waiting = new AbortController();
        bus.on(
          AbortSignal.any([signal, waiting.signal]),
          EVENTS.profileKnown,
          (id: Value) => {
            waiting.abort();
            unify({ reference: isText(id) ? id : "" });
          }
        );
        return;
      }
      unify({
        reference: decodeText(
          pageParameter("ins_iid") || pageParameter("insUuid")
        ),
        waited: true,
      });
    },
    /** Match the person who filled in a form. */
    submit(request: Omit<Unification, "reference" | "waited">) {
      isLead = true;
      unify(request);
    },
    /** Whether the first campaigns can wait for an answer. */
    get willUnify() {
      return (
        !flow.essentialOnly &&
        settings.partner.unification &&
        !pageParameter("msKey")
      );
    },
  };
};
export type Profile = ReturnType<typeof createProfile>;
