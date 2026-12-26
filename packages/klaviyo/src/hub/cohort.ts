import { readStorage, writeStorage } from "@ownside/core/storage";
import type { Fields } from "@ownside/core/values";
import {
  fieldsOf,
  listOf,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";

import type { Tracker } from "../tracker.js";
import type { HubClient } from "./client.js";
import type { HubReporter } from "./reporter.js";
import type { HubSession } from "./session.js";
import type { HubSettings } from "./settings.js";
import { shopCustomer, within } from "./shop.js";
import type { Shop } from "./shops/shop.js";
import { hubClient, isPreview } from "./visitor.js";

const keys = {
  arm: "customer_hub_experiment_arm",
  cache: "customer_hub_experience_assignment",
  id: "customer_hub_experiment_id",
  noted: "customer_hub_experiment_profile_cohort_",
  seen: "customer_hub_identified_on_site_last_activity_",
};
const patience = 3000;
const cacheTime = 300_000;
const hour = 3_600_000;
const area = "localStorage";

export interface Cohort {
  arm?: string | undefined;
  experiment?: string | undefined;
  isVisible: boolean;
}
const visible: Cohort = { isVisible: true };
const hiddenCohort: Cohort = { isVisible: false };

const isRunning = ({ endsAt, startsAt }: Fields) => {
  const now = Date.now();
  const start = Date.parse(textOf(startsAt) ?? "");
  const end = Date.parse(textOf(endsAt) ?? "");
  return (
    (Number.isNaN(start) || start <= now) && (Number.isNaN(end) || now < end)
  );
};

/** A number below the given one that is the same for a visitor every time. */
export const drawNumber = async (text: string, total: number) => {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text)
  );
  const hex = [...new Uint8Array(digest)]
    .map((part) => part.toString(16).padStart(2, "0"))
    .join("");
  return Number(BigInt(`0x${hex}`) % 100n) % total;
};

/** Decides whether this visitor sees the hub when the merchant tests it. */
export class Cohorts {
  private readonly client: HubClient;
  private readonly reporter: HubReporter;
  private readonly session: HubSession;
  private readonly settings: HubSettings;
  private readonly shop: Shop;
  private readonly signal: AbortSignal;
  private readonly tracker: Tracker;

  constructor(
    tracker: Tracker,
    parts: {
      client: HubClient;
      reporter: HubReporter;
      session: HubSession;
      settings: HubSettings;
      shop: Shop;
      signal: AbortSignal;
    }
  ) {
    this.client = parts.client;
    this.reporter = parts.reporter;
    this.session = parts.session;
    this.settings = parts.settings;
    this.shop = parts.shop;
    this.signal = parts.signal;
    this.tracker = tracker;
  }

  private get experiment() {
    const experiment = this.settings.section("experiment");
    return experiment.experimentId && isRunning(experiment)
      ? experiment
      : undefined;
  }

  private async decide(): Promise<Cohort> {
    const { experiment } = this;
    const isTargeted = this.settings.data.targetingEnabled === true;
    if (isPreview() || (!experiment && !isTargeted)) {
      return visible;
    }
    try {
      if (isTargeted) {
        await this.logIn();
      }
      if (this.session.standing !== "guest") {
        return await this.ask(experiment);
      }
      return experiment ? await this.drawArm(experiment) : hiddenCohort;
    } catch {
      return hiddenCohort;
    }
  }

  /** The store can name a customer whom the hub does not know yet. */
  private async logIn() {
    const { client, session, settings, shop } = this;
    if (session.token || settings.usesCodes || !shopCustomer()) {
      return;
    }
    try {
      const reply = await within(
        patience,
        shop.signIn({
          account: client.account,
          sendsCode: false,
          tag: "targeting_auto_login",
        })
      );
      const token = textOf(reply?.auth_token);
      if (token) {
        session.signIn(token);
      }
    } catch {
      // The visitor stays a guest.
    }
  }

  private async drawArm(experiment: Fields): Promise<Cohort> {
    const { clientId } = this.tracker.identity;
    const arms = listOf(experiment.arms)
      .map(fieldsOf)
      .map(({ key, weight }) => ({
        key: textOf(key) ?? "",
        weight: numberOf(weight) ?? 0,
      }))
      .toSorted((one, other) => (one.key < other.key ? -1 : 1));
    const total = arms.reduce((sum, { weight }) => sum + weight, 0);
    const id = textOf(experiment.experimentId) ?? "";
    const before = readStorage(area, keys.arm);
    if (
      readStorage(area, keys.id) === id &&
      arms.some(({ key }) => key === before)
    ) {
      return this.cohortOf(id, before ?? "");
    }
    if (!clientId) {
      return hiddenCohort;
    }
    let place = await drawNumber(
      `${textOf(experiment.salt) ?? ""}:${clientId}`,
      Math.max(total, 1)
    );
    this.signal.throwIfAborted();
    const arm = arms.find(({ weight }) => {
      place -= weight;
      return place < 0;
    });
    this.keep(id, arm?.key ?? "live");
    return this.cohortOf(id, arm?.key ?? "live");
  }

  // oxlint-disable-next-line class-methods-use-this -- Only cohorts are made here.
  private cohortOf(experiment: string, arm: string): Cohort {
    return { arm, experiment, isVisible: arm !== "_hidden" };
  }

  /** Remember the arm, and report it when it is new. */
  private keep(experiment: string, arm: string, isNew = true) {
    const { clientId } = this.tracker.identity;
    const wasKnown =
      readStorage(area, keys.id) === experiment &&
      readStorage(area, keys.arm) === arm;
    writeStorage(area, keys.id, experiment);
    writeStorage(area, keys.arm, arm);
    if (isNew && !wasKnown && clientId) {
      this.reporter.measure(
        "kservice-customer-hub",
        "customerHubExperimentCohortAssigned",
        { arm_key: arm, cid: clientId, experiment_id: experiment }
      );
    }
  }

  /** Klaviyo decides about the visitors whom it knows. */
  private async ask(experiment: Fields | undefined): Promise<Cohort> {
    const { session } = this;
    const person = session.token ?? session.fingerprint ?? "";
    const cached = parseFields(readStorage("sessionStorage", keys.cache));
    if (
      cached?.person === person &&
      (numberOf(cached.time) ?? 0) + cacheTime > Date.now()
    ) {
      return this.read(fieldsOf(cached.reply));
    }
    const id = readStorage(area, keys.id);
    const arm = readStorage(area, keys.arm);
    const isKnown = Boolean(arm) && id === experiment?.experimentId;
    if (experiment) {
      hubClient(this.signal);
    }
    const headers = {
      ...(isKnown && id && { "X-Klaviyo-Experiment-Id": id }),
      ...(isKnown && arm && { "X-Klaviyo-Experiment-Cohort": arm }),
    };
    const reply = fieldsOf(
      await this.client.mine("customer-hub/experience", {
        headers,
        signal: AbortSignal.timeout(patience),
      })
    );
    writeStorage(
      "sessionStorage",
      keys.cache,
      JSON.stringify({ person, reply, time: Date.now() })
    );
    return this.read(reply, reply.newlyAssigned === true);
  }

  private read(reply: Fields, isNew = false): Cohort {
    const experiment = textOf(reply.experimentId);
    const arm = textOf(reply.cohort);
    const isVisible = reply.show !== false;
    if (!experiment || !arm || !this.experiment) {
      return { isVisible };
    }
    this.keep(experiment, arm, isNew);
    this.note(experiment, arm);
    return { arm, experiment, isVisible };
  }

  /** Klaviyo's segments can use the cohort of a profile. */
  private note(experiment: string, arm: string) {
    const { tracker } = this;
    const { exchangeId } = tracker.identity;
    const fields = {
      "Customer Hub Experiment Cohort": arm,
      "Customer Hub Experiment ID": experiment,
    };
    if (!exchangeId) {
      if (this.session.token) {
        tracker.identify(fields);
      }
      return;
    }
    const key = keys.noted + experiment;
    const mark = `${arm}:${exchangeId}`;
    const place = `${keys.seen}${key}:${mark}`;
    if (readStorage(area, key) === mark) {
      this.noteVisit(place, fields);
      return;
    }
    tracker.identify(fields, {
      callback: () => {
        if (!this.signal.aborted) {
          writeStorage(area, key, mark);
          this.noteVisit(place, fields);
        }
      },
    });
  }

  private noteVisit(place: string, fields: Fields) {
    const last = Number(readStorage(area, place) ?? Number.NaN);
    const now = Date.now();
    writeStorage(area, place, String(now));
    if (!(now >= last && now - last < hour)) {
      this.tracker.track(
        "Customer Hub Identified On Site",
        { page: location.href, ...fields },
        { service: "klaviyo" }
      );
    }
  }

  /** Decide, and let the cart keep the cohort, so that orders count for it. */
  async assign() {
    const cohort = await this.decide();
    void this.markCart(cohort);
    return cohort;
  }

  private async markCart({ arm, experiment }: Cohort) {
    if (!experiment || !arm) {
      return;
    }
    try {
      await this.shop.noteInCart({
        _customer_hub_experiment_cohort: `${experiment}.${arm}`,
      });
    } catch {
      // The cart stays without the mark.
    }
  }
}
