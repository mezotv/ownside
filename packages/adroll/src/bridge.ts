import type { Fields } from "@ownside/core/values";

import { createHelpers } from "./helpers.js";
import type { Controller } from "./index.js";
import type {
  AdrollGlobals,
  ConsentDecision,
  ConsentRecord,
  DynamicCallback,
  EventAttributes,
  IdentifyCallback,
  IdentityAttributes,
  TrackCallback,
} from "./types.js";

/** The functions of `window.__adroll` that sites and AdRoll's integrations call. */
export const createBridge = (
  controller: Controller,
  globals: AdrollGlobals
) => ({
  ...createHelpers({ globals, run: () => controller.run }),
  add_pixel_load_callback: (task: () => void) => controller.afterLoad(task),
  consent_allowed: (partner: string) => {
    const { run } = controller;
    return run ? run.allows(partner) : false;
  },
  get_cookie: (callback: (id: string) => void, name?: string) =>
    controller.send("get_cookie", [callback, name]),
  get_first_party_cookie: () => controller.run?.visitor.read() ?? null,
  identify: (attributes: IdentityAttributes, source?: string) =>
    controller.send("identify", [attributes, source]),
  identify_email: (email: string) => controller.send("identify_email", [email]),
  ipgeo: () => globals.__adroll_consent_data?.ipgeo ?? {},
  record_adroll_email: (source?: string) => {
    if (globals._adroll_email) {
      controller.run?.tracker.sendEmail(globals._adroll_email, source, true);
    }
  },
  record_adroll_private_email: (source?: string) => {
    if (globals._adroll_email) {
      controller.run?.tracker.sendEmail(globals._adroll_email, source, false);
    }
  },
  record_user: (attributes?: EventAttributes) => {
    const { run } = controller;
    run?.track(run.tracker.recordUser(attributes));
  },
  registerDynoCallback: (callback: DynamicCallback, name?: string) =>
    controller.run?.tracker.dynamicCallbacks.register(callback, name),
  registerIdentifyCallback: (callback: IdentifyCallback, name?: string) =>
    controller.run?.tracker.identifyCallbacks.register(callback, name),
  registerTrackCallback: (callback: TrackCallback, name?: string) =>
    controller.run?.tracker.trackCallbacks.register(callback, name),
  setProperties: (attributes: Fields) =>
    controller.send("setProperties", [attributes]),
  /** Without arguments, apply the current decision again. */
  set_consent: (
    ...[allowed, shown, gdpr, visitorCountry, advertiserCountry, data]: [
      allowed?: ConsentDecision["allowed"],
      showBanner?: boolean,
      gdpr?: boolean,
      visitorCountry?: string,
      advertiserCountry?: string,
      data?: ConsentRecord,
    ]
  ) => {
    const { run } = controller;
    if (allowed !== undefined) {
      run?.applyConsent({
        allowed,
        ...(advertiserCountry && { advertiserCountry }),
        ...(data && { data }),
        gdpr: gdpr === true,
        ...(shown && { showBanner: true }),
        ...(visitorCountry && { visitorCountry }),
      });
    } else if (globals.__adroll_consent !== undefined) {
      run?.applyConsent({
        allowed: globals.__adroll_consent,
        ...(globals.__adroll_consent_data && {
          data: globals.__adroll_consent_data,
        }),
        gdpr: globals.__adroll_consent_is_gdpr === true,
      });
    }
  },
  set_tpc: (name: string, value: string) =>
    controller.run?.setPartnerId(name, value),
  track: (event: string, attributes?: EventAttributes) =>
    controller.send("track", [event, attributes]),
  version: "2.0",
});
export type AdrollBridge = ReturnType<typeof createBridge>;
