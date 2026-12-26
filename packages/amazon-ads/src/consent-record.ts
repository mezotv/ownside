import { compact, fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { consentEvent, ordered, storedConsent } from "./consent-helper.js";
import type { ConsentHost } from "./platforms.js";

/** The latest Amazon, TCF or GPP consent, which events and user data pass on. */
export class ConsentRecord {
  private consent: Fields | undefined;
  /** Whether the consent came from an Amazon Consent Signal. */
  private signaled = false;

  constructor(signal: AbortSignal, changed: (consent: Fields) => void) {
    const stored = storedConsent();
    if (stored) {
      this.set(stored, true);
      changed(stored);
    }
    window.addEventListener(
      consentEvent,
      (event) => {
        const { detail } = event instanceof CustomEvent ? event : {};
        const consent = fieldsOf(fieldsOf(detail).consent);
        this.set(consent, true);
        changed(consent);
      },
      { signal }
    );
    this.listen(signal);
  }
  private listen(signal: AbortSignal) {
    const host: ConsentHost = window;
    host.__tcfapi?.("addEventListener", 2, (data, success) => {
      if (!signal.aborted && success && data.eventStatus === "tcloaded") {
        this.set({ tcf: data.tcString }, false);
      }
    });
    host.__gpp?.(
      "addEventListener",
      () => {
        const gpp = host.__gpp?.("getGPPString");
        if (!signal.aborted && gpp !== undefined) {
          this.set({ gpp }, false);
        }
      },
      "tcfeuv2"
    );
  }
  private set(consent: Fields, signaled: boolean) {
    this.consent = consent;
    this.signaled = signaled;
  }
  get known() {
    return this.consent !== undefined;
  }
  get countryCode() {
    return textOf(fieldsOf(this.consent?.geo).countryCode);
  }
  get tcf() {
    return textOf(this.consent?.tcf);
  }
  /** User data carries consent only when it came from an Amazon Consent Signal. */
  get forUserData() {
    return this.signaled ? this.format() : undefined;
  }
  /** The consent in Amazon's request format, without the TCF string. */
  format(): Fields | undefined {
    if (!this.consent) {
      return;
    }
    const { amazonConsentFormat: format, geo, gpp } = this.consent;
    const { amznAdStorage, amznUserData } = fieldsOf(format);
    const status = {
      amzn_ad_storage: amznAdStorage,
      amzn_user_data: amznUserData,
    };
    const consent = {
      amazonConsentFormat: format === undefined ? undefined : compact(status),
      gpp,
    };
    const place = compact(ordered(fieldsOf(geo), ["countryCode", "ipAddress"]));
    const members = {
      consent: compact(consent),
      geo: geo === undefined ? undefined : place,
    };
    // The order of these members follows the vendor's JSON text.
    return compact(ordered(members, ["geo", "consent"]));
  }
}
