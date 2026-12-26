import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";

import type { Settings } from "./settings.js";

const urlsOf = (rules: Value, isUsed: (rule: Fields) => boolean) =>
  listOf(rules)
    .map((item) => fieldsOf(item))
    .filter((rule) => isUsed(rule))
    .map(({ url }) => textOf(url) ?? "");

/** People type into these too. */
const editable = '[contenteditable]:not([contenteditable="false" i])';

const pageUrl = () => {
  const { hash, host, hostname, pathname, port, protocol, search } =
    window.location;
  const domain = hostname === "localhost" || port ? host : hostname;
  return `${protocol}//${domain}${pathname}${search}${hash}`;
};

/** The settings of the account that say who and which pages PX may record. */
export class RecordingRules {
  #allowed: string[] = [];
  #blocked: string[] = [];
  #starts: string[] = [];
  #startsAllowed: string[] = [];
  isEligible = false;
  privacyMode = "";
  selectors: string[] = [];
  readonly #settings: Settings;
  constructor(settings: Settings) {
    this.#settings = settings;
  }
  load(config: Fields) {
    const { cssSelectors, privacyMode, startUrls, urlRules } = config;
    this.isEligible = Boolean(config.sessionRecordingEligible);
    this.privacyMode = textOf(privacyMode) ?? "";
    this.selectors = listOf(cssSelectors).flatMap((item) => textOf(item) ?? []);
    this.#allowed = urlsOf(urlRules, ({ ruleType }) => ruleType === "RECORD");
    this.#blocked = urlsOf(urlRules, ({ ruleType }) => ruleType === "EXCLUDE");
    this.#starts = urlsOf(startUrls, () => true);
    this.#startsAllowed = urlsOf(startUrls, ({ whitelisted }) =>
      Boolean(whitelisted)
    );
  }
  readonly pageUrl = pageUrl;
  /** Some accounts only record from the moment a visitor opens a certain page. */
  get hasStart() {
    return this.#starts.length > 0;
  }
  isBlocked() {
    return (
      this.#blocked.length > 0 &&
      this.#settings.matches(this.#blocked, pageUrl())
    );
  }
  isStart() {
    return !this.hasStart || this.#settings.matches(this.#starts, pageUrl());
  }
  isAllowed() {
    const url = pageUrl();
    return (
      !this.isBlocked() &&
      (this.#allowed.length === 0 ||
        this.#settings.matches(this.#allowed, url) ||
        (this.#startsAllowed.length > 0 &&
          this.#settings.matches(this.#startsAllowed, url)))
    );
  }
  /** What the recorder has to hide. */
  privacy() {
    if (this.privacyMode === "OPEN") {
      return { maskAllInputs: false };
    }
    if (this.privacyMode !== "STRICT") {
      return { maskAllInputs: true, maskTextSelector: editable };
    }
    return {
      maskAllInputs: false,
      ...(this.selectors.length > 0 && {
        blockSelector: this.selectors.join(","),
      }),
    };
  }
}
