import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import {
  allowsStorage,
  amazonDecisions,
  gppDecisions,
  isFilledText,
  tcfDecision,
} from "./permission.js";
import type { AmazonDecisions, Decision, GppDecisions } from "./permission.js";
import type { ConsentHost } from "./platforms.js";

const answered = new Set<Value>(["tcloaded", "useractioncomplete"]);
type State = "allowed" | "denied" | "waiting";

export interface SessionConsentOptions {
  changed: (allowed: boolean) => void;
  country: () => string | undefined;
  denied: () => void;
  /** The visitor said no. Unlike `denied`, never for a visitor who has not answered. */
  refused: () => void;
}

/** Follow every consent source on the page to decide about the session cookie. */
export class SessionConsent {
  private amazon: AmazonDecisions | undefined;
  private amazonCountry: string | undefined;
  private amazonRefused = false;
  private commandText = false;
  private gpp: GppDecisions | undefined;
  private gppAsked = false;
  private gppText = false;
  private readonly options: SessionConsentOptions;
  private started = false;
  private state: State | undefined;
  private tcf: Decision;
  private tcfAnswered = false;
  private tcfAsked = false;
  private tcfText = false;

  constructor(options: SessionConsentOptions) {
    this.options = options;
  }
  setAmazon(consent: Value) {
    const { geo, gpp, tcf, timestamp } = fieldsOf(consent);
    const { storage, userData } = amazonDecisions(consent);
    this.amazon = { storage, userData };
    // The denial that `amznConsent` stores before any signal has an empty time.
    this.amazonRefused =
      timestamp !== "" && (storage === "DENIED" || userData === "DENIED");
    this.amazonCountry = textOf(fieldsOf(geo).countryCode);
    this.gppText = isFilledText(gpp);
    this.tcfText = isFilledText(tcf);
    this.reportRefusal();
    this.evaluate();
  }
  /** Whether the latest answer of any consent source is no. */
  get isRefused() {
    return (
      this.amazonRefused ||
      this.tcf === "DENIED" ||
      this.gpp?.european === "DENIED" ||
      this.gpp?.unitedStates === "DENIED"
    );
  }
  /** Whether a consent platform on the page still has to tell its answer. */
  get isPending() {
    const host: ConsentHost = window;
    return (
      (host.__tcfapi !== undefined && !this.tcfAnswered) ||
      (host.__gpp !== undefined && !this.gppAnswered)
    );
  }
  private reportRefusal() {
    if (this.isRefused) {
      this.options.refused();
    }
  }
  /** Record that the page passed a TCF string itself. */
  setCommandText() {
    this.commandText = true;
    this.evaluate();
  }
  start() {
    this.started = true;
    this.evaluate();
  }
  evaluate() {
    if (!this.started) {
      return false;
    }
    const host: ConsentHost = window;
    this.askTcf(host);
    this.askGpp(host);
    const state = this.read(host);
    const allowed = state === "allowed";
    const previous = this.state;
    if (state !== previous) {
      this.state = state;
      if (state === "denied") {
        this.options.denied();
      }
      if (previous === undefined || allowed !== (previous === "allowed")) {
        this.options.changed(allowed);
      }
    }
    return allowed;
  }
  private askTcf(host: ConsentHost) {
    if (this.tcfAsked || !host.__tcfapi) {
      return;
    }
    this.tcfAsked = true;
    host.__tcfapi("addEventListener", 2, (data, success) => {
      if (success && answered.has(data?.eventStatus)) {
        this.tcf = tcfDecision(fieldsOf(data));
        this.tcfAnswered = true;
        this.reportRefusal();
        this.evaluate();
      }
    });
  }
  private askGpp(host: ConsentHost) {
    if (this.gppAsked || !host.__gpp) {
      return;
    }
    this.gppAsked = true;
    host.__gpp("addEventListener", (event: Fields, success) => {
      const ping = fieldsOf(event?.pingData);
      if (success !== false && ping.signalStatus === "ready") {
        this.gpp = gppDecisions(ping, Boolean(host.__tcfapi));
        this.gppAnswered = true;
        this.reportRefusal();
        this.evaluate();
      }
    });
  }
  private gppAnswered = false;
  private read(host: ConsentHost): State {
    // Text that nothing has decoded yet may still turn out to be a denial.
    const tcfOpen = host.__tcfapi
      ? !this.tcfAnswered
      : this.tcfText || this.commandText;
    const gppOpen = host.__gpp ? !this.gppAnswered : this.gppText;
    const allowed = allowsStorage({
      amazon: this.amazon,
      countries: [this.options.country(), this.amazonCountry],
      gpp: gppOpen
        ? { european: "GRANTED", unitedStates: "GRANTED" }
        : this.gpp,
      tcf: tcfOpen ? "GRANTED" : this.tcf,
    });
    if (!allowed) {
      return "denied";
    }
    return tcfOpen || gppOpen ? "waiting" : "allowed";
  }
}
