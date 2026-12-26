import type { ConsentMode } from "./consent.js";
import { consentDigit } from "./encoding.js";
import type { Query } from "./encoding.js";
import { inEconomicArea } from "./regions.js";
import type { Place } from "./regions.js";

type Flags = Record<string, boolean | undefined>;
interface TcfData {
  cmpId?: number;
  enableAdvertiserConsentMode?: boolean;
  eventStatus?: string;
  gdprApplies?: boolean;
  listenerId?: number;
  publisher?: { restrictions?: Record<string, Record<string, number>> };
  purpose?: { consents?: Flags; legitimateInterests?: Flags };
  tcString?: string;
  tcfPolicyVersion?: number;
  vendor?: { consents?: Flags; legitimateInterests?: Flags };
}
type TcfApi = (
  command: string,
  version: number,
  callback: (data: TcfData, success: boolean) => void,
  parameter?: number
) => void;
interface GppData {
  applicableSections?: number[];
  gppString?: string;
  signalStatus?: string;
}
interface PrivacyHost extends Window {
  __gpp?: (
    command: string,
    callback: (event: { pingData?: GppData }, success: boolean) => void
  ) => void;
  __tcfapi?: TcfApi;
  __uspapi?: (
    command: string,
    version: number,
    callback: (data: { uspString?: string } | null, success: boolean) => void
  ) => void;
  gtag_enable_tcf_support?: boolean;
}

// Google is vendor 755 of the IAB Europe list.
const vendor = "755";
const patience = 500;
const answered = new Set(["cmpuishown", "tcloaded", "useractioncomplete"]);

const permits = (data: TcfData, purpose: string, flexible = false) => {
  const restriction = data.publisher?.restrictions?.[purpose]?.[vendor];
  if (restriction === 0) {
    return false;
  }
  const legitimate = flexible && restriction !== 1;
  const basis = legitimate ? "legitimateInterests" : "consents";
  return (
    data.purpose?.[basis]?.[purpose] === true &&
    data.vendor?.[basis]?.[vendor] === true
  );
};

const value = (granted: boolean) => (granted ? "granted" : "denied");
export const tcfSettings = (data: TcfData) => {
  const storage = permits(data, "1");
  const settings: Parameters<ConsentMode["update"]>[0] = {
    ad_storage: value(storage),
  };
  if (data.gdprApplies === true) {
    settings.ad_personalization = value(
      permits(data, "3") && permits(data, "4")
    );
    if ((data.tcfPolicyVersion ?? 0) >= 4) {
      settings.ad_user_data = value(storage && permits(data, "7", true));
    }
  }
  return settings;
};

/** Follow the consent frameworks that a consent platform may expose on the page. */
export const privacySignals = (
  signal: AbortSignal,
  consent: ConsentMode,
  place: Place,
  host: PrivacyHost = window
) => {
  let gpp: GppData | undefined;
  let tcf: TcfData | undefined;
  let usp: string | undefined;
  const listenTcf = () => {
    host.__tcfapi?.("addEventListener", 2, (data, success) => {
      if (signal.aborted) {
        return;
      }
      if (
        success &&
        (data.gdprApplies === false || answered.has(data.eventStatus ?? ""))
      ) {
        tcf = data;
        if (data.gdprApplies !== false) {
          consent.update(tcfSettings(data));
        }
        const { listenerId } = data;
        if (listenerId !== undefined) {
          signal.addEventListener(
            "abort",
            () =>
              host.__tcfapi?.(
                "removeEventListener",
                2,
                () => {
                  // Nothing depends on the result.
                },
                listenerId
              ),
            { once: true }
          );
        }
      }
    });
  };
  const supported = host.gtag_enable_tcf_support === true;
  if (supported) {
    consent.hold(patience);
    listenTcf();
  }
  host.__gpp?.("addEventListener", ({ pingData }, success) => {
    if (success && pingData?.signalStatus === "ready") {
      gpp = pingData;
    }
  });
  const readUsp = () => {
    host.__uspapi?.("getUSPData", 1, (data, success) => {
      if (success && data?.uspString) {
        usp = data.uspString;
      }
    });
    return usp;
  };
  const applies = () => tcf?.gdprApplies === true;
  const describeFramework = () => {
    const {
      cmpId = 0,
      enableAdvertiserConsentMode,
      tcfPolicyVersion,
    } = tcf ?? {};
    const flags = [
      inEconomicArea(place.country),
      applies(),
      supported,
      enableAdvertiserConsentMode === true,
      consent.timedOut,
    ];
    return [
      "1",
      consentDigit(Math.floor(cmpId / 64)),
      consentDigit(cmpId % 64),
      consentDigit(tcfPolicyVersion ?? 0),
      consentDigit(
        flags.reduce((sum, flag, index) => sum + (flag ? 2 ** index : 0), 0)
      ),
    ].join("");
  };
  return {
    /** Whether the consent platform says that GDPR applies to this visitor. */
    get applies() {
      return applies();
    },
    /** The strings of all frameworks, for advertising hits and server containers. */
    fields(): Query {
      return {
        gdpr: tcf && (applies() ? "1" : "0"),
        gdpr_consent: tcf && (tcf.tcString || "tcempty"),
        gpp: gpp?.gppString,
        gpp_sid: gpp?.applicableSections?.join("_"),
        us_privacy: readUsp(),
      };
    },
    /** A summary of the consent platform. Undefined when the page has none. */
    get summary() {
      return host.__tcfapi && describeFramework();
    },
  };
};
export type PrivacySignals = ReturnType<typeof privacySignals>;
