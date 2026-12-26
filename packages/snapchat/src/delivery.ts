import { randomId } from "@ownside/core/crypto";
import { readHints } from "@ownside/core/hints";
import { request } from "@ownside/core/request";
import { readStorage } from "@ownside/core/storage";
import { tryBeacon } from "@ownside/core/transport";
import { compact, fieldsOf, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Report } from "./diagnostics.js";
import type { Environment } from "./environment.js";
import type { Identity } from "./identity.js";
import { parameterText, queryText, redact, serialize } from "./payload.js";
import type { Registry } from "./settings.js";
import { kinds } from "./tokens.js";
import type { Identifier } from "./tokens.js";

export const version = "3.65.2-2612161919";
export const build = "1d53c387";

/** Snap employees can send traffic to a shadow server. */
export const shadowKey = "_scShadow";
export const isShadow = () => readStorage("localStorage", shadowKey) === "1";
export const trackingHost = (family: 4 | 6 = 4) => {
  if (isShadow()) {
    return "https://tr-shadow.snapchat.com";
  }
  return `https://tr${family === 6 ? "6" : ""}.snapchat.com`;
};

interface Entry {
  fields: Fields;
  family: 4 | 6;
  time: number;
  url: string;
}
/** Moments of a page load, relative to the start of the pixel. */
export interface Milestones {
  loaded?: number;
  initialized?: number;
  tracked?: number;
  viewed?: number;
  navigated?: number;
}

const hintNames = [
  "architecture",
  "fullVersionList",
  "model",
  "mobile",
  "platform",
  "platformVersion",
] as const;
const browserHints = async () => {
  const hints = await readHints([...hintNames]);
  // Snap reads this list with one leading comma and no other separators.
  const versions = hints?.fullVersionList
    ?.map(({ brand, version: release }) =>
      JSON.stringify({ brand, version: release })
    )
    .join("");
  const values: Fields = {
    d_a: hints?.architecture,
    d_bvs: versions && `[,${versions}]`,
    d_m: hints?.mobile,
    d_md: hints?.model,
    d_os: hints?.platformVersion,
    d_ot: hints?.platform,
  };
  return Object.fromEntries(Object.entries(values).filter(([, item]) => item));
};

interface Parts {
  identity: Identity;
  milestones: Milestones;
  page: Environment;
  registry: Registry;
  report: Report;
  signal: AbortSignal;
}
const put = (map: Map<string, Fields[]>, key: string, entry: Fields) =>
  map.set(key, [...(map.get(key) ?? []), entry]);

export class Delivery {
  visible = true;
  tellerId: string | undefined;
  testPixel: string | undefined;
  /** Timings of other tags, which leave with the page once. */
  tagTimings: Value[] = [];
  private hints: Fields = {};
  private prepared: Promise<void> | undefined;
  private readonly queue: Entry[] = [];
  private readonly held = new Map<string, Fields[]>();
  private readonly parts: Parts;
  private readonly campaign: string | undefined;

  constructor(parts: Parts) {
    this.parts = parts;
    this.campaign =
      new URLSearchParams(new URL(parts.page.address()).search).get("sc_wbt") ??
      undefined;
    parts.registry.arrived.subscribe(({ id, settings: { gateway } }) => {
      for (const body of this.held.get(id) ?? []) {
        if (gateway && gateway.mode !== "dh") {
          this.post(`https://${gateway.host}/p`, body);
        }
      }
      this.held.delete(id);
    });
  }

  private async post(url: string, body: Fields) {
    if (this.parts.signal.aborted) {
      return;
    }
    const text = serialize(body);
    if (tryBeacon(url, text)) {
      return;
    }
    const { status } = await request({
      body: text,
      credentials: true,
      headers: { "Content-Type": "application/json" },
      url,
    });
    if (status === 0) {
      this.parts.report("HPXHRR", `XHR error 0: POST ${url}`);
    }
  }

  /** Learn the browser version, which every request includes. */
  prepare() {
    this.prepared ??= this.readHints();
    return this.prepared;
  }
  private async readHints() {
    this.hints = await browserHints();
  }

  add(fields: Fields, family: 4 | 6 = 4) {
    const { page } = this.parts;
    const url = page.address();
    this.queue.push({ family, fields, time: page.elapsed(), url });
  }

  /** Describe the browser, the page and the visitor for one request. */
  context(url: string) {
    const { identity, milestones, page } = this.parts;
    const request_: Identifier = {
      id: randomId(),
      kind: kinds.request,
      source: 0,
      time: Date.now(),
      uses: 0,
    };
    const { advertiser, click, cookie, lifecycle, local, session } = kinds;
    const landing = identity.record(click);
    return compact({
      a: [
        milestones.loaded,
        milestones.initialized,
        milestones.tracked,
        milestones.viewed,
        milestones.navigated,
      ],
      bg: !this.visible,
      bt: build,
      c1: identity.id(cookie),
      df: document.hasFocus() || undefined,
      huah: Object.keys(this.hints).length > 0,
      ic: page.restricted || undefined,
      if: page.framed || undefined,
      lc: identity.id(lifecycle),
      ls: identity.id(local),
      m_wbt: this.campaign,
      mtp: navigator.maxTouchPoints ?? -1,
      nat: page.app || undefined,
      p: page.loading,
      pv: 2,
      r: request_.id,
      rd: page.now(),
      rf: document.referrer || undefined,
      sa: page.started,
      sh: screen.height,
      si: identity.token(
        [cookie, advertiser, local, session, click, lifecycle],
        request_
      ),
      sps: page.elapsed(),
      sr: landing?.id,
      srs: landing?.source,
      ss: identity.id(session),
      sw: screen.width,
      t: this.testPixel ? true : undefined,
      ti: this.tellerId,
      ts: Date.now(),
      ua: navigator.userAgent,
      url,
      v: version,
      ...this.hints,
    });
  }

  private body(url: string, entries: Fields[], timings?: Value[]) {
    const ctx = this.context(url);
    return redact({
      ctx: timings ? { ...ctx, tp: timings } : ctx,
      req: entries,
      u_scsid: this.parts.identity.id(kinds.session),
    });
  }

  /** Send one batch: the next events that share an address and a server. */
  private next() {
    const [first] = this.queue;
    if (!first) {
      return false;
    }
    const end = this.queue.findIndex(
      ({ family, url }) => family !== first.family || url !== first.url
    );
    const batch = this.queue.splice(0, end === -1 ? this.queue.length : end);
    const now = this.parts.page.elapsed();
    const entries = batch.map(({ fields, time }): Fields => ({
      ...fields,
      del: now - time,
    }));
    const leaving = entries.some(({ md }) => fieldsOf(md).psc === 2);
    const timings =
      leaving && this.tagTimings.length ? this.tagTimings.splice(0) : undefined;
    this.post(
      `${trackingHost(first.family)}/p`,
      this.body(first.url, entries, timings)
    );
    this.copy(entries, first.url);
    return true;
  }
  tick() {
    this.next();
  }
  flush() {
    while (this.next()) {
      // Each round removes at least one event.
    }
  }

  /** Copy events to the advertiser's own gateway, or hold them until it is known. */
  copy(entries: Fields[], url: string) {
    const { registry } = this.parts;
    const ready = new Map<string, Fields[]>();
    const waiting = new Map<string, Fields[]>();
    const hostOf = (id: string) => registry.settings.get(id)?.gateway;
    for (const entry of entries) {
      const pixel = textOf(fieldsOf(entry.t).pid);
      if (pixel) {
        const gateway = hostOf(pixel);
        if (gateway) {
          put(ready, gateway.host, entry);
        } else if (!registry.settings.has(pixel)) {
          put(waiting, pixel, entry);
        }
      }
      for (const kind of ["log", "md", "pc"]) {
        const part = fieldsOf(entry[kind]);
        const members = Map.groupBy(
          listOf(part.pids).map(String),
          (id) => hostOf(id)?.host
        );
        for (const [host, pids] of members) {
          if (host) {
            put(ready, host, { ...entry, [kind]: { ...part, pids } });
          }
        }
      }
    }
    const remote = new Set(
      [...registry.settings.values()].flatMap(({ gateway }) =>
        gateway?.mode === "dh" ? [gateway.host] : []
      )
    );
    for (const [host, group] of ready) {
      if (!remote.has(host)) {
        this.post(`https://${host}/p`, this.body(url, group));
      }
    }
    for (const [pixel, group] of waiting) {
      this.held.set(pixel, [
        ...(this.held.get(pixel) ?? []),
        this.body(url, group),
      ]);
    }
  }

  /** Hand one event to Google Tag Manager, which requests the address itself. */
  tagManagerUrl(fields: Fields, url: string) {
    const context = this.context(url);
    const loading = listOf(context.p);
    const copied = Object.fromEntries(
      "bg bt d_a d_bvs d_m d_md d_os d_ot df huah if m_wbt nat rf t ts v"
        .split(" ")
        .map((name) => [name, context[name]])
    );
    const values = Object.fromEntries(
      Object.entries(fields)
        .filter(([, value]) => value !== undefined)
        .map(([name, value]) => [name, parameterText(value)])
    );
    const query = redact({
      ...values,
      ...copied,
      m_dcl: loading[1],
      m_fcps: loading[2],
      m_ic: context.ic,
      m_pi: loading[0],
      m_pl: loading[3],
      m_pv: context.pv,
      m_rd: context.rd,
      m_sh: context.sh,
      m_sl: loading[4],
      m_sw: context.sw,
      pl: context.url,
      s_r_id: context.sr,
      s_r_ids: context.srs,
      trackId: context.r,
      u_c1: values.u_c1 || context.c1,
      u_sclid: context.ls,
      u_scsid: context.ss,
    });
    return `${trackingHost()}/p?${queryText(query)}`;
  }
}
