import { quietly } from "@ownside/core/async";
import { pendingWork } from "@ownside/core/client";
import { randomId } from "@ownside/core/crypto";
import { hiddenFrame } from "@ownside/core/frames";
import { fieldsOf, isFields, isText, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { checkAttributes } from "./attributes.js";
import type { AttributeWarnings } from "./attributes.js";
import { ConsentRecord } from "./consent-record.js";
import { cookieText, hasCookie } from "./cookies.js";
import { isEuropean } from "./countries.js";
import { endpointOf, eventAddress } from "./event-address.js";
import { isFilledText } from "./permission.js";
import { AdReferences, forgetReferences } from "./references.js";
import { followRules } from "./rules.js";
import { SessionConsent } from "./session-consent.js";
import { SessionCookie } from "./session-cookie.js";
import {
  deleteToken,
  identify,
  renewToken,
  tokenCookie,
  updateToken,
} from "./tokens.js";
import type {
  AmazonAttributes,
  AmazonQueueEntry,
  AmazonSettings,
  AmazonTcf,
  TokenRequest,
} from "./types.js";

// The response header of this file names the visitor's country. Its body is ignored.
const countryAddress = "https://c.amazon-adsystem.com/aat/amzn.js";
const extension = "lfljgabnenicfhcbbfflijkeoebncchk";
const tagFormat =
  /^(?:[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}|0{8}-(?:0{4}-){3}0{12}|f{8}-(?:f{4}-){3}f{12})$/iu;
const matchFormat = /^[A-Za-z0-9]{1,100}$/u;

interface ExtensionMessage {
  adTagEventWarnings: true;
  attributeWarnings: AttributeWarnings;
  eventUrl: string;
}
interface ExtensionHost extends Window {
  chrome?: {
    runtime?: { sendMessage: (id: string, message: ExtensionMessage) => void };
  };
}

const viewerCountry = async (signal: AbortSignal) => {
  const response = await fetch(countryAddress, {
    keepalive: true,
    mode: "cors",
    signal,
  });
  return response.headers.get("x-viewer-country") ?? undefined;
};
const attributesOf = (value: Value): AmazonAttributes =>
  Array.isArray(value) ? value.filter(isFields) : fieldsOf(value);

const pixelArguments = (text: string, separator: string) =>
  Object.fromEntries(
    decodeURIComponent(text)
      .replaceAll("?", "")
      .split(separator)
      .filter((pair) => pair.includes("="))
      .map((pair) => pair.split("=", 2))
  );
/** Read the `ex-fargs` or `ex-hargs` parameter of an older Amazon pixel address. */
const pixelAttributes = (address: string) => {
  const parts = address.split("?");
  const attributes: Fields = {};
  for (const pair of (parts[1] || (parts[0] ?? "")).split("&")) {
    const [name, text = ""] = pair.split("=");
    if (name === "ex-fargs") {
      const { id, type } = pixelArguments(text, "&");
      Object.assign(attributes, { fargs_id: id, fargs_type: type });
    } else if (name === "ex-hargs") {
      const { c: campaign, p: pixel } = pixelArguments(text, ";");
      Object.assign(attributes, { hargs_c: campaign, hargs_p: pixel });
    }
  }
  return Object.fromEntries(
    Object.entries(attributes).filter(([, value]) => value)
  );
};

/** Amazon's browser extension shows these problems to the advertiser. */
const warnExtension = (url: URL, attributeWarnings: AttributeWarnings) => {
  const { chrome }: ExtensionHost = window;
  if (Object.keys(attributeWarnings).length > 0) {
    try {
      chrome?.runtime?.sendMessage(extension, {
        adTagEventWarnings: true,
        attributeWarnings,
        eventUrl: url.href,
      });
    } catch {
      // The extension is not installed.
    }
  }
};

/** Delete the identifiers of this and earlier visits. */
export const forgetIdentifiers = () => {
  deleteToken();
  forgetReferences();
  new SessionCookie().remove();
};

/** One run of the Amazon Ads tag, from its start until its signal aborts. */
export class AmazonTag {
  private readonly consent: ConsentRecord;
  private country: string | undefined;
  /** Ends the requests for a match token when the visitor refuses. */
  private exchanges = new AbortController();
  private identifying = 0;
  private held: (() => Promise<void>)[] = [];
  private matchCookie: string | undefined;
  private matchId: string | undefined;
  private optedOut = false;
  private readonly references: AdReferences;
  private region = "NA";
  private readonly session = new SessionCookie();
  private readonly sessionConsent: SessionConsent;
  private readonly settings: AmazonSettings;
  private readonly signal: AbortSignal;
  private readonly tags = new Map<string, string>();
  private readonly tcf = new Map<string, AmazonTcf>();
  private readonly work = pendingWork();

  constructor(signal: AbortSignal, settings: AmazonSettings) {
    this.signal = signal;
    this.settings = settings;
    this.references = new AdReferences(signal);
    this.sessionConsent = new SessionConsent({
      changed: (allowed) => {
        if (allowed && !signal.aborted && !this.optedOut) {
          this.session.current();
        }
      },
      country: () => this.country,
      denied: () => this.session.remove(),
      refused: () => {
        if (!signal.aborted) {
          this.exchanges.abort();
          this.exchanges = new AbortController();
          forgetIdentifiers();
        }
      },
    });
    this.consent = new ConsentRecord(signal, (consent) =>
      this.sessionConsent.setAmazon(consent)
    );
  }

  /** Look up the visitor's country, then process the commands issued until then. */
  async start(readQueue: () => AmazonQueueEntry[]) {
    this.references.removeExpired();
    const country = await quietly(viewerCountry(this.signal));
    if (this.signal.aborted) {
      return;
    }
    this.country = country?.toUpperCase();
    if (isEuropean(country)) {
      this.region = "EU";
    }
    const queue = readQueue();
    this.startSession(queue.map(([command]) => [...command]));
    for (const [command, time] of queue) {
      this.run([...command], time);
    }
    const [tag] = this.tags.values();
    if (tag && this.settings.rules !== false) {
      this.track(this.followRules(tag));
    }
  }
  private startSession(commands: Value[][]) {
    for (const [name, first, second, third] of commands) {
      const command = textOf(name)?.toLowerCase();
      if (command === "disableaatsessioncookie" && first !== false) {
        this.optedOut = true;
      }
      if (command === "addtcfv2") {
        this.noteTcf(first);
      } else if (
        (command === "withtag" || command === "pixel") &&
        textOf(second)?.toLowerCase() === "addtcfv2"
      ) {
        this.noteTcf(third);
      }
    }
    if (this.optedOut) {
      this.session.remove();
    }
    this.sessionConsent.start();
  }
  private followRules(tag: string) {
    return followRules(this.signal, tag, {
      contact: (data) => this.setUserData(data),
      matchCookie: (name) => {
        this.matchCookie = name;
      },
      scope: this.settings.matchingScope,
      track: (event, attributes) => this.send(event, attributes),
    });
  }
  /** Follow work to its end. A failure is reported and never thrown at the page. */
  private async track(work: Promise<void>) {
    await quietly(this.work.track(work), (problem) => {
      if (!this.signal.aborted) {
        console.warn("Amazon Ads:", problem);
      }
    });
  }
  async flush() {
    await this.work.settled();
    if (this.held.length > 0) {
      await this.flush();
    }
  }

  /** Run a command of the vendor's `amzn` function and wait until it has finished. */
  async run(command: Value[], time = Date.now()) {
    if (this.signal.aborted) {
      return;
    }
    const [name, first, second] = command;
    switch (textOf(name)?.toLowerCase()) {
      case "trackevent": {
        await this.event(command, time);
        break;
      }
      case "trackpixel": {
        const attributes = pixelAttributes(textOf(first) ?? "");
        await this.send("__pixel__", attributes, { time });
        break;
      }
      case "pixel":
      case "withtag": {
        await this.runForTag(String(first), command.slice(2), time);
        break;
      }
      case "addpixel":
      case "addtag": {
        this.addTag(first, second);
        break;
      }
      case "addtcfv2": {
        this.setTcf(first, [...this.tags.keys()]);
        break;
      }
      case "setregion": {
        await this.track(this.setRegion((textOf(first) ?? "").toUpperCase()));
        break;
      }
      case "setmatchid": {
        this.setMatchId(first);
        break;
      }
      case "setuserdata": {
        await this.setUserData(fieldsOf(first));
        break;
      }
      case "disableaatsessioncookie": {
        if (first !== false) {
          this.optedOut = true;
          this.session.remove();
        }
        break;
      }
      case "setstage": {
        // The stage has no effect on requests.
        break;
      }
      default: {
        console.warn(`Unsupported tag command "${String(name)}"`);
      }
    }
  }
  private async runForTag(label: string, command: Value[], time: number) {
    switch (textOf(command[0])?.toLowerCase()) {
      case "trackevent": {
        await this.event(command, time, label);
        break;
      }
      case "addtcfv2": {
        this.setTcf(command[1], [label]);
        break;
      }
      default: {
        console.warn(`Unsupported command "${String(command[0])}" for a tag`);
      }
    }
  }
  private addTag(id: Value, label: Value) {
    if (isText(id) && tagFormat.test(id)) {
      this.tags.set(label ? String(label) : id, id);
    } else {
      console.warn("Invalid Amazon tag ID");
    }
  }
  private noteTcf(value: Value) {
    if (isFilledText(fieldsOf(value).gdpr_consent)) {
      this.sessionConsent.setCommandText();
    }
  }
  private setTcf(value: Value, labels: string[]) {
    const { gdpr, gdpr_consent: text, gdpr_pd: personal } = fieldsOf(value);
    const consent: AmazonTcf = {
      gdpr: gdpr ? String(gdpr) : undefined,
      gdpr_consent: textOf(text),
      gdpr_pd: personal ? String(personal) : undefined,
    };
    for (const label of labels) {
      this.tcf.set(this.tags.get(label) ?? label, consent);
    }
    this.noteTcf(value);
  }
  private setMatchId(value: Value) {
    if (value === null) {
      this.matchId = undefined;
    } else if (isText(value) && matchFormat.test(value)) {
      this.matchId = value;
    } else {
      console.warn("A match ID needs 1 to 100 letters or digits");
    }
  }
  private async setRegion(region: string) {
    if (region === "EU") {
      this.region = region;
      return;
    }
    let blocked = false;
    const country = await quietly(viewerCountry(this.signal), () => {
      blocked = true;
    });
    if (this.signal.aborted) {
      return;
    }
    // A visitor whose country cannot be determined is treated as European.
    const european =
      blocked || isEuropean(country) || isEuropean(this.consent.countryCode);
    this.region = european ? "EU" : region;
    const { isPending, isRefused } = this.sessionConsent;
    this.references.save(
      this.region,
      this.consent.known || isPending || isRefused
    );
  }
  private get exchangeSignal() {
    return AbortSignal.any([this.signal, this.exchanges.signal]);
  }
  private async setUserData(data: Fields) {
    if (this.sessionConsent.isRefused) {
      return;
    }
    const signal = this.exchangeSignal;
    this.identifying += 1;
    const exchange = async () => {
      try {
        await identify(signal, data, this.consent);
      } finally {
        this.identifying -= 1;
        if (this.identifying === 0) {
          for (const release of this.held.splice(0)) {
            release();
          }
        }
      }
    };
    await this.track(exchange());
  }
  private async event(command: Value[], time: number, label?: string) {
    const [, name, attributes] = command;
    const fire = async () => {
      this.references.removeExpired();
      await this.send(textOf(name) ?? "", attributesOf(attributes), {
        label,
        time,
      });
    };
    // An event after user data waits, so that it can carry the match token.
    if (this.identifying > 0) {
      this.held.push(fire);
    } else {
      await fire();
    }
  }

  private async send(
    name: string,
    attributes: AmazonAttributes,
    { label, time }: { label?: string | undefined; time?: number } = {}
  ) {
    const endpoint = endpointOf(this.region);
    if (this.signal.aborted || !name || !endpoint) {
      if (!this.signal.aborted) {
        console.warn("Amazon Ads: an event needs a name and a valid region");
      }
      return;
    }
    const timed =
      time && !Array.isArray(attributes)
        ? { ...attributes, ts: time }
        : attributes;
    const {
      attributes: checked,
      errors,
      warnings,
    } = checkAttributes(name, timed);
    if (errors.length > 0) {
      console.warn(`Event has ${errors.length} validation errors.`, errors);
      return;
    }
    const tags =
      label === undefined
        ? [...this.tags.values()]
        : [this.tags.get(label) ?? label];
    const deliveries: Promise<void>[] = [];
    for (const tag of tags) {
      if (!tagFormat.test(tag)) {
        console.warn("Invalid Amazon tag ID");
        continue;
      }
      const url = eventAddress({
        attributes: checked,
        consent: this.consent.format(),
        endpoint,
        id: randomId(),
        matchId: this.currentMatchId(),
        name,
        region: this.region,
        session: this.sessionFields(),
        tag,
        tcf: this.tcfOf(tag),
        token: hasCookie(tokenCookie) ? cookieText(tokenCookie) : undefined,
      });
      warnExtension(url, warnings);
      deliveries.push(this.track(this.deliver(url, tag, name)));
    }
    await Promise.all(deliveries);
  }
  private currentMatchId() {
    const value = this.matchCookie
      ? cookieText(this.matchCookie)
      : this.matchId;
    return value && matchFormat.test(value) ? value : undefined;
  }
  private tcfOf(tag: string): AmazonTcf {
    const own = this.tcf.get(tag);
    const { tcf } = this.consent;
    return tcf && !own?.gdpr_consent
      ? { gdpr: 1, gdpr_consent: tcf, gdpr_pd: 1 }
      : { ...own };
  }
  private sessionFields() {
    if (this.optedOut) {
      return { asioo: "1" };
    }
    const id = this.sessionConsent.evaluate()
      ? this.session.current()
      : undefined;
    return id ? { asi: id, asioo: "0" } : { asioo: "0" };
  }
  private async deliver(url: URL, tag: string, name: string) {
    try {
      await fetch(url, {
        credentials: "include",
        keepalive: true,
        mode: "no-cors",
      });
    } catch {
      await hiddenFrame(this.signal, {
        attributes: { id: `tag_fire_${tag}_${name}_${Date.now()}` },
        url,
      });
    }
  }
  async renewToken(request: TokenRequest) {
    return this.sessionConsent.isRefused
      ? "no-op"
      : await renewToken(this.exchangeSignal, request);
  }
  async updateToken(request: TokenRequest) {
    return this.sessionConsent.isRefused
      ? "no-op"
      : await updateToken(this.exchangeSignal, request);
  }
}
