import { isCallable } from "@ownside/core/callable";
import { request } from "@ownside/core/request";
import { parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { assignedIn, calledWith } from "./jsonp.js";
import { enroll, namedMembers } from "./page.js";
import type { Page } from "./page.js";
import { fieldsIn } from "./tracker-query.js";
import { randomInteger } from "./tracker-text.js";
import type { Member, Tracker, TrackerModule } from "./tracker-types.js";

type PartnerListener = (tracker: Tracker, partner: Partner) => void;
/** One connected partner. Its answer is stored on the same object. */
export interface Partner extends TrackerModule {
  beacon: (address: string) => void;
  callback: (data?: Fields) => void;
  delay: () => void;
  disable: boolean | number;
  get: (address: string) => void;
  ready: () => void;
  script: (address: string) => void;
  setVars?: PartnerListener;
  useVars?: PartnerListener;
}
export interface Integrate extends TrackerModule {
  _c: string;
  add: (name: string, globalName?: string) => void;
  list: string[];
}
const marks = /\[(?<name>[^\]]+)\]/gu;

/** Connect partners whose data belongs in the next request. */
export const createIntegrate = (page: Page, tracker: Tracker) => {
  const { host, signal, track } = page;
  const waiting = new Map<string, number>();
  const partners = new Map<string, Partner>();

  const address = (partner: Partner, template: string) => {
    const absolute = template.toLowerCase().startsWith("http")
      ? template
      : `http://${template}`;
    partner.RAND = randomInteger(1e13);
    return (
      tracker.ssl ? absolute.replaceAll("http:", "https:") : absolute
    ).replaceAll(marks, (mark, name: string) => {
      if (name.startsWith("s.") && name.length > 2) {
        return encodeURIComponent(String(tracker[name.slice(2)] || ""));
      }
      const value: Member = partner[name];
      return value === undefined ? mark : encodeURIComponent(String(value));
    });
  };
  const run = (step: "setVars" | "useVars") => {
    for (const partner of partners.values()) {
      const listener = partner[step];
      if (!partner.disable && isCallable(listener)) {
        try {
          listener(tracker, partner);
        } catch {
          // One partner must not keep the request back.
        }
      }
    }
  };
  let requests = 0;

  // SAFETY: The object has every member of the type, and pages add more by name.
  const module: Integrate = enroll(page, {
    _c: "s_m",
    _d: () =>
      [...partners].some(
        ([name, partner]) => !partner.disable && (waiting.get(name) ?? 0) > 0
      )
        ? 1
        : 0,
    _g: () => run("setVars"),
    _t: () => run("useVars"),
    add(name, globalName = `s_Integrate_${name}`) {
      const members = namedMembers(host);
      const existing = fieldsIn(members[globalName]) ?? {};
      // SAFETY: Object.assign() below adds the methods to the partner's own data.
      const partner = existing as Partner;
      const wait = (change: number) =>
        waiting.set(name, (waiting.get(name) ?? 0) + change);
      const ready = () => {
        wait(-1);
        if (!partner.disable && isCallable(tracker.delayReady)) {
          // SAFETY: The tracker defines this member without parameters.
          (tracker.delayReady as () => void)();
        }
      };
      const load = async (template: string, waits: boolean) => {
        if (partner.disable || signal.aborted) {
          return;
        }
        requests += 1;
        if (waits) {
          partner.VAR = `s_${module._in}_Integrate_${name}_get_${requests - 1}`;
          partner.CALLBACK = `s_c_il[${module._in}].${name}.callback`;
          wait(1);
        }
        const { text } = await request({
          method: "GET",
          signal,
          url: address(partner, template),
        });
        if (waits && !signal.aborted) {
          partner.callback(
            parseFields(text) ??
              parseFields(calledWith(text)) ??
              parseFields(assignedIn(text))
          );
        }
      };
      Object.assign(partner, {
        beacon(template: string) {
          if (!partner.disable && !signal.aborted) {
            requests += 1;
            new Image().src = address(partner, template);
          }
        },
        callback(data?: Fields) {
          Object.assign(partner, data);
          ready();
        },
        delay: () => {
          wait(1);
        },
        disable: 0,
        get: (template: string) => track(load(template, true)),
        ready,
        script: (template: string) => track(load(template, false)),
        ...existing,
      });
      members[globalName] = partner;
      partners.set(name, partner);
      Object.assign(module, { [name]: partner });
      module.list.push(name);
    },
    list: [],
    s: tracker,
  } satisfies Integrate);
  return module;
};
