import { serialize } from "./fields.js";
import type { UetConsentFields, UetSignals } from "./types.js";

const vendor = 1126;
type Purposes = Partial<Record<number, boolean>>;
interface Permissions {
  consents: Purposes;
  legitimateInterests: Purposes;
}
export interface TcfData {
  listenerId?: number;
  gdprApplies?: boolean;
  purpose?: Permissions;
  vendor?: Permissions;
}
type TcfApi = (
  command: string,
  version: number,
  callback: (data: TcfData, success: boolean) => void,
  parameter?: number
) => void;
interface GoogleState {
  active?: boolean;
  usedDefault?: boolean;
  usedUpdate?: boolean;
  entries?: { ad_storage?: { default?: boolean; update?: boolean } };
}
interface Host extends Window {
  __tcfapi?: TcfApi;
  google_tag_data?: { ics?: GoogleState };
}

// The position in this list tells Microsoft which consent banner is present.
const banners =
  "Optanon CookieConsent Usercentrics osano ketch didomi cookieyes TrustArc CookieScript __cmp iubenda utag CookieInformation mineos termly privacytools SeersConsentManagementPlatform ethyca PiwikPro SecurePrivacy borlabsCookie SalesforceConsent IBMVerify adopt illow analytics CommandersAct Complianz consentmanager Sirdata".split(
    " "
  );
const enforcedZones = new Set(["Europe/Amsterdam"]);

const googleConsent = () => {
  const host: Host = window;
  const state = host.google_tag_data?.ics;
  const entry = state?.entries?.ad_storage;
  if (state?.active !== true || !entry) {
    return {};
  }
  return {
    initial: state.usedDefault ? entry.default === true : undefined,
    update: state.usedUpdate ? entry.update === true : undefined,
  };
};

const permits = ({ consents, legitimateInterests }: Permissions, id: number) =>
  consents[id] === true || legitimateInterests[id] === true;

interface TcfGrant {
  storage: boolean;
  measurement: boolean;
  personalization: boolean;
}
interface Tcf {
  enabled: boolean;
  /** Found by detection. A detected CMP counts only if it lists Microsoft. */
  detected: boolean;
  loaded: boolean;
  listener: number | undefined;
  gdpr: boolean;
  /** Unset while the CMP does not list Microsoft. */
  grant: TcfGrant | undefined;
}

/** Microsoft's consent mode, IAB TCF and region rules for ad storage. */
export class Consent {
  enabled = false;
  granted = true;
  updated = false;
  enforced = false;
  wait = 0;
  /** Whether identifiers may be stored and sent. */
  storage = true;
  signals: UetSignals | undefined;
  readonly tcf: Tcf = {
    detected: false,
    enabled: false,
    gdpr: false,
    grant: undefined,
    listener: undefined,
    loaded: false,
  };

  constructor(signals: UetSignals | undefined) {
    this.signals = signals;
  }

  /** The account denies storage no matter what the page signals. */
  get locked() {
    return this.signals?.sb === true && this.signals.ec === true;
  }

  /** A consent signal is needed here and the page has given none. */
  get unanswered() {
    if (this.locked) {
      return true;
    }
    if (this.enabled && !this.enforced) {
      return false;
    }
    const { detected, enabled, gdpr, grant, loaded } = this.tcf;
    if (enabled && loaded && (!detected || (gdpr && grant))) {
      return false;
    }
    const { signals } = this;
    if (!signals) {
      return enforcedZones.has(
        Intl.DateTimeFormat().resolvedOptions().timeZone
      );
    }
    return Boolean(
      signals.bi ||
      (signals.dt && signals.ea) ||
      (signals.ec && !signals.at && (signals.ah || !signals.pt))
    );
  }

  /** The account collects Google consent updates instead of applying them. */
  get observesGoogle() {
    return !this.signals?.ec && !this.signals?.ea;
  }

  /** Apply a decision made by the page. */
  decide({ ad_storage: storage }: UetConsentFields) {
    this.granted = storage !== "denied";
    this.enforced = false;
    if (this.tcf.detected) {
      this.tcf.enabled = false;
      this.tcf.detected = false;
    }
  }

  /** Deny storage while a required signal is missing. Returns the change to report. */
  enforce() {
    const before = this.enforced;
    if (this.unanswered) {
      this.enabled = true;
      this.granted = false;
      this.enforced = true;
      return before ? undefined : "enforced";
    }
    if (before) {
      this.enabled = false;
      this.granted = true;
      this.enforced = false;
      return "unenforced";
    }
  }

  /** Recompute storage access. Returns true when it changed. */
  refresh() {
    const { detected, enabled, gdpr, grant, loaded } = this.tcf;
    const refused =
      enabled && loaded && gdpr && !grant?.storage && (!detected || grant);
    const storage = !(this.enabled && !this.granted) && !refused;
    const changed = storage !== this.storage;
    this.storage = storage;
    return changed;
  }

  receive(data: TcfData) {
    const { tcf } = this;
    tcf.loaded = true;
    tcf.listener = data.listenerId || tcf.listener;
    tcf.gdpr = data.gdprApplies === true;
    // A platform that listed Microsoft before and no longer does has a refusal.
    const isWithdrawn = tcf.gdpr && tcf.detected && tcf.grant !== undefined;
    tcf.grant = isWithdrawn
      ? { measurement: false, personalization: false, storage: false }
      : undefined;
    const { purpose, vendor: vendors } = data;
    if (tcf.gdpr && purpose && vendors && permits(vendors, vendor)) {
      const all = (...ids: number[]) => ids.every((id) => permits(purpose, id));
      tcf.grant = {
        measurement: all(7, 9, 10),
        personalization: all(3, 4),
        storage: all(1),
      };
    }
  }

  subscribe(detected: boolean, listener: (data: TcfData) => void) {
    const host: Host = window;
    if (this.tcf.listener !== undefined || !host.__tcfapi) {
      return;
    }
    this.tcf.enabled = true;
    this.tcf.detected = detected;
    host.__tcfapi("addEventListener", 2, (data, success) => {
      if (success) {
        listener(data);
      }
    });
  }

  unsubscribe() {
    const host: Host = window;
    const { listener } = this.tcf;
    if (listener !== undefined) {
      host.__tcfapi?.(
        "removeEventListener",
        2,
        () => {
          this.tcf.listener = undefined;
        },
        listener
      );
    }
  }

  /** What Google consent mode already knows, as a UET consent command. */
  static fromGoogle(): ["default" | "update", UetConsentFields] | undefined {
    const { initial, update } = googleConsent();
    const source = "gtm_auto";
    if (update !== undefined) {
      const status = update ? "granted" : "denied";
      return ["update", { ad_storage: status, source }];
    }
    if (initial !== undefined) {
      const status = initial ? "granted" : "denied";
      return ["default", { ad_storage: status, source, wait_for_update: 500 }];
    }
  }

  /** Consent fields that accompany every request. */
  fields() {
    const wire = new Map<string, string>();
    if (this.enabled) {
      wire.set("asc", this.granted ? "G" : "D");
    }
    const { detected, enabled, gdpr, grant, loaded } = this.tcf;
    if (enabled && (!detected || grant)) {
      const state = new Map([["st", loaded ? "L" : "E"]]);
      if (detected) {
        state.set("al", "1");
      }
      if (gdpr) {
        state.set("gdpr", "Y");
      }
      const grants = [
        ["as", grant?.storage],
        ["ms", grant?.measurement],
        ["pz", grant?.personalization],
      ] as const;
      for (const [name, allowed] of grants) {
        if (allowed) {
          state.set(name, "G");
        }
      }
      wire.set("tcf", encodeURIComponent(serialize(state)));
    }
    return wire;
  }

  /** Three bytes: format version, consent banner and flags. */
  summary() {
    const banner = banners.findIndex((name) => Object.hasOwn(window, name)) + 1;
    const { initial, update } = googleConsent();
    const privacy: Navigator & { globalPrivacyControl?: boolean } = navigator;
    const flags = [
      banner > 0,
      update ?? initial,
      privacy.globalPrivacyControl === true,
      this.enforced,
      this.signals !== undefined,
    ];
    let bits = 0;
    for (const [index, active] of flags.entries()) {
      bits += active ? 2 ** index : 0;
    }
    return btoa(String.fromCodePoint(1, banner, bits))
      .replace("+", "-")
      .replace("/", "_");
  }
}
