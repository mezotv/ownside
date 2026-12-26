import { readStorage, writeStorage } from "@ownside/core/storage";
import { fieldsOf, parseFields, textOf } from "@ownside/core/values";

import type { HubSettings } from "./settings.js";
import type { HubStore } from "./store.js";

const area = "localStorage";
const day = 86_400_000;
const patience = 30;

export type ConsentStatus =
  | "COMPLETED"
  | "EXPIRED"
  | "LOADING"
  | "NO_PROFILE"
  | "NOT_STARTED"
  | "SKIPPED"
  | "SMS_NOT_ENABLED_FOR_STORE"
  | "STARTED";

/** How far the customer came with the consent to text messages. */
export class SmsConsent {
  private readonly key: string;
  private readonly settings: HubSettings;
  private readonly store: HubStore;

  constructor(account: string, settings: HubSettings, store: HubStore) {
    this.key = `__kl_sms_req_${account}`;
    this.settings = settings;
    this.store = store;
  }

  /** The data that the status depends on. */
  get queries() {
    return [this.store.get("profile"), this.store.get("smsEnabled")];
  }

  /** Read what the status depends on. */
  load() {
    for (const query of this.queries) {
      void query.load();
    }
  }

  get isWanted() {
    return this.settings.section("general").shouldPromptSmsMarketing === true;
  }

  get status(): ConsentStatus {
    const [profile, enabled] = this.queries;
    if (profile?.status === "loading" || enabled?.status === "loading") {
      return "LOADING";
    }
    if (!profile?.data) {
      return "NO_PROFILE";
    }
    const { phoneNumber, smsConsent } = this.store.profile;
    if (!fieldsOf(enabled?.data).isSmsEnabled && this.isWanted) {
      return "SMS_NOT_ENABLED_FOR_STORE";
    }
    if (smsConsent && phoneNumber) {
      return "COMPLETED";
    }
    const kept = parseFields(readStorage(area, this.key));
    if (kept?.skipped) {
      return "SKIPPED";
    }
    if (!phoneNumber) {
      return "NOT_STARTED";
    }
    const time = Date.parse(textOf(kept?.updated) ?? "");
    return Math.ceil((Date.now() - time) / day) > patience
      ? "EXPIRED"
      : "STARTED";
  }

  get isDue() {
    return this.isWanted && ["EXPIRED", "NOT_STARTED"].includes(this.status);
  }

  /** Remember that the customer answered, or did not want to. */
  keep(isSkipped: boolean) {
    writeStorage(
      area,
      this.key,
      JSON.stringify({
        skipped: isSkipped,
        ...(!isSkipped && { updated: new Date().toISOString() }),
      })
    );
  }
}
