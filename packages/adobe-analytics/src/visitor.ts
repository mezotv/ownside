import {
  fieldsOf,
  isFields,
  isText,
  listOf,
  parseFields,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { Categories } from "./opt-in.js";
import type { OptIn } from "./opt-in.js";
import { isWebAddress } from "./page-safety.js";
import { enroll, ensureGlobal } from "./page.js";
import type { Page } from "./page.js";
import { fallbackVisitorId, isString, randomInteger } from "./tracker-text.js";
import {
  ageOf,
  handoverText,
  addParameter,
  readHandover,
} from "./visitor-address.js";
import {
  answerWith,
  createVisitorFields,
  defaultServer,
  defaultTimeout,
  optOutOf,
} from "./visitor-fields.js";
import type { Answer } from "./visitor-fields.js";
import { createIdentities } from "./visitor-identities.js";
import {
  createVisitorStore,
  isIdentifier,
  visitorVersion,
} from "./visitor-store.js";
import { createVisitorSync } from "./visitor-sync.js";
import { globalOptOut } from "./visitor-types.js";
import type {
  CustomerInput,
  PublishResult,
  Visitor,
  VisitorConfig,
  VisitorField,
  VisitorValues,
} from "./visitor-types.js";

const longestHandover = 5;
const randomName = () =>
  Array.from({ length: 5 }, () => randomInteger(36).toString(36)).join("");

const consumers = (value: Fields) =>
  new Set(Object.keys(value).filter((name) => value[name]));

/** Connect one organization's visitor ID service to this page. */
export const createVisitor = (
  page: Page,
  organization: string,
  config: VisitorConfig,
  optIn: OptIn
): Visitor => {
  const { host, later, signal, track } = page;
  const store = createVisitorStore(config, organization);
  const sync = createVisitorSync(page, config, store);
  const identities = createIdentities(store);
  const fields = createVisitorFields(page, {
    config,
    identities,
    optIn,
    organization,
    store,
    sync,
  });
  const releasedAnswers: Answer[] = [];
  let released: string | undefined;
  let releasing = false;
  let started = false;
  let sdid = { consumed: new Set<string>(), value: "" };
  let lastSdid = { consumed: new Set<string>(), value: "" };
  const getMid: Visitor["getMarketingCloudVisitorID"] = (reply, force) =>
    fields.remote("MCMID", reply, force, fields.serviceAddress());
  const getAid: Visitor["getAnalyticsVisitorID"] = (reply, force) => {
    if (!fields.hasAnalytics) {
      answerWith(reply, "");
      return "";
    }
    const mid = getMid(() => {
      getAid(reply, true);
    });
    return mid
      ? fields.remote("MCAID", reply, force, fields.analyticsAddress(mid))
      : "";
  };
  /** Audience fields need the visitor ID and the older Analytics ID first. */
  const getAudience =
    (field: "MCAAMB" | "MCAAMLH"): Visitor["getAudienceManagerBlob"] =>
    (reply, force) => {
      const again = () => {
        getAudience(field)(reply, true);
      };
      if (!getMid(again)) {
        return "";
      }
      const aid =
        store.get("MCAID") || (fields.hasAnalytics ? getAid(again) : "");
      if (!aid && fields.hasAnalytics) {
        return "";
      }
      if (field === "MCAAMB" && identities.differs) {
        store.expire("MCAAMB", -1);
      }
      return fields.remote(field, reply, force, fields.serviceAddress());
    };
  const getBlob = getAudience("MCAAMB");
  const readRegion = getAudience("MCAAMLH");
  const shown = (value: string) =>
    value && store.isNumeric("MCAAMLH") ? Number(value) : value;
  /** The answer that brought the region holds a number. The cookie holds text. */
  const getRegion: Visitor["getLocationHint"] = (reply, force) => {
    const listener = (value: string) => answerWith(reply, shown(value));
    return shown(readRegion(reply ? listener : undefined, force));
  };

  /** Ask for the opt-out alone when the visitor ID is not permitted. */
  const askOptOut = async () => {
    const { response } = await fields.ask(
      fields
        .serviceAddress()
        .replace(".demdex.net/id?", ".demdex.net/optOutStatus?")
    );
    releasing = false;
    if (signal.aborted) {
      return;
    }
    const { lifetime, value } = optOutOf(response ?? {});
    released = value;
    later(lifetime * 1000, () => {
      released = undefined;
    });
    for (const reply of releasedAnswers.splice(0)) {
      reply(value);
    }
  };
  const getOptOut: Visitor["getOptOut"] = (reply, force) => {
    if (fields.permitted()) {
      return fields.remote("MCOPTOUT", reply, force, fields.serviceAddress());
    }
    const listener = (value: string) => answerWith(reply, value);
    if (released !== undefined) {
      listener(released);
      return released;
    }
    releasedAnswers.push(listener);
    if (!releasing && !signal.aborted) {
      releasing = true;
      track(askOptOut());
    }
    return null;
  };
  const isOptedOut: Visitor["isOptedOut"] = (reply, type, force) => {
    const matches = (value: string) =>
      value === globalOptOut || value.includes(type || globalOptOut);
    const value = getOptOut(
      (answer) => answerWith(reply, matches(answer)),
      force
    );
    return value ? matches(value) : null;
  };

  const getValues: Visitor["getVisitorValues"] = (reply, names) => {
    const values: VisitorValues = {};
    const readers: Record<
      VisitorField,
      (done: (value: boolean | number | string) => void) => void
    > = {
      MCAAMB: (done) => {
        getBlob(done, true);
      },
      MCAAMLH: (done) => {
        getRegion(done, true);
      },
      MCAID: (done) => {
        getAid(done, true);
      },
      MCMID: (done) => {
        getMid(done, true);
      },
      MCOPTOUT: (done) => {
        isOptedOut(done, undefined, true);
      },
    };
    const wanted: VisitorField[] = names?.length
      ? names
      : ["MCMID", "MCOPTOUT", "MCAID", "MCAAMLH", "MCAAMB"];
    const missing = new Set(wanted);
    let replied = false;
    const receive =
      (name: VisitorField) => (value: boolean | number | string) => {
        Object.assign(values, { [name]: value });
        missing.delete(name);
        if (!missing.size && !replied) {
          replied = true;
          reply(values);
        }
      };
    for (const name of wanted) {
      readers[name](receive(name));
    }
  };

  const setIdentities =
    (apply: (ids: CustomerInput, hashType?: string) => boolean | undefined) =>
    (ids: CustomerInput, hashType?: string) => {
      if (!fields.usable() || isOptedOut() || !ids) {
        return;
      }
      const result = apply(ids, hashType);
      if (identities.differs) {
        getBlob(() => identities.shared(), true);
      }
      return result;
    };
  const setCustomerIDs = setIdentities(identities.setSources);

  const restoreSdid = (state: Fields) => {
    sdid = {
      consumed: consumers(fieldsOf(state.supplementalDataIDCurrentConsumed)),
      value: String(state.supplementalDataIDCurrent ?? ""),
    };
    lastSdid = {
      consumed: consumers(fieldsOf(state.supplementalDataIDLastConsumed)),
      value: String(state.supplementalDataIDLast ?? ""),
    };
  };
  const mergeState = (given?: string | Fields) => {
    const state = isText(given) ? parseFields(given) : given;
    if (given && !state) {
      throw new Error("`serverState` has an invalid format.");
    }
    const own = state?.[organization];
    if (isFields(own)) {
      if (isFields(own.customerIDs)) {
        // SAFETY: The server part of this library writes the same records.
        setCustomerIDs(own.customerIDs as CustomerInput);
      }
      restoreSdid(fieldsOf(own.sdid));
    }
  };
  /** Both visits of a personalized page view share one supplemental ID. */
  const getSdid: Visitor["getSupplementalDataID"] = (consumer, keep) => {
    const create = () => ({
      consumed: new Set<string>(),
      value: keep ? "" : fallbackVisitorId(),
    });
    if (!sdid.value && !keep) {
      sdid.value = fallbackVisitorId();
    }
    if (lastSdid.value && !lastSdid.consumed.has(consumer)) {
      lastSdid.consumed.add(consumer);
      return lastSdid.value;
    }
    if (sdid.value && sdid.consumed.has(consumer)) {
      lastSdid = sdid;
      sdid = create();
    }
    if (sdid.value) {
      sdid.consumed.add(consumer);
    }
    return sdid.value;
  };

  const readAddress = () => {
    const ids = readHandover("adobe_mc");
    if (
      ids?.get("MCORGID") === organization &&
      Math.floor(ageOf(ids) / 60) <= longestHandover
    ) {
      const mid = ids.get("MCMID") ?? "";
      const aid = ids.get("MCAID") ?? "";
      if (isIdentifier(mid)) {
        store.preferAddress();
        fields.receive("MC", mid);
      }
      store.expire("MCAAMB", -1);
      if (isIdentifier(aid)) {
        fields.receive("A", aid);
      }
    }
    const supplemental = readHandover("adobe_mc_sdid");
    const value = supplemental?.get("SDID");
    if (
      supplemental &&
      value &&
      supplemental.get("MCORGID") === organization &&
      ageOf(supplemental) < (config.sdidParamExpiry ?? 30)
    ) {
      sdid = { consumed: new Set(["SDID_URL_PARAM"]), value };
    }
  };
  const begin = () => {
    if (started || signal.aborted) {
      return;
    }
    started = true;
    if (config.resetBeforeVersion) {
      store.resetBefore(config.resetBeforeVersion);
    }
    readAddress();
    store.load();
    const day = Math.ceil(Date.now() / 864e5);
    const last = store.get("MCIDTS");
    if (sync.enabled() && (!last || day - Number(last) > 1)) {
      store.expire("MCAAMB", -1);
      store.set("MCIDTS", day);
    }
    getMid();
    getRegion();
    getBlob();
    mergeState(config.serverState);
    if (sync.enabled()) {
      sync.listen();
    }
  };
  const decided = () => {
    if (!optIn.isComplete || started) {
      return;
    }
    const approvedNow = optIn.isApproved(Categories.ECID);
    if (!optIn.isIabContext) {
      if (approvedNow) {
        begin();
      }
      return;
    }
    optIn.execute({
      callback: (_, data) => {
        fields.adoptConsent(data);
        if (approvedNow) {
          begin();
        } else {
          track(fields.load("MCAAMB", "AAM", fields.serviceAddress()));
        }
      },
      command: "iabPlugin.fetchConsentData",
    });
  };

  const visitor: Visitor = {
    ...config,
    AAMIDCallTimedOut: () => fields.timedOut("AAM"),
    AnalyticsIDCallTimedOut: () => fields.timedOut("A"),
    MCIDCallTimedOut: () => fields.timedOut("MC"),
    _c: "Visitor",
    appendSupplementalDataIDTo(address, id = getSdid(randomName(), true)) {
      return id
        ? addParameter(
            address,
            "adobe_mc_sdid",
            handoverText([
              ["SDID", id],
              ["MCORGID", organization],
            ])
          )
        : address;
    },
    appendVisitorIDsTo: (address) =>
      addParameter(
        address,
        "adobe_mc",
        handoverText([
          ["MCMID", store.get("MCMID")],
          ["MCAID", store.get("MCAID")],
          ["MCORGID", organization],
        ])
      ),
    audienceManagerServer: config.audienceManagerServer ?? defaultServer,
    cookieDomain: store.domain,
    cookieName: store.cookieName,
    getAnalyticsVisitorID: getAid,
    getAudienceManagerBlob: getBlob,
    getAudienceManagerLocationHint: getRegion,
    getCustomerIDs: () => identities.all().dataSources,
    getLocationHint: getRegion,
    getMarketingCloudVisitorID: getMid,
    getOptOut,
    getSupplementalDataID: getSdid,
    getVisitorValues: getValues,
    idSyncByDataSource: ({ dpid, dpuuid, minutesToLive }) =>
      dpuuid
        ? visitor.idSyncByURL({
            dpid,
            dpuuid,
            ...(minutesToLive !== undefined && { minutesToLive }),
            url: `//dpm.demdex.net/ibs:dpid=${dpid}&dpuuid=${dpuuid}`,
          })
        : "Error: config or config.dpuuid is empty",
    idSyncByURL({ dpid, dpuuid = "", minutesToLive = 20_160, url }) {
      if (!fields.usable() || isOptedOut()) {
        return;
      }
      if (!sync.enabled()) {
        return "Error: id syncs have been disabled";
      }
      if (!dpid) {
        return "Error: config.dpid is empty";
      }
      if (!url) {
        return "Error: config.url is empty";
      }
      if (!(minutesToLive > 0)) {
        return "Error: config.minutesToLive needs to be a positive number";
      }
      sync.queue(
        [
          "ibs",
          encodeURIComponent(dpid),
          "img",
          encodeURIComponent(url.replace(/^https?:/u, "")),
          Math.floor(minutesToLive),
          "",
          ["", dpid, dpuuid].map(encodeURIComponent).join(","),
        ].join("|")
      );
      return "Successfully queued";
    },
    idSyncGetOnPageSyncInfo() {
      store.load();
      return store.get("MCSYNCSOP");
    },
    init() {
      if (!optIn.doesOptInApply) {
        begin();
        return;
      }
      optIn.fetchPermissions(decided, true);
    },
    isAllowed: () => !signal.aborted && store.isAllowed(),
    isClientSideMarketingCloudVisitorID: () => fields.createdLocally,
    isOptedOut,
    loadSSL: config.loadSSL !== false,
    loadTimeout: config.loadTimeout ?? defaultTimeout,
    marketingCloudOrgID: organization,
    marketingCloudServer: config.marketingCloudServer ?? defaultServer,
    onReceiveEcid(reply) {
      if (fields.permitted()) {
        getMid(reply, true);
      } else {
        fields.awaitVisitor(reply);
      }
    },
    publishDestinations(given, texts, listener) {
      const reply =
        listener ?? (!isString(given) && given?.callback) ?? undefined;
      const answer = (result: PublishResult) => {
        if (reply) {
          reply(result);
        }
      };
      if (!sync.ready) {
        answer({
          error:
            "The destination publishing iframe is disabled in the Visitor library.",
        });
        return;
      }
      if (isString(given)) {
        const messages = listOf(texts).filter(isText).filter(Boolean);
        if (!given || !messages.length) {
          answer({
            error: given
              ? "messages is not a populated array."
              : "subdomain is not a populated string.",
          });
          return;
        }
        sync.publish(given, messages, answer);
        return;
      }
      if (!given) {
        answer({ error: "Invalid parameters passed." });
        return;
      }
      if (!given.subdomain || !given.urlDestinations?.length) {
        answer({
          error: given.subdomain
            ? "config.urlDestinations is not a populated array."
            : "config.subdomain is not a populated string.",
        });
        return;
      }
      const onPage = given.urlDestinations.filter(
        ({ hideReferrer, url }) => !hideReferrer && isWebAddress(url ?? "")
      );
      for (const [index, { url }] of onPage.entries()) {
        later(100 * (index + 1), () => {
          new Image().src = url ?? "";
        });
      }
      sync.publish(
        given.subdomain,
        given.urlDestinations.flatMap(({ hideReferrer, message }) =>
          hideReferrer && message ? [message] : []
        ),
        answer
      );
    },
    resetState(state) {
      if (state) {
        mergeState(state);
      } else {
        restoreSdid({});
      }
    },
    sdidParamExpiry: config.sdidParamExpiry ?? 30,
    sessionCookieName: store.sessionName,
    setAnalyticsVisitorID: (id) => fields.receive("A", id),
    setAsCoopSafe() {
      fields.setCoop(true);
    },
    setAsCoopUnsafe() {
      fields.setCoop(false);
    },
    setCustomerIDs,
    setMarketingCloudVisitorID: (id) => fields.receive("MC", id),
    syncIdentity: setIdentities(identities.setNamespaces),
    version: visitorVersion,
  };
  enroll(page, visitor);
  ensureGlobal(page, host, "adobe", {});
  return visitor;
};
