import { every, later, pendingWork } from "@ownside/core/client";
import { randomId } from "@ownside/core/crypto";
import { whenParsed } from "@ownside/core/page";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { compact, fieldsOf, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { connectApp } from "./bridge.js";
import { classOf, labelOf } from "./controls.js";
import {
  Delivery,
  build,
  shadowKey,
  trackingHost,
  version,
} from "./delivery.js";
import type { Milestones } from "./delivery.js";
import { diagnostics, observeLimits } from "./diagnostics.js";
import type { Report } from "./diagnostics.js";
import { DirectGateways, forgetDirect } from "./direct.js";
import { environment } from "./environment.js";
import { analyticsClient, forgetIdentifiers, Identity } from "./identity.js";
import { observeMatching } from "./matching.js";
import { pageMetadata } from "./metadata.js";
import { queryText } from "./payload.js";
import { eventName, isMalformed, simplify, translate } from "./properties.js";
import type { FoundClick } from "./properties.js";
import { observeRules } from "./rules.js";
import { Registry } from "./settings.js";
import { latch } from "./signals.js";
import { cookieSync } from "./sync.js";
import type { CookieSync } from "./sync.js";
import { observeTags } from "./tags.js";
import { clearTestMode, observeTestMode } from "./testing.js";
import { isUuid, kinds, sources } from "./tokens.js";

const tellerKey = "_sc_teller_id";
const metadataDelay = 50;
const pingInterval = 180_000;
const automaticDelay = 4000;
const settingsAddress = (id: string) =>
  `${trackingHost()}/config/${location.hostname.split(".").at(-1) || "-"}/${id}.json?v=${version}`;

export interface SessionOptions {
  /** Pixel settings that replace the request to Snap. */
  settings?: Record<string, Fields>;
  /** Allow Snap's advanced matching to read contact fields inside this element. */
  matchingScope?: (ParentNode & Node) | undefined;
  /** Open Snap's hidden cookie matching page once a week. It is on by default. */
  cookieSync?: boolean | undefined;
  /** Pixels that Snap's event test tool can use besides the ones on the page. */
  testPixels?: readonly string[] | undefined;
  /** Give events to a tag manager, which requests the address, instead of sending them. */
  sendPixel?: (() => ((url: string) => void) | undefined) | undefined;
}
interface AnalyticsPage extends Window {
  dataLayer?: Iterable<Value | IArguments>;
}

const googleTags = (page: Document) => {
  const ids = [...page.querySelectorAll("script")].flatMap(({ src }) =>
    /\/gt(?:ag\/js|m\.js)/u.test(src)
      ? [new URLSearchParams(src.split("?")[1]).get("id")]
      : []
  );
  return ids.filter((id) => id !== null && id !== "");
};
/** Whether the page gave Google a user ID. The ID itself is not read. */
const hasGoogleUser = (host: AnalyticsPage) =>
  [...(host.dataLayer ?? [])].some((entry) => {
    // SAFETY: gtag queues its arguments. Entries of another kind have no such positions.
    const { 0: command, 2: fields } = (entry ?? {}) as Record<number, Value>;
    return command === "config" && Boolean(fieldsOf(fields).user_id);
  });

/** All work of one consent grant. Everything stops when the signal aborts. */
export class Session {
  readonly identity: Identity;
  readonly registry: Registry;
  readonly delivery: Delivery;
  readonly report: Report;
  private readonly direct: DirectGateways;
  private readonly sync: CookieSync | undefined;
  private readonly milestones: Milestones = {};
  private readonly page: ReturnType<typeof environment>;
  private readonly work = pendingWork();
  private readonly firstTrack = latch();
  private readonly firstView = latch();
  private readonly matched = new Set<string>();
  private readonly options: SessionOptions;
  private readonly signal: AbortSignal;
  private readonly checkTestMode: () => void;
  /** The ID of an automatic page view, which the next manual one repeats. */
  private automaticView: string | undefined;

  constructor(signal: AbortSignal, options: SessionOptions) {
    this.signal = signal;
    this.options = options;
    this.page = environment(signal);
    const { page, milestones } = this;
    this.identity = new Identity(
      page.started,
      page.location.href,
      document.referrer
    );
    this.registry = new Registry(signal, settingsAddress, (...problem) =>
      this.report(...problem)
    );
    this.report = diagnostics({
      add: (fields) => this.delivery.add(fields),
      audience: (feature) => this.audience(feature),
      registry: this.registry,
    });
    const { identity, registry } = this;
    this.delivery = new Delivery({
      identity,
      milestones,
      page,
      registry,
      report: this.report,
      signal,
    });
    this.direct = new DirectGateways({
      registry,
      scope: options.matchingScope,
      signal,
    });
    this.sync =
      options.cookieSync === false
        ? undefined
        : cookieSync(signal, identity, build);
    this.tellerId(readStorage("sessionStorage", tellerKey) ?? undefined);
    const testPixels = new Set(
      options.testPixels?.map((id) => id.trim().toLowerCase())
    );
    this.checkTestMode = observeTestMode({
      isKnown: (pixel) => registry.pixels.has(pixel) || testPixels.has(pixel),
      signal,
      use: (pixel) => {
        this.delivery.testPixel = pixel;
      },
    });
    page.changes.subscribe(() => {
      milestones.navigated = page.elapsed();
    });
    connectApp(signal, page, identity, () => this.matchClick(), this.report);
    whenParsed(signal, () => this.observe());
    observeLimits(signal, identity, registry, this.report);
    milestones.loaded = page.elapsed();
    this.work.track(this.start());
  }

  private async start() {
    await this.delivery.prepare();
    every(this.signal, 200, () => this.delivery.tick());
  }

  /** The pixels of an automatic event. Test mode replaces all of them. */
  private audience(feature: string) {
    const { testPixel } = this.delivery;
    return testPixel ? [testPixel] : this.registry.using(feature);
  }

  private observe() {
    const { delivery, page, registry, signal } = this;
    const view = page.document;
    const visibility = (visible: boolean) => {
      if (delivery.visible === visible) {
        return;
      }
      delivery.visible = visible;
      if (this.firstTrack.isOpen && registry.using("DT").length > 0) {
        const pids = this.audience("DT");
        delivery.add({ md: { ms: 3, pids, psc: visible ? 1 : 2 } });
      }
      if (!visible) {
        delivery.flush();
      }
    };
    window.addEventListener("pagehide", () => visibility(false), { signal });
    window.addEventListener("pageshow", () => visibility(true), { signal });
    document.addEventListener(
      "visibilitychange",
      () => visibility(document.visibilityState === "visible"),
      { signal }
    );

    registry.whenUsed("BTC", () =>
      this.firstTrack.wait(() =>
        view.addEventListener("click", ({ target }) => this.click(target), {
          capture: true,
          signal,
        })
      )
    );
    registry.whenUsed("IP6", () => this.firstView.wait(() => this.ping()));
    registry.whenUsed("MD", () =>
      this.firstTrack.wait(() => {
        let cancel: (() => void) | undefined;
        page.changes.subscribe(() => {
          cancel?.();
          cancel = later(signal, metadataDelay, () => this.describe());
        });
      })
    );
    registry.whenUsed("APV", () => {
      if (registry.using("MD").length > 0) {
        later(signal, automaticDelay, () => this.viewAutomatically());
      }
    });
    registry.whenUsed("TP", () => {
      const sample = this.identity.id(kinds.cookie)?.slice(0, 3) ?? "fff";
      if (Number.parseInt(sample, 16) < 41) {
        observeTags(signal, registry, (timing) =>
          delivery.tagTimings.push(timing)
        );
      }
    });
    const { matchingScope } = this.options;
    if (matchingScope) {
      observeMatching({
        page: view,
        record: (fields, feature) => {
          const { testPixel } = delivery;
          const pids =
            feature === "all" && !testPixel
              ? [...registry.pixels.keys()]
              : this.audience(feature);
          delivery.add({ pc: { ...fields, pids } });
        },
        registry,
        scope: matchingScope,
        signal,
      });
    }
    observeRules({
      matchingScope,
      page,
      registry,
      signal,
      track: (pixel, event, properties) =>
        this.trackRule(pixel, event, properties),
    });
  }

  private click(target: EventTarget | null) {
    const label = labelOf(target);
    if (!label) {
      return;
    }
    const inputs = [...this.page.document.querySelectorAll("input")];
    const emails = inputs
      .filter(({ id, name, type }) => [id, name, type].includes("email"))
      .map(({ id, name, placeholder, type, value }) => ({
        id,
        name,
        placeholder,
        type,
        value: value !== "",
      }));
    this.delivery.add({
      md: compact({
        btc: classOf(target),
        btff: emails.length > 0 ? emails : undefined,
        btx: label,
        ms: 1,
        pids: this.audience("BTC"),
      }),
    });
  }

  private describe() {
    const md = pageMetadata(this.page.document);
    if (md.length > 0) {
      const pids = this.audience("MD");
      this.delivery.add({ md: { md, ms: 2, pids, ...this.analytics(pids) } });
    }
  }

  /** Reach Snap's IPv6 server, so that it can relate both addresses of a visitor. */
  private ping() {
    const { connection }: { connection?: EventTarget } =
      // SAFETY: Only some browsers have this member.
      navigator as Navigator & { connection?: EventTarget };
    const send = () =>
      this.delivery.add({ i: { pids: this.audience("IP6") } }, 6);
    send();
    let stop = every(this.signal, pingInterval, send);
    connection?.addEventListener(
      "change",
      () => {
        stop();
        send();
        stop = every(this.signal, pingInterval, send);
      },
      { signal: this.signal }
    );
  }

  private viewAutomatically() {
    if (this.firstView.isOpen) {
      return;
    }
    this.automaticView = `@-${randomId()}`;
    const cdid = this.automaticView;
    for (const pixel of this.registry.pixels.keys()) {
      this.send(pixel, "PAGE_VIEW", { ae: true, cdid, rt: 8 });
    }
  }

  /** Relate the page to its Google tags, for pixels whose settings allow it. */
  private analytics(pixels: readonly string[]): Fields {
    const using = this.registry.using("GA");
    if (pixels.length === 0 || !pixels.every((id) => using.includes(id))) {
      return {};
    }
    const tags = googleTags(this.page.document);
    return compact({
      gac: analyticsClient(),
      gat: tags.length > 0 ? tags : undefined,
      gau: hasGoogleUser(window) || undefined,
    });
  }

  private readonly foundClick = ({
    encoded,
    id,
    item,
  }: FoundClick & {
    item?: { source: number; time: number; uses: number };
  }) =>
    this.identity.remember({
      id,
      kind: kinds.click,
      ...(encoded ? item : { source: sources.property }),
    });

  init(id: string, properties: Fields = {}) {
    this.milestones.initialized ??= this.page.elapsed();
    if (
      this.registry.add(id, translate(properties, this.foundClick, this.report))
    ) {
      const settings = this.options.settings?.[id];
      if (settings) {
        this.registry.configure(id, settings);
      } else {
        this.work.track(this.registry.request(id));
      }
      this.sync?.begin(id, properties);
      this.checkTestMode();
    }
    if (this.page.app) {
      this.matchClick();
    }
  }

  track(event: string, properties: Fields = {}, pixel?: string) {
    this.milestones.tracked ??= this.page.elapsed();
    const name = eventName(event);
    let shared: string | undefined;
    for (const id of pixel ? [pixel] : [...this.registry.pixels.keys()]) {
      const settings = this.registry.settings.get(id);
      const fields = translate(properties, this.foundClick, this.report);
      const initial = this.registry.pixels.get(id);
      const given = fields.cdid ?? initial?.cdid ?? shared;
      if (!given && (!settings || settings.gateway?.mode)) {
        shared = `@-${randomId()}`;
      }
      if (simplify(name) === "pageview") {
        if (!given && this.automaticView) {
          shared = this.automaticView;
          this.automaticView = undefined;
        }
        this.milestones.viewed = this.page.elapsed();
        this.firstView.open();
      }
      this.send(id, name, shared ? { ...fields, cdid: shared } : fields);
      this.firstTrack.open();
      this.direct.track(
        id,
        name,
        shared ? { ...properties, cdid: shared } : properties
      );
    }
  }

  private async handOver(
    entry: Fields,
    sendPixel: (url: string) => void,
    url: string
  ) {
    const { delivery, signal } = this;
    await delivery.prepare();
    if (!signal.aborted) {
      sendPixel(delivery.tagManagerUrl(entry, url));
      delivery.copy([{ del: 0, t: entry }], url);
    }
  }

  private trackRule(pixel: string, event: string, properties: Fields) {
    const fields = translate(properties, this.foundClick, this.report);
    const initial = this.registry.pixels.get(pixel)?.u_hem;
    this.send(
      pixel,
      event,
      fields.u_hem || !isMalformed(initial)
        ? fields
        : { ...fields, u_hem: undefined }
    );
  }

  private send(id: string, event: string, fields: Fields) {
    const { delivery, identity, page } = this;
    const { testPixel } = delivery;
    const pid = testPixel ?? id;
    const entry = compact({
      ev: event,
      intg: testPixel ? "web" : undefined,
      pid,
      ...this.registry.pixels.get(id),
      u_c1: identity.id(kinds.cookie),
      ...fields,
      u_sclid: identity.id(kinds.local),
      u_scsid: identity.id(kinds.session),
      ...this.analytics([pid]),
    });
    if (isText(fields.u_c1) && isUuid(fields.u_c1)) {
      identity.remember({
        id: fields.u_c1,
        kind: kinds.advertiser,
        time: Date.now(),
      });
    }
    const sendPixel = this.options.sendPixel?.();
    if (sendPixel) {
      this.work.track(this.handOver(entry, sendPixel, page.address()));
    } else {
      delivery.add({ t: entry });
    }
  }

  /** Tell Snap which pixels saw a click that its app opened. */
  private matchClick() {
    const { identity, matched, registry } = this;
    const click = identity.record(kinds.click);
    const confirmed: number[] = [sources.app, sources.stored, sources.android];
    const pixels = [...registry.pixels.keys()].filter((id) => !matched.has(id));
    if (!click || !confirmed.includes(click.source) || pixels.length === 0) {
      return;
    }
    for (const id of pixels) {
      matched.add(id);
    }
    const query = queryText({
      c1: identity.id(kinds.cookie),
      jsrid: randomId(),
      pids: pixels.join(","),
      siid: click.id,
      u_sclid: identity.id(kinds.local),
      u_scsid: identity.id(kinds.session),
    });
    this.work.track(this.fetchMatch(`${trackingHost()}/cm/si?${query}`));
  }
  private async fetchMatch(url: string, attempts = 3) {
    try {
      await fetch(url, {
        headers: { accept: "application/json" },
        signal: this.signal,
      });
    } catch {
      if (attempts > 1 && !this.signal.aborted) {
        await this.fetchMatch(url, attempts - 1);
      }
    }
  }

  /** Set or clear the ID that Snap's support tools use to find this session. */
  tellerId(id?: string) {
    const valid = id === undefined || isUuid(id);
    if (valid) {
      this.delivery.tellerId = id?.toLowerCase();
      writeStorage("sessionStorage", tellerKey, id?.toLowerCase() ?? null);
    }
  }

  /** Match cookies with the listed partners of Snap. */
  syncPartners(partners: Value) {
    if (this.sync) {
      this.work.track(this.sync.partners(partners));
    }
  }

  async flush() {
    await this.work.settled();
    if (!this.signal.aborted) {
      this.delivery.flush();
    }
  }

  forget() {
    this.identity.forget();
    this.tellerId();
  }
}

/** Delete what this and earlier visits stored. */
export const forgetStored = () => {
  forgetIdentifiers();
  forgetDirect();
  writeStorage("sessionStorage", tellerKey, null);
  writeStorage("localStorage", shadowKey, null);
  clearTestMode();
};
