import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";
import {
  fieldsOf,
  isFields,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { TrackedEvent } from "../bus.js";
import type { Context } from "../context.js";
import type { Session } from "../session.js";
import { createRecord, names } from "../store.js";
import type { Visitor } from "../visitor.js";
import type { Service } from "./service.js";

const dayLength = 86_400_000;

export interface AudienceParts {
  service: Service;
  session: Session;
  visitor: Visitor;
}
interface Check extends AudienceParts {
  context: Context;
  match: () => void;
  signal: AbortSignal;
  value: Fields;
}

const withoutSlash = (text: string) =>
  text.endsWith("/") ? text.slice(0, -1) : text;
const isWithin = (time: number, now: number, days: number) =>
  time <= now && time >= now - days * dayLength;
/** The start and the end of a period, in days before now. */
const periodOf = (value: Fields) => {
  if (value.timeType === "within") {
    return { from: 0, to: Number(value.days) || 0 };
  }
  if (value.timeType === "between") {
    const { from, to } = fieldsOf(value.between);
    return { from: Number(from) || 0, to: Number(to) || 0 };
  }
};

const checkConversion = ({ context, match, value }: Check) => {
  const { settings } = context;
  const metric = textOf(settings.get("site.advanced.conversionMetric.metric"));
  const events = fieldsOf(createRecord(names.visitor).get("events"));
  const known = metric && events[metric];
  if (!isFields(known)) {
    return;
  }
  const period = periodOf(value);
  const now = settings.getCurrentServerTime();
  const count = period
    ? listOf(known.timestamps).filter(
        (time) =>
          Number(time) <= now - period.from * dayLength &&
          Number(time) >= now - period.to * dayLength
      ).length
    : (numberOf(known.occurances) ?? 0);
  if (
    (value.matchType === "hasConverted" && count >= Number(value.count)) ||
    (value.matchType === "hasNotConverted" && count < 1)
  ) {
    match();
  }
};
const checkDevice = ({ context, match, value }: Check) => {
  const device = value.device === "phone" ? "mobile" : value.device;
  if (context.settings.get("visitor.device.type") === device) {
    match();
  }
};
const countEvents = async ({ context, service, value }: Check) => {
  if (value.timeType === "perSession") {
    return 0;
  }
  const { key, propertyType, value: wanted } = fieldsOf(value.metadata);
  const period = periodOf(value);
  const now = context.settings.getCurrentServerTime();
  const reply = await quietly(
    service.post("events/logs/search", {
      limit: 0,
      where: {
        createdAt: period && {
          "<=": now - period.from * dayLength,
          ">=": now - period.to * dayLength,
        },
        name: value.event,
        ...(wanted &&
          propertyType === "specific" && { [`meta.${String(key)}`]: wanted }),
      },
    })
  );
  return isFields(reply) ? (numberOf(reply.total) ?? 0) : undefined;
};
const checkEvent = async (check: Check) => {
  const { context, match, signal, value } = check;
  const about = fieldsOf(value.metadata);
  let count = await countEvents(check);
  if (count === undefined || signal.aborted) {
    return;
  }
  const compare = () => {
    const total = count ?? 0;
    if (
      (value.matchType === "hasOccured" && total >= Number(value.count)) ||
      (value.matchType === "hasNotOccured" && total < 1)
    ) {
      match();
    }
  };
  const isWanted = ({ meta, name }: TrackedEvent) =>
    name === value.event &&
    (!about.value ||
      (about.propertyType === "specific" &&
        meta?.[String(about.key)] === about.value));
  compare();
  const stop = context.bus.on("Event Tracked", (event) => {
    if (isWanted(event)) {
      count = (count ?? 0) + 1;
    }
    compare();
  });
  signal.addEventListener("abort", stop, { once: true });
};
const checkVisit =
  (field: "firstVisit" | "lastVisit") =>
  ({ context, match, value }: Check) => {
    const time = numberOf(createRecord(names.visitor).get(field));
    const now = context.settings.getCurrentServerTime();
    const isRecent =
      time !== undefined && isWithin(time, now, Number(value.days));
    if (
      !time ||
      (value.matchType === "within" && isRecent) ||
      (value.matchType === "notWithin" && !isRecent)
    ) {
      match();
    }
  };
const checkScroll = ({ match, signal, value }: Check) => {
  const limit = Number(value.scroll) || 0;
  const life = new AbortController();
  const compare = () => {
    const { body, documentElement: root } = document;
    const top = Math.max(root.scrollTop, body.scrollTop);
    const height = Math.max(root.scrollHeight, body.scrollHeight);
    const share = (top / (height - root.clientHeight)) * 100;
    // A page without anything to scroll counts as read.
    if (share > limit || Number.isNaN(share)) {
      match();
      life.abort();
    }
  };
  window.addEventListener("scroll", compare, {
    signal: AbortSignal.any([life.signal, signal]),
  });
  compare();
};
const checkSegment = async ({
  match,
  service,
  signal,
  value,
  visitor,
}: Check) => {
  const visitorId = visitor.getVisitorId();
  const reply = await quietly(
    service.get(`segments/${String(value.segment)}/includes/${visitorId}`)
  );
  if (
    isFields(reply) &&
    reply.found &&
    !signal.aborted &&
    visitor.getVisitorId() === visitorId
  ) {
    match();
  }
};
const checkSource = ({ match, value }: Check) => {
  const isFrom = document.referrer.includes(textOf(value.source) ?? "\0");
  if (
    (value.matchType === "from" && isFrom) ||
    (value.matchType === "notFrom" && !isFrom)
  ) {
    match();
  }
};
const checkTime = ({ match, signal, value }: Check) => {
  later(signal, 1000 * Number(value.delay), match);
};
const checkUrl = ({ match, value }: Check) => {
  const url = textOf(value.url) ?? "";
  const current = withoutSlash(location.href);
  const isMatch =
    value.source === "all" ||
    (value.matchType === "exact"
      ? withoutSlash(url) === current
      : current.includes(url));
  if (isMatch) {
    match();
  }
};
const checkVisitedPage = async ({
  match,
  service,
  session,
  signal,
  value,
  visitor,
}: Check) => {
  const url = textOf(value.url) ?? "";
  const current = withoutSlash(location.href);
  const wanted = withoutSlash(url);
  const isExact = value.matchType === "exact";
  if (isExact ? current === wanted : current.includes(wanted)) {
    match();
    return;
  }
  const reply = await quietly(
    service.post("events/logs/search", {
      where: {
        "meta.url.href": { [isExact ? "in" : "contains"]: url },
        name: "Page Viewed",
        sessionId:
          value.timePeriod === "currentVisit" ? session.getSessionId() : null,
        visitorId: visitor.getVisitorId(),
      },
    })
  );
  if (isFields(reply) && listOf(reply.hits).length > 0 && !signal.aborted) {
    match();
  }
};
const checkVisitNumber = ({ match, value, visitor }: Check) => {
  const [least, most] = listOf(value.range);
  const visits = visitor.getVisitCount();
  if (
    visits >= (Number(least) || 0) &&
    visits <= (Number(most) || Number.POSITIVE_INFINITY)
  ) {
    match();
  }
};
const checks = new Map<Value, (check: Check) => Promise<void> | void>([
  ["conversion", checkConversion],
  ["device", checkDevice],
  ["event", checkEvent],
  ["firstVisit", checkVisit("firstVisit")],
  ["lastVisit", checkVisit("lastVisit")],
  ["scroll", checkScroll],
  ["segment", checkSegment],
  ["source", checkSource],
  ["time", checkTime],
  ["url", checkUrl],
  ["visitedPage", checkVisitedPage],
  ["visitNumber", checkVisitNumber],
]);

/**
 * Call `onMatch` once every group of rules has a rule that matches. The rules start again
 * on each page.
 */
export const watchAudience = (
  context: Context,
  parts: AudienceParts,
  audience: Fields,
  onMatch: () => void
) => {
  const groups = listOf(audience.rules).map((group) =>
    listOf(group).filter(isFields)
  );
  if (groups.length === 0) {
    onMatch();
    return;
  }
  let life = new AbortController();
  const start = () => {
    life.abort();
    life = new AbortController();
    const signal = AbortSignal.any([life.signal, context.signal]);
    const open = new Set(groups.keys());
    const startCheck = (index: number, rule: Fields) => {
      const match = () => {
        if (!signal.aborted && open.delete(index) && open.size === 0) {
          onMatch();
        }
      };
      const run = checks.get(rule.type);
      void run?.({
        ...parts,
        context,
        match,
        signal,
        value: fieldsOf(rule.value),
      });
    };
    for (const [index, group] of groups.entries()) {
      for (const rule of group) {
        startCheck(index, rule);
      }
    }
  };
  start();
  context.bus.on("Page Viewed", start);
};
