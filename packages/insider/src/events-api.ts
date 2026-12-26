import type { Fields, Value } from "@ownside/core/values";

import { nowSeconds, SECOND } from "./clock.js";
import type { Site } from "./site.js";
import { hasFields } from "./text.js";

/** One event of the visitor's profile. */
export interface InsiderEvent {
  event_name: string;
  event_params?: Fields;
  object_event_params?: Fields;
  /** Defaults to now. */
  timestamp?: Date | number | string;
}

const shortNames = new Map([
  ["currency", "cu"],
  ["color", "co"],
  ["event_group_id", "e_guid"],
  ["name", "na"],
  ["not_converted_unit_sale_price", "nc_usp"],
  ["product_id", "pid"],
  ["product_image_url", "piu"],
  ["promotion_discount", "pd"],
  ["promotion_name", "pn"],
  ["quantity", "qu"],
  ["session_id", "sid"],
  ["shipping_cost", "sc"],
  ["size", "si"],
  ["stock", "st"],
  ["taxonomy", "ta"],
  ["unit_price", "up"],
  ["unit_sale_price", "usp"],
  ["voucher_discount", "vd"],
  ["voucher_name", "vn"],
]);

const parametersOf = (parameters: Fields = {}): Fields => {
  const { custom, ...known } = parameters;
  return Object.fromEntries([
    ...Object.entries(hasFields(custom) ? custom : {}).map(
      ([name, value]): [string, Value] => [`c_${name}`, value]
    ),
    ...Object.entries(known).map(([name, value]): [string, Value] => [
      shortNames.get(name) ?? name,
      value,
    ]),
  ]);
};

const timeOf = (time: InsiderEvent["timestamp"]) =>
  time ? Math.round(new Date(time).getTime() / SECOND) : 0;

/** Add events to the visitor's profile. */
export const createEventSender = (site: Site) => {
  const { bus, hosts, memory, network, reporter, settings, visitor } = site;
  /** Insider keeps one event for each name and second. */
  const uniqueTime = (name: string) => {
    const previous = memory.timestamps.get(name) ?? 0;
    const time = Math.max(nowSeconds(), previous + 1);
    memory.timestamps.set(name, time);
    return time;
  };
  const describe = (event: InsiderEvent): Fields => {
    const name =
      event.event_name === "purchase"
        ? "confirmation_page_view"
        : event.event_name;
    return Object.fromEntries([
      ["event_name", name],
      ["timestamp", timeOf(event.timestamp) || uniqueTime(name)],
      ["event_params", parametersOf(event.event_params)],
      ...(hasFields(event.object_event_params)
        ? [["object_event_params", event.object_event_params]]
        : []),
    ]);
  };
  const report = (message: string, names: string, details: Fields = {}) =>
    reporter.report(Object.assign(new Error(message), { stack: message }), {
      events: names,
      ...details,
    });
  const sender = {
    /** Send events. `keepAlive` delivers them even if the visitor leaves. */
    send(events: InsiderEvent[], keepAlive = false, userId = visitor.id) {
      if (!site.flow.analyticsOnly) {
        sender.sendAlways(events, keepAlive, userId);
      }
    },
    /** Send events of campaigns, which also count without marketing consent. */
    sendAlways(events: InsiderEvent[], keepAlive = false, userId = visitor.id) {
      const payload: Fields = Object.fromEntries([
        ["partner", settings.partner.pName],
        ["source", "web"],
        ["insider_id", userId || null],
        ["events", events.map((event) => describe(event))],
        ["lane", 2],
      ]);
      bus.dispatch("ucd:event:beforeSend", payload);
      const names = events.map(({ event_name: name }) => name).join(",");
      if (!keepAlive) {
        network.postJson(hosts.event, payload);
      } else if (!network.beacon(hosts.event, JSON.stringify(payload))) {
        report("UCD event beacon rejected by the browser.", names);
        network.postJson(
          hosts.event,
          payload,
          { timeout: 10 * SECOND },
          ({ ok, status }) => {
            if (!ok) {
              report("UCD event fallback request failed.", names, { status });
            }
          }
        );
      }
    },
  };
  return sender;
};
export type EventSender = ReturnType<typeof createEventSender>;
