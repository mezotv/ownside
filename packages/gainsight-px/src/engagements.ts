import { later } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf } from "@ownside/core/values";

import type { Checksums } from "./checksum.js";
import { checksumFault, checksumsOf } from "./checksum.js";
import { Dialog } from "./dialog.js";
import type { ValidateEngagementSecurity } from "./engagement-check.js";
import {
  assertCheckable,
  checkContent,
  checkEngagement,
} from "./engagement-check.js";
import { EngagementReporter } from "./engagement-reporter.js";
import { settingsOf } from "./engagement-tools.js";
import type { EngagementTools, Presenter } from "./engagement-tools.js";
import type { Engagement, EngagementHost } from "./engagement.js";
import { engagementOf, engagementTypes, publicFacts } from "./engagement.js";
import { GuideOverlay } from "./guide-overlay.js";
import type { DemandOrigin } from "./guide-resume.js";
import {
  readArrival,
  resumeGuide,
  showFromBadge,
  showOnDemand,
} from "./guide-resume.js";
import type { GuideStore } from "./guide-store.js";
import { Guide } from "./guide.js";
import { Modals } from "./modals.js";
import { matchesRules } from "./rules.js";
import type { Settings } from "./settings.js";
import { createSlider } from "./slider.js";
import { isSurvey } from "./survey-frame.js";
import type { SurveyMemory } from "./survey-run.js";
import { faceLoader } from "./survey-steps.js";
import { Survey } from "./survey.js";
import { isBlank } from "./text.js";

const refetchDelay = 200;
const orderOf = (value: Value) =>
  engagementTypes.get(String(fieldsOf(fieldsOf(value).content).contentType))
    ?.order ?? 0;
/** Of several engagements, only the most important one shows. */
const first = (value: Value) =>
  Array.isArray(value)
    ? listOf(value).toSorted((one, other) => orderOf(one) - orderOf(other))[0]
    : value;

const belongs = (rules: Value, settings: Settings) =>
  isBlank(rules) || matchesRules(rules, window.location.href, settings);

/** Decides which engagement shows, and keeps one of each type on the page. */
export class Engagements implements EngagementTools {
  readonly host: EngagementHost;
  readonly modals: Modals;
  readonly reporter: EngagementReporter;
  readonly store: GuideStore;
  #checksums: Checksums | undefined;
  /** The types on the page, each with what stops watching the address. */
  readonly #active = new Map<string, (() => void) | undefined>();
  readonly #dialog: Presenter;
  readonly #guide: Guide;
  readonly #slider: Presenter;
  /** Surveys of different types can show at once. */
  readonly #surveys = new Map<string, Survey>();
  readonly #surveyMemory: SurveyMemory;
  constructor(host: EngagementHost, store: GuideStore) {
    const { hub, settings, signal } = host;
    this.host = host;
    this.store = store;
    this.modals = new Modals(settings, signal);
    this.reporter = new EngagementReporter(host, store);
    this.#dialog = new Dialog(this);
    this.#guide = new Guide(this, new GuideOverlay(settings, signal));
    this.#slider = createSlider(this);
    this.#surveyMemory = { loadFace: faceLoader(host) };

    hub.on("configured", (_answer, isRefetch) => {
      if (!isRefetch) {
        this.#loadChecksums();
      }
    });
  }
  /** Note a guide that led to this page. The result goes on with it. */
  arrive() {
    const arrival = readArrival(this.host, this.store);
    return () => resumeGuide(arrival, this.host, this.store, this.#showKept);
  }
  readonly #showKept = (answer: Value, origin?: Fields) =>
    this.show(answer, origin, true);
  /** Show an engagement that a person asked for in place of any other. */
  open(id: string, origin: DemandOrigin) {
    this.clear();
    showOnDemand(id, origin, this.host, this.store, this.#showKept);
  }
  /** Show the engagement of a badge, unless another of its type shows. */
  readonly openBadge = (id: string, elementId: string) =>
    showFromBadge(id, elementId, this.host, (answer) => this.show(answer));
  /** The checksums of the account, once they have arrived. */
  get checksums() {
    return this.#checksums;
  }
  get isShowing() {
    return this.#active.size > 0;
  }
  #loadChecksums() {
    const { settings, transport } = this.host;
    const address = settings.text("engagementChecksumFileUrl");
    if (!address) {
      return;
    }
    const work = async () => {
      const answer = await transport.read(address);
      this.#checksums = answer ? checksumsOf(answer.value) : undefined;
    };
    void work();
  }
  #presenterOf(type: string): Presenter | undefined {
    switch (type) {
      case "IN_APP_DIALOG": {
        return this.#dialog;
      }
      case "IN_APP_GUIDE": {
        return this.#guide;
      }
      case "IN_APP_CAROUSEL": {
        return this.#slider;
      }
      default: {
        return isSurvey(type) ? this.#surveyOf(type) : undefined;
      }
    }
  }
  #surveyOf(type: string) {
    const survey =
      this.#surveys.get(type) ?? new Survey(type, this, this.#surveyMemory);
    this.#surveys.set(type, survey);
    return survey;
  }
  readonly finish = (type: string) => {
    const { hub, run } = this.host;
    this.#active.get(type)?.();
    this.#active.delete(type);
    later(run.signal, refetchDelay, () => hub.emit("engagementFinished"));
  };
  /** Show what an answer of PX contains. `isKept` skips the rules. */
  show(value: Value, origin?: Fields, isKept = false) {
    const engagement = engagementOf(first(value) ?? {}, origin);
    const { content, fields, id, type } = engagement;
    const { settings } = this.host;
    const presenter = this.#presenterOf(type);
    if (!presenter || !(isKept || belongs(fields.rules, settings))) {
      return;
    }
    const fault = settings.text("engagementChecksumFileUrl")
      ? checksumFault(id, content, this.#checksums)
      : undefined;
    if (fault && !settings.list("skipChecksumForEngagementIds").includes(id)) {
      this.reporter.failed(engagement, fault.type, fault.message);
      return;
    }
    if (this.#active.has(type)) {
      return;
    }
    this.#active.set(type, undefined);
    if (!this.#isClean(engagement)) {
      return;
    }
    if (type === "IN_APP_GUIDE" && this.host.cipher.isOn) {
      const { signal: run } = this.host.run;
      const work = async () => {
        const steps = await this.host.cipher.steps(content.steps);
        if (this.#active.has(type) && !run.aborted) {
          this.#present(
            presenter,
            { ...engagement, content: { ...content, steps } },
            isKept
          );
        }
      };
      void work();
      return;
    }
    this.#present(presenter, engagement, isKept);
  }
  #present(presenter: Presenter, engagement: Engagement, isKept: boolean) {
    const { hub } = this.host;
    const { type } = engagement;
    presenter.show(
      type === "IN_APP_DIALOG" ? this.#layered(engagement) : engagement
    );
    hub.emit("hideBot");
    hub.emit("engagementView", publicFacts(engagement, "Viewed"));
    if (!isKept && type !== "IN_APP_GUIDE") {
      this.#watchAddress(engagement);
    }
  }
  /** A dialog above a guide that covers the page needs no overlay of its own. */
  #layered(engagement: Engagement): Engagement {
    if (!this.#guide.isCovering) {
      return engagement;
    }
    const settings = {
      ...settingsOf(engagement),
      overlayFill: 0,
      zIndex: this.#guide.layer,
    };
    return { ...engagement, content: { ...engagement.content, settings } };
  }
  /** Take the engagement down once the page no longer fits its rules. */
  #watchAddress({ fields, type }: Engagement) {
    const { hub, settings } = this.host;
    if (
      !settings.is("evaluateEngRuleOnNavigation") ||
      isBlank(fields.rules) ||
      !this.#active.has(type)
    ) {
      return;
    }
    const stop = hub.on("pageview", () => {
      if (!belongs(fields.rules, settings)) {
        this.#presenterOf(type)?.close();
      }
    });
    this.#active.set(type, stop);
  }
  #isClean(engagement: Engagement) {
    if (!this.host.settings.is("htmlSanitization")) {
      return true;
    }
    const results = checkContent(engagement.content, this.host.settings);
    const start = results.findIndex(({ isValid }) => !isValid);
    // Except in surveys, PX also reports the steps after the first that fails.
    const failures = results.filter(({ isValid }, index) =>
      isSurvey(engagement.type) || start === -1 ? !isValid : index >= start
    );
    for (const { errors, stepId, types } of failures) {
      this.reporter.failed(
        engagement,
        "FAILED_HTML_SANITIZATION",
        errors.join(","),
        { stepId, subTypes: types }
      );
    }
    return failures.length === 0;
  }
  /** Check engagements against a file of checksums and the allowed domains. */
  readonly validate: ValidateEngagementSecurity = (
    checksumAddress,
    domains,
    engagements,
    onChecked
  ) => {
    assertCheckable(engagements, onChecked);
    const { settings, signal, transport } = this.host;
    const work = async () => {
      const answer = checksumAddress
        ? await transport.read(checksumAddress)
        : undefined;
      if (!signal.aborted) {
        onChecked(
          engagements.map((engagement) =>
            checkEngagement(
              engagement,
              settings,
              domains ?? undefined,
              answer && checksumsOf(answer.value),
              Boolean(checksumAddress)
            )
          )
        );
      }
    };
    void work();
  };
  /** Take everything away because the visitor refused. */
  refuse() {
    this.clear();
    this.modals.clear();
  }
  /** Close everything. Guides that go on in another product can stay. */
  clear(isEverything = true) {
    const keepsGuide =
      !isEverything && this.host.settings.is("crossProductEngagement");
    for (const type of this.#active.keys()) {
      if (type !== "IN_APP_GUIDE" || !keepsGuide) {
        this.#presenterOf(type)?.close();
      }
    }
  }
}
