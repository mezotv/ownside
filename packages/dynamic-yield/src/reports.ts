import { later, pendingWork } from "@ownside/core/client";
import { request } from "@ownside/core/request";
import { tryBeacon } from "@ownside/core/transport";
import {
  compact,
  fieldsOf,
  isFields,
  isNumber,
  isText,
  listOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Audiences } from "./audiences.js";
import type { Send } from "./commands.js";
import {
  cookieBytes,
  deviceCodes,
  isCrawler,
  referrerSource,
  reportedAddress,
} from "./detect.js";
import { hideId } from "./event-properties.js";
import type { Experiments, ReportRow } from "./experiments.js";
import { readFindify } from "./findify.js";
import { random } from "./hashes.js";
import type { Runtime } from "./runtime.js";
import { sourceRows } from "./sources.js";
import type { StorageKey } from "./storage.js";
import { siteDomain } from "./storage.js";
import { landingPage } from "./user-objects.js";
import { versionParts } from "./versions.js";

export const scriptVersion = "2.107.0";
const batchLimit = 60_000;
const batchDelay = 100;
const storedLimit = 50;
const feedText = (value: Value = "") =>
  Array.isArray(value) ? value.join("|") : value;
const idOf = (variation: ReportedVariation) =>
  isFields(variation) ? variation.id : variation;
const mechanismOf = (parts: string[] = []) => {
  const sub = parts[versionParts.method];
  return {
    mechanism: parts.length >= 7 ? (parts[versionParts.group] ?? null) : null,
    method: sub && sub !== "0" ? sub : null,
  };
};
const formPairs = (fields: Fields, prefix = ""): string[] =>
  Object.entries(fields).flatMap(([key, value]) => {
    const name = prefix ? `${prefix}[${key}]` : key;
    if (value instanceof Object) {
      return formPairs(
        fieldsOf(Array.isArray(value) ? { ...value } : value),
        name
      );
    }
    return [`${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`];
  });
const randomNumber = (limit: number) => Math.floor(random() * limit);

/** One variation in a report. The index is its place in a slider. */
export type ReportedVariation = Value;
export interface Attribution {
  method?: Value;
  sesLoadSeq?: Value;
}
export interface VariationReport {
  attributionProps?: Attribution | undefined;
  expId: Value;
  /** Text for a reaction, or a list for a choice. */
  rcomInfo?: Value;
  strategy?: Value;
  type: string;
  variationIds: ReportedVariation[];
  versionDataStr?: string | null | undefined;
}
export interface Click {
  address: string;
  position: string;
  right: boolean;
  strategy?: Value;
  unit: string;
}

export const createReports = (
  runtime: Runtime,
  experiments: Experiments,
  audiences: Audiences,
  send: Send
) => {
  const { consent, data, hosts, section, session, signal, state, storage } =
    runtime;
  const base = `https://${runtime.enabled("REPORT_TO_ASYNC_PX") ? hosts.asyncPx : hosts.px}`;
  let address: string | undefined;
  const work = pendingWork();
  let batch: Fields[] = [];
  let batchSize = 0;
  /** Batches leave at fixed times, counted from the start. */
  let batchStart = Date.now();
  let cancelFlush: (() => void) | undefined;
  /** A state from a campaign names its section only after the first reports. */
  let isArriving = runtime.enabled("LIVERAMP_COLL_INJECT");

  const currentAddress = () =>
    address ?? reportedAddress(data.sectionConfig?.url_normalization_method);
  const isSilent = () => Boolean(state.ignore) || isCrawler();
  const stamp = () => ({
    reqts: runtime.now().getTime(),
    rri: randomNumber(10_000_000),
  });
  const integrity = () => ({
    integrityMetadata: JSON.stringify(
      Object.fromEntries([
        ["scriptVersion", scriptVersion],
        ["stSection", isArriving ? 0 : Number(state.section ?? section)],
        ["staticUrlSection", section],
        ["dynamicUrlSection", 0],
        ["staticInjectedSection", String(section)],
        ["dynamicInjectedSection", section],
      ])
    ),
    integrityScore: 2,
  });
  const visitor = () => ({
    aud: audiences.text(),
    cl: deviceCodes(state),
    l: state.layout,
    p: storage.pageViews(),
    rf: referrerSource(state),
    sd: state.segdef ?? "",
    ses: state.session,
    trf: Number(Boolean(state.referrer)),
  });
  const language = () => {
    const lng = runtime.context()?.lng;
    return { ctx: lng ? JSON.stringify({ lng }) : undefined };
  };
  const city = () => String(state.geoCity ?? "").slice(0, 50);
  const goal = () => {
    const found = listOf(state.goalScripts)
      .map((item) => fieldsOf(item).val)
      .find((value) => value !== undefined && value !== "");
    return found === undefined ? "" : String(found);
  };

  /** Requests that did not leave stay in storage until the next page. */
  const keep = (key: StorageKey, url: string, body: string) => {
    const waiting = (storage.read(key) ?? "").split("***").filter(Boolean);
    storage.write(
      key,
      [...waiting, `${url}**${body}`].slice(-storedLimit).join("***")
    );
  };
  const post = async (key: StorageKey, url: string, body: string) => {
    if (signal.aborted || tryBeacon(url, body)) {
      return;
    }
    const { status } = await request({
      body,
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      signal,
      url,
    });
    if (status === 0 && !signal.aborted) {
      keep(key, url, body);
    }
  };
  const resend = () => {
    for (const key of ["_dyrc", "_dybatch"] as const) {
      const stored = storage.read(key);
      if (stored) {
        storage.remove(key);
        for (const item of stored.split("***").filter(Boolean)) {
          const [url = "", body = ""] = item.split("**");
          if (
            [base, `https://${hosts.asyncPx}`].some((host) =>
              url.startsWith(`${host}/`)
            )
          ) {
            void work.track(post(key, url, body));
          }
        }
      }
    }
  };
  const beacon = (path: string, fields: Fields) => {
    if (!isSilent()) {
      void work.track(
        post(
          "_dyrc",
          `${base}/${path}`,
          JSON.stringify({ ...fields, _: randomNumber(1_000_000), cnst: 1 })
        )
      );
    }
  };

  const flush = () => {
    cancelFlush?.();
    cancelFlush = undefined;
    const items = batch;
    batch = [];
    batchSize = 0;
    if (!items.length || isSilent()) {
      return;
    }
    const { cl, p, rf, ses } = visitor();
    const metadata = {
      colors: cl,
      internalId: state.internalId,
      p,
      ref: rf,
      rref: document.referrer,
      rurl: location.href,
      sec: section,
      ses,
      sld: siteDomain(),
      ts: state.trafficSource,
      uid: runtime.visitor(),
      ...stamp(),
      ...integrity(),
    };
    void work.track(
      post(
        "_dybatch",
        `https://${hosts.asyncPx}/batch?cnst=1&_=${Date.now()}_${randomNumber(1_000_000)}`,
        JSON.stringify({ data: items, md: metadata, sectionId: section })
      )
    );
  };
  const queue = (item: Fields) => {
    consent.whenAllowed(() => {
      const size = JSON.stringify(item).length;
      if (batchSize + size > batchLimit) {
        flush();
      }
      batch.push(item);
      batchSize += size;
      cancelFlush ??= later(
        signal,
        batchDelay - ((Date.now() - batchStart) % batchDelay),
        flush
      );
    });
  };

  /** Purchases also name the sources that assistants on the page credited. */
  const withSources = (rows: ReportRow[], properties: Value) => {
    if (fieldsOf(properties).dyType !== "purchase-v1") {
      return rows;
    }
    const seen = new Set(rows.map(([id, , variation]) => `${id}:${variation}`));
    const added = sourceRows(storage, session).filter((row) => {
      const key = `${row.at(0)}:${row.at(2)}`;
      const fresh = !seen.has(key);
      seen.add(key);
      return fresh;
    });
    return [...rows, ...added];
  };

  const tellFindify = (name: string, props: Value) => {
    if (readFindify(runtime)) {
      send("reportFindify", { name, props });
    }
  };
  const reportEvent = (name: string, properties?: Value) => {
    if (isText(properties) || isNumber(properties)) {
      return;
    }
    const expSes = session.number;
    const rf = referrerSource(state);
    const url = currentAddress();
    runtime.hub.publish("dy-event", name.toLowerCase(), properties ?? {});
    runtime.hub.publish(`dy-event-${name.toLowerCase()}`);
    consent.whenAllowed(() => {
      audiences.report({ data: name, type: "SiteEvent" });
      audiences.report({
        data: { name, props: properties ?? {} },
        type: "EventProp",
      });
      const identifies = [
        "identify-v1",
        "login-v1",
        "newsletter-subscription-v1",
        "signup-v1",
      ].includes(String(fieldsOf(properties).dyType));
      const fields = {
        name,
        props:
          properties === undefined ? undefined : JSON.stringify(properties),
        ...visitor(),
        expSes,
        exps: JSON.stringify(withSources(experiments.rows(), properties)),
        geoData: city(),
        internalId: state.internalId,
        rf,
        sec: section,
        tsrc: state.trafficSource,
        uid: runtime.visitor(),
        url,
        ...stamp(),
        ...language(),
        ...integrity(),
      };
      if (identifies) {
        audiences.report({ type: "IdentifiedUser" });
      }
      beacon("dpx", fields);
    });
    tellFindify(name, properties);
  };
  const trackEvent = (
    category: Value,
    action: Value,
    label: Value,
    value: Value
  ) => {
    const expSes = session.number;
    const name = `${String(category)}-${String(action)}`;
    consent.whenAllowed(() => {
      audiences.report({ data: name, type: "SiteEvent" });
      if (value !== undefined) {
        audiences.report({
          data: { name, props: { value } },
          type: "EventProp",
        });
      }
      beacon("dpx", {
        act: action,
        ctgr: category,
        lab: label,
        val: value,
        ...visitor(),
        expSes,
        exps: JSON.stringify(experiments.rows()),
        sec: section,
        tsrc: state.trafficSource,
        uid: runtime.visitor(),
        url: currentAddress(),
        ...stamp(),
        ...language(),
      });
    });
  };
  const identify = (id: Value, type?: Value) =>
    consent.whenAllowed(() => {
      audiences.report({ type: "IdentifiedUser" });
      const known = hideId(id, type);
      beacon("id", {
        cuid: known.id,
        cuidType: known.type || "id",
        sec: section,
        uid: runtime.visitor(),
        ...stamp(),
      });
    });

  /** Report a page view. */
  const reportPage = (given?: string, count = false) => {
    const cookieInfo = `0.0.${cookieBytes()}`;
    consent.whenAllowed(() => {
      const url = given || currentAddress();
      const rf = referrerSource(state);
      if (count) {
        audiences.reportPage(rf, url);
      }
      const now = new Date();
      const feed = isFields(state.feedProperties)
        ? {
            ...state.feedProperties,
            categories: feedText(state.feedProperties.categories),
            keywords: feedText(state.feedProperties.keywords),
          }
        : undefined;
      const { aud, cl, l, p, sd, ses, trf } = visitor();
      const fields = {
        aud,
        br: fieldsOf(state.deviceInfo).brand,
        cl,
        cookieInfo,
        ctx: runtime.context() ? JSON.stringify(runtime.context()) : "",
        expSes: session.number,
        exps: JSON.stringify(experiments.rows()),
        feedProps: feed,
        geoData: city(),
        gv: goal(),
        id: runtime.visitor(),
        lay: l,
        lpInfo: landingPage(runtime, experiments, state.isLP),
        lts: `${now.getHours()}:${now.getMinutes()}`,
        nocks: Boolean(state.noCookies),
        p,
        rf,
        sd,
        se: section,
        ses,
        sub: location.hostname,
        title: document.title,
        trf,
        tsrc: state.trafficSource,
        url,
        ...stamp(),
        ...integrity(),
      };
      if (!isSilent()) {
        void work.track(
          (async () => {
            await request({
              body: formPairs(fields).join("&"),
              headers: { "Content-Type": "application/x-www-form-urlencoded" },
              signal,
              url: `${base}/uia?cnst=1&_=${Date.now()}`,
            });
          })()
        );
      }
      tellFindify("UIA", fields);
    });
  };

  const reportClick = ({
    address: aurl,
    position,
    right,
    strategy,
    unit,
  }: Click) =>
    consent.whenAllowed(() => {
      audiences.report({
        data: Math.trunc(Number(unit.split("|")[1])),
        type: "UnitClick",
      });
      beacon("ac", {
        ...visitor(),
        apos: position,
        aurl,
        da: null,
        elm: unit,
        expSes: session.number,
        exps: JSON.stringify(experiments.rows()),
        gv: goal(),
        id: runtime.visitor(),
        right: right ? "true" : "",
        sec: section,
        sr: `${screen.width}x${screen.height}`,
        tsrc: state.trafficSource,
        url: currentAddress(),
        ...stamp(),
        autoStrategyProps: strategy || undefined,
      });
    });
  /** Report a conversion through a legacy tracking pixel. */
  const reportPixel = (id: Value, value: Value) =>
    consent.whenAllowed(() => {
      const name = audiences.eventName(id);
      audiences.report({ data: name, type: "SiteEvent" });
      if (value !== undefined) {
        audiences.report({
          data: { name, props: { value } },
          type: "EventProp",
        });
      }
      const { cl, l, p, rf, sd, ses, trf } = visitor();
      beacon("px", {
        aud: audiences.text(),
        cl,
        exps: JSON.stringify(experiments.rows()),
        gv: value,
        id,
        l,
        p,
        rf,
        sd,
        sec: section,
        ses,
        trf,
        tsrc: state.trafficSource,
        uid: runtime.visitor(),
        url: currentAddress(),
        ...stamp(),
      });
    });
  /** Report legacy ad units that the page shows. */
  const reportUnits = (imps: string[]) =>
    consent.whenAllowed(() =>
      beacon("imp", {
        ...visitor(),
        bl: 0,
        expSes: session.number,
        exps: JSON.stringify(experiments.rows()),
        id: runtime.visitor(),
        imps,
        sec: section,
        sr: `${screen.width}x${screen.height}`,
        url: currentAddress(),
        ...stamp(),
      })
    );

  /** Work out what a report on variations says, and credit them. */
  const describe = ({
    attributionProps,
    expId,
    type,
    variationIds,
    versionDataStr,
  }: VariationReport) => {
    const id = String(expId);
    const parts = versionDataStr?.split(":");
    const { decision, visit } = parts
      ? experiments.visitOf(id, versionDataStr ?? null)
      : { decision: null, visit: null };
    const first =
      type === "ri" ? Number(experiments.markReported("experiment", id)) : null;

    const variations =
      type === "ri"
        ? variationIds.filter((variation) =>
            experiments.markReported("variation", idOf(variation))
          )
        : variationIds;
    const method = String(attributionProps?.method ?? "0");
    if (versionDataStr && method !== "0" && (type === "ri" || type === "c")) {
      experiments.attribute(
        type,
        id,
        versionDataStr,
        variationIds.map(idOf),
        method
      );
    }

    return {
      decision,
      first,
      ...mechanismOf(parts),
      number: attributionProps?.sesLoadSeq ?? session.number,
      variations,
      version: parts?.[0] ?? null,
      visit,
    };
  };
  const reportNow = (report: VariationReport) => {
    const about = describe(report);
    const { expId, rcomInfo, strategy, type } = report;
    if (
      about.version === null ||
      !about.variations.length ||
      experiments.isInternal(String(expId))
    ) {
      return;
    }
    const info =
      isText(rcomInfo) && strategy
        ? JSON.stringify({
            ...fieldsOf(JSON.parse(rcomInfo)),
            autoStrategyProps: strategy,
          })
        : rcomInfo;
    consent.whenAllowed(() =>
      beacon("var", {
        aud: audiences.text(),
        cgtgDecisionId: about.decision,
        e: expId,
        eri: about.first,
        expSes: about.number,
        expVisitId: about.visit,
        mech: about.mechanism,
        p: storage.pageViews(),
        sec: section,
        ses: state.session,
        smech: about.method,
        t: type,
        tsrc: state.trafficSource,
        uid: runtime.visitor(),
        va: JSON.stringify(about.variations),
        ve: about.version,
        ...stamp(),
        rcomInfo: info || undefined,
      })
    );
  };
  /** Report variations with the next batch. */
  const reportLater = (report: VariationReport) => {
    if (experiments.isInternal(String(report.expId))) {
      return;
    }
    const about = describe(report);
    if (about.version !== null) {
      queue(
        compact({
          aud: audiences.text(),
          cgtgDecisionId: about.decision,
          eri: about.first || null,
          expId: report.expId,
          expSes: about.number,
          expVisitId: about.visit,
          mech: about.mechanism,
          rcomInfo: report.rcomInfo,
          smech: about.method,
          type: report.type,
          varIds: report.variationIds,
          verId: about.version,
        })
      );
    }
  };
  /** Reports wait in the command queue until the server has answered. */
  const soon = (report: VariationReport) =>
    send("report", {
      ...report,
      attributionProps: { ...report.attributionProps },
    });
  const batchTypes = new Set(["imp", "strategy_imp", "ri", "c"]);

  return {
    address: currentAddress,
    base,
    beacon,
    flush,
    identify,
    /** Report that an experiment chose variations. */
    impression(id: string, variations: Value[]) {
      soon({
        attributionProps: experiments.attributionProps(id),
        expId: Number(id),
        type: "imp",
        variationIds: variations,
        versionDataStr: experiments.versionOf(id),
      });
    },
    isSilent,
    later: soon,
    metric(item: Value) {
      const { timeInMS, type } = fieldsOf(item);
      if (isText(type) && (!timeInMS || (isNumber(timeInMS) && timeInMS > 0))) {
        queue(fieldsOf(item));
      }
    },
    /** Report that the visitor saw or clicked variations. */
    reaction(report: VariationReport) {
      reportNow(report);
    },
    reportClick,
    reportEvent,
    reportGiven(value: Value) {
      const {
        attributionProps,
        expId,
        rcomInfo,
        type,
        variationIds,
        versionDataStr,
      } = fieldsOf(value);
      if (isText(type) && batchTypes.has(type)) {
        reportLater({
          attributionProps: fieldsOf(attributionProps),
          expId,
          rcomInfo,
          type,
          variationIds: listOf(variationIds),
          versionDataStr: isText(versionDataStr) ? versionDataStr : undefined,
        });
      }
    },
    reportPage,
    reportPixel,
    reportUnits,
    resend,
    /** Report as seen once the server knows the visitor. */
    seen(report: VariationReport) {
      send("callback", () => reportNow(report));
    },
    setAddress(value?: string) {
      address = value;
    },
    /** Wait for the requests that have started. */
    settled: work.settled,
    stamp,
    /** Send what waited for the server, and later reports at fixed times. */
    startBatches() {
      isArriving = false;
      batchStart = Date.now();
      flush();
    },
    trackEvent,
    visitorFields: visitor,
  };
};
export type Reports = ReturnType<typeof createReports>;
