import { exposeGlobal } from "@ownside/core/client";
import {
  fieldsOf,
  isFields,
  isNumber,
  isText,
  listOf,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { summarizeTcf } from "./consent-string.js";
import type { PageState } from "./page.js";

export type PlatformCallback = (data: Value, success?: boolean) => void;
export type TcfApi = (
  command: string,
  version: number,
  callback: PlatformCallback,
  parameter?: Value
) => void;
export type GppApi = (
  command: string,
  callback: PlatformCallback,
  parameter?: Value
) => void;
/** The retired TCF v1 function. */
export type CmpApi = (
  command: string,
  parameter: Value,
  callback: PlatformCallback
) => void;
export interface PlatformHost extends Window {
  __cmp?: CmpApi;
  __gpp?: GppApi;
  __tcfapi?: TcfApi;
}

const cmpId = 54;
const listVersion = 182;
// AdRoll never reports a decision for this vendor.
const hiddenVendor = "384";

const flagOf = (value: Value) =>
  value === null || value === undefined ? value : Boolean(value);
const fromBits = (value: Value, count: Value): Value => {
  const bits = numberOf(value);
  if (bits === undefined) {
    return value ?? undefined;
  }
  return Object.fromEntries(
    Array.from({ length: numberOf(count) ?? 0 }, (_, index) => [
      index + 1,
      Math.floor(bits / 2 ** index) % 2 === 1,
    ])
  );
};
const fromList = (value: Value, count = 0): Value => {
  const listed = listOf(value).filter((item) => isNumber(item) || isText(item));
  if (listed.length === 0) {
    return undefined;
  }
  const all = Array.from({ length: count }, (_, index) => [index + 1, false]);
  return Object.fromEntries([...all, ...listed.map((item) => [item, true])]);
};
const forVendors = (value: Value, wanted: Value): Value => {
  const { [hiddenVendor]: _hidden, ...decisions } = fieldsOf(value);
  const ids = listOf(wanted);
  return ids.length > 0
    ? Object.fromEntries(
        ids.map((id) => [String(id), Boolean(decisions[String(id)])])
      )
    : decisions;
};
const restrictionsOf = (value: Value): Value => {
  if (!value) {
    return undefined;
  }
  const found: Record<string, Fields> = {};
  for (const entry of listOf(value)) {
    const fields = fieldsOf(entry);
    const purpose = fields.purpose_id ?? fields.PurposeId;
    const vendors = listOf(fields.vendors ?? fields.PubRestrictionEntry);
    if (purpose && vendors.length > 0) {
      const key = String(purpose);
      const rules = found[key] ?? {};
      found[key] = rules;
      for (const vendor of vendors) {
        rules[String(vendor)] = fields.restriction ?? fields.RestrictionType;
      }
    }
  }
  return found;
};
const reportedId = (value: Value) => (value === 130 ? cmpId : value);

/** Answer TCF and GPP questions from AdRoll's consent record. */
const createAnswers = ({ globals }: PageState) => {
  const bannerShown = () => globals.__adroll_consent_banner?.state === "banner";
  const gpp = () => globals.__adroll_consent_gpp ?? {};
  const section = () => {
    const found = fieldsOf(gpp().sections).tcfeuv2;
    return isFields(found) ? found : undefined;
  };
  const tcfData = (wanted?: Value): Fields => {
    const gdprApplies = flagOf(globals.__adroll_consent_is_gdpr);
    const data = globals.__adroll_consent_data ?? {};
    const cookie = data.eucookie;
    const decoded = section();
    const common = { cmpStatus: "loaded", gdprApplies, tcfPolicyVersion: 2 };
    if (cookie) {
      const publisher = fieldsOf(cookie.publisher_tc);
      const count = publisher.num_custom_purposes;
      return {
        ...common,
        cmpId: reportedId(cookie.cmp_id),
        cmpVersion: cookie.cmp_version,
        gvlVersion: cookie.vendor_list_version,
        isServiceSpecific: flagOf(cookie.is_service_specific),
        publisher: {
          consents: fromBits(publisher.pub_purposes_consent, 24),
          customPurpose: {
            consents: fromBits(publisher.custom_purposes_consent, count),
            legitimateInterests: fromBits(
              publisher.custom_purposes_li_transparency,
              count
            ),
          },
          legitimateInterests: fromBits(
            publisher.pub_purposes_li_transparency,
            24
          ),
          restrictions: restrictionsOf(cookie.publisher_restrictions),
        },
        publisherCC: cookie.publisher_iso_country,
        purpose: {
          consents: fromBits(cookie.purposes_allowed, 24),
          legitimateInterests: fromBits(cookie.purposes_li_transparency, 24),
        },
        purposeOneTreatment: flagOf(cookie.purpose_one_treatment),
        specialFeatureOptins: fromBits(cookie.special_feature_opt_ins, 12),
        tcString: data.euconsent,
        useNonStandardStacks: flagOf(cookie.use_non_standard_stacks),
        vendor: {
          consents: forVendors(cookie.vendor_consent, wanted),
          legitimateInterests: forVendors(
            cookie.vendor_legitimate_interest,
            wanted
          ),
          vendorsDisclosed: forVendors(
            fromList(cookie.disclosed_vendors),
            wanted
          ),
        },
      };
    }
    if (decoded) {
      return {
        ...common,
        cmpId: reportedId(decoded.CmpId),
        cmpVersion: decoded.CmpVersion,
        gvlVersion: decoded.VendorListVersion,
        isServiceSpecific: decoded.IsServiceSpecific,
        publisher: {
          restrictions: restrictionsOf(decoded.PublisherRestrictions),
        },
        publisherCC: decoded.PublisherCC,
        purpose: {
          consents: fromList(decoded.PurposeConsent, 24),
          legitimateInterests: fromList(decoded.PurposesLITransparency, 24),
        },
        purposeOneTreatment: decoded.PurposeOneTreatment,
        specialFeatureOptins: fromList(decoded.SpecialFeatureOptIns, 12),
        tcString: decoded.str,
        useNonStandardStacks: decoded.UseNonStandardStacks,
        vendor: {
          consents: forVendors(fromList(decoded.VendorConsent), wanted),
          legitimateInterests: forVendors(
            fromList(decoded.VendorLegitimateInterest),
            wanted
          ),
          vendorsDisclosed: forVendors(
            fromList(decoded.DisclosedVendors),
            wanted
          ),
        },
      };
    }
    return {
      ...common,
      publisher: { customPurpose: {} },
      purpose: {},
      vendor: {},
    };
  };
  const tcfPing = (): Fields => {
    const data = tcfData();
    const shownStatus = bannerShown() ? "visible" : "hidden";
    return {
      apiVersion: "2.4",
      cmpId: data.cmpId || cmpId,
      cmpLoaded: true,
      cmpStatus: "loaded",
      cmpVersion: data.cmpVersion || 1,
      displayStatus: data.gdprApplies ? shownStatus : "disabled",
      gdprApplies: data.gdprApplies,
      gvlVersion: data.gvlVersion || listVersion,
      tcfPolicyVersion: data.tcfPolicyVersion,
    };
  };
  const gppPing = (): Fields => {
    const { header, sections, str } = gpp();
    const ready = Boolean(str && header && sections);
    return {
      applicableSections: globals.__adroll_consent_is_gdpr ? [2] : [-1],
      cmpDisplayStatus: bannerShown() ? "visible" : "hidden",
      cmpId,
      cmpStatus: globals.__adroll_consent_data ? "loaded" : "loading",
      gppString: str,
      gppVersion: "1.1",
      parsedSections: sections,
      sectionList: ready ? fieldsOf(header).Sections : [],
      signalStatus: ready ? "ready" : "not ready",
      supportedAPIs: ["2:tcfeuv2"],
    };
  };
  const gppSection = (name: Value) => {
    const { sections } = gpp();
    return isFields(sections) ? sections[textOf(name) ?? ""] : undefined;
  };
  /** Answers of the retired `__cmp`, or undefined for a command that it does not know. */
  const cmp = (
    command: string,
    parameter: Value
  ): [Value, boolean] | undefined => {
    const consent = globals.__adroll_consent_data?.euconsent ?? "";
    const gdprApplies = Boolean(globals.__adroll_consent_is_gdpr);
    const first = fieldsOf(fieldsOf(gpp().sections).tcfeuv1);
    const second = section() ?? {};
    if (command === "ping") {
      const cmpLoaded = Boolean(consent || gpp().str);
      return [{ cmpLoaded, gdprAppliesGlobally: false }, true];
    }
    if (command === "getConsentData") {
      if (parameter && String(parameter) !== "1.1") {
        return [null, false];
      }
      const consentData = consent || (textOf(second.str) ?? "");
      return [{ consentData, gdprApplies, hasGlobalScope: false }, true];
    }
    if (command !== "getVendorConsents") {
      return undefined;
    }
    const { highest, metadata, purposes } = summarizeTcf(
      consent || (textOf(first.str) ?? textOf(second.str) ?? "")
    );
    const known: Fields = {
      ...fieldsOf(globals.__adroll_consent),
      ...fieldsOf(fromList(fieldsOf(first.TcfV1Consent).VendorIds)),
      ...fieldsOf(fromList(second.VendorConsent)),
    };
    const wanted = listOf(parameter).map(String);
    const names =
      wanted.length > 0
        ? wanted
        : [
            ...Object.keys(known),
            ...Array.from({ length: highest }, (_, index) => `${index + 1}`),
          ];
    const vendorConsents = Object.fromEntries(
      names.map((name) => [name, known[name] ?? null])
    );
    return [
      {
        gdprApplies,
        hasGlobalScope: false,
        metadata,
        purposeConsents: purposes,
        vendorConsents,
      },
      true,
    ];
  };
  return { bannerShown, cmp, gpp, gppPing, gppSection, tcfData, tcfPing };
};

const stubTcfPing: Fields = {
  apiVersion: "2.4",
  cmpId,
  cmpLoaded: false,
  cmpStatus: "loaded",
  cmpVersion: 1,
  displayStatus: undefined,
  gdprApplies: undefined,
  gvlVersion: listVersion,
  tcfPolicyVersion: 2,
};
const stubGppPing = (): Fields => ({
  applicableSections: [-1],
  cmpDisplayStatus: "hidden",
  cmpId: 0,
  cmpStatus: "stub",
  gppString: "",
  gppVersion: "1.1",
  sectionList: [],
  supportedAPIs: ["2:tcfeuv2"],
});

/** Let other frames reach the TCF API through messages. */
const serveFrames = (signal: AbortSignal, api: TcfApi) => {
  /** The listeners that each window added. No window can remove those of another. */
  const owned = new WeakMap<MessageEventSource, Set<string>>();
  window.addEventListener(
    "message",
    ({ data, source }: MessageEvent<Value>) => {
      const message = isText(data) ? parseFields(data) : fieldsOf(data);
      const call = fieldsOf(message?.__tcfapiCall);
      const command = textOf(call.command);
      if (!command || !source) {
        return;
      }
      const ids = owned.get(source) ?? new Set<string>();
      owned.set(source, ids);
      const answer: PlatformCallback = (returnValue, success) => {
        if (command === "addEventListener") {
          const { listenerId } = fieldsOf(returnValue);
          if (isText(listenerId)) {
            ids.add(listenerId);
          }
        }
        const reply = { callId: call.callId, returnValue, success };
        source.postMessage(JSON.stringify({ __tcfapiReturn: reply }), {
          targetOrigin: "*",
        });
      };
      if (
        command === "removeEventListener" &&
        !ids.delete(String(call.parameter))
      ) {
        answer(false);
        return;
      }
      api(command, numberOf(call.version) ?? 2, answer, call.parameter);
    },
    { capture: true, signal }
  );
  const locator = document.createElement("iframe");
  locator.name = "__tcfapiLocator";
  locator.style.cssText =
    "width:0;height:0;border:0;padding:0;visibility:hidden;position:absolute;margin:0 0 0 -1000px";
  document.body.append(locator);
  signal.addEventListener("abort", () => locator.remove(), { once: true });
};

export interface Platform {
  /** Tell listeners about a decision. */
  announce: () => void;
  /** Answer from the consent record instead of holding questions. */
  ready: () => void;
}
const none: Platform = {
  announce: () => {
    // Another platform tells its own listeners.
  },
  ready: () => {
    // Another platform answers.
  },
};

/**
 * Provide the IAB TCF and GPP functions from AdRoll's consent record. A page that
 * already has a consent platform keeps it.
 */
export const installPlatform = (
  signal: AbortSignal,
  host: PlatformHost,
  state: PageState
): Platform => {
  if (host.__cmp || host.__gpp || host.__tcfapi) {
    return none;
  }
  const { globals } = state;
  const answers = createAnswers(state);
  const tcfListeners = new Map<string, PlatformCallback>();
  const gppListeners = new Map<string, PlatformCallback>();
  let waiting: Parameters<TcfApi>[] = [];
  let waitingCmp: Parameters<CmpApi>[] = [];
  let answering = false;
  let gppCount = 0;
  let tcfCount = 0;
  let announced: string | null | undefined;
  // Whether listeners know of a banner that has closed since.
  let answered = false;
  const open = () =>
    globals.__adroll_consent_data?.arconsent === null || answers.bannerShown();

  const tellTcf = (id: string, listener: PlatformCallback) => {
    const data = answers.tcfData();
    if (!data.cmpId) {
      Object.assign(data, { cmpId, cmpVersion: 1, gvlVersion: listVersion });
    }
    const closedStatus = answered ? "useractioncomplete" : "tcloaded";
    data.eventStatus = open() ? "cmpuishown" : closedStatus;
    data.listenerId = id;
    listener(data, true);
    answered ||= answers.bannerShown();
  };
  const tcfAnswer: TcfApi = (command, _version, answer, parameter) => {
    if (command === "addEventListener") {
      tcfCount += 1;
      const id = `tcfv2_${tcfCount}`;
      tcfListeners.set(id, answer);
      tellTcf(id, answer);
    } else if (command === "removeEventListener") {
      answer(tcfListeners.delete(String(parameter)));
    } else if (command === "getTCData") {
      answer(answers.tcfData(parameter), true);
    } else if (command === "ping") {
      answer(answers.tcfPing(), true);
    } else {
      answer(null, false);
    }
  };
  const tcfapi: TcfApi = (command, version, answer, parameter) => {
    if (answering) {
      tcfAnswer(command, version, answer, parameter);
    } else if (command === "ping") {
      answer(stubTcfPing, true);
    } else {
      waiting.push([command, version, answer, parameter]);
    }
  };

  const tellGpp = (id: string, listener: PlatformCallback) => {
    const pingData = answers.gppPing();
    const events: [string, string][] = [];
    if (open()) {
      events.push(
        ["cmpStatus", "loaded"],
        ["signalStatus", "not ready"],
        ["cmpDisplayStatus", "visible"]
      );
    } else if (answered) {
      events.push(["cmpDisplayStatus", "hidden"], ["signalStatus", "ready"]);
    } else {
      events.push(["cmpStatus", "loaded"]);
    }
    if (announced !== globals.__adroll_consent_data?.euconsent) {
      events.push(["sectionChange", "tcfeuv2"]);
    }
    for (const [eventName, data] of events) {
      listener({ data, eventName, listenerId: id, pingData }, true);
    }
    answered ||= answers.bannerShown();
  };
  const gppAnswer = (
    command: string,
    answer: PlatformCallback,
    parameter: Value
  ): Value => {
    const pingData = answering ? answers.gppPing() : stubGppPing();
    if (command === "ping") {
      return pingData;
    }
    if (command === "addEventListener") {
      gppCount += 1;
      const listenerId = `gpp_${gppCount}`;
      gppListeners.set(listenerId, answer);
      const eventName = "listenerRegistered";
      return { data: true, eventName, listenerId, pingData };
    }
    if (command === "removeEventListener") {
      const data = gppListeners.delete(String(parameter));
      const eventName = "listenerRemoved";
      return { data, eventName, listenerId: parameter, pingData };
    }
    if (!answering || !answers.gpp().str) {
      return null;
    }
    if (command === "hasSection") {
      return answers.gppSection(parameter) !== undefined;
    }
    if (command === "getSection") {
      const found = answers.gppSection(parameter);
      return found === undefined ? null : [found];
    }
    const [section, field = ""] = String(parameter).split(".");
    return fieldsOf(answers.gppSection(section))[field] || null;
  };
  const commands = new Set([
    "addEventListener",
    "getField",
    "getSection",
    "hasSection",
    "ping",
    "removeEventListener",
  ]);
  const gpp: GppApi = (command, answer, parameter) => {
    if (commands.has(command)) {
      answer(gppAnswer(command, answer, parameter), true);
    } else {
      answer(null, !answering);
    }
  };

  const cmpAnswer: CmpApi = (command, parameter, answer) => {
    const reply = answers.cmp(command, parameter);
    if (reply) {
      answer(...reply);
    }
  };
  const cmp: CmpApi = (command, parameter, answer) => {
    if (answering) {
      cmpAnswer(command, parameter, answer);
    } else if (command === "ping") {
      answer({ cmpLoaded: false, gdprAppliesGlobally: false });
    } else {
      waitingCmp.push([command, parameter, answer]);
    }
  };

  const restore = [
    exposeGlobal(host, "__cmp", cmp),
    exposeGlobal(host, "__tcfapi", tcfapi),
    exposeGlobal(host, "__gpp", gpp),
  ];
  signal.addEventListener(
    "abort",
    () => {
      for (const undo of restore) {
        undo();
      }
    },
    { once: true }
  );
  serveFrames(signal, tcfapi);
  return {
    announce() {
      for (const [id, listener] of tcfListeners) {
        tellTcf(id, listener);
      }
      for (const [id, listener] of gppListeners) {
        tellGpp(id, listener);
      }
      answered &&= answers.bannerShown();
      announced = globals.__adroll_consent_data?.euconsent;
    },
    ready() {
      answering = true;
      const retired = waitingCmp;
      waitingCmp = [];
      for (const call of retired) {
        cmpAnswer(...call);
      }
      const calls = waiting;
      waiting = [];
      for (const call of calls) {
        tcfAnswer(...call);
      }
    },
  };
};
