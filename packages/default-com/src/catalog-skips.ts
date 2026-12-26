import type { ConsentKeeper } from "./consent.js";
import { hashText } from "./form-hash.js";
import type { FormKnowledge } from "./known-forms.js";
import { formRoutes, parseUrl } from "./protocol.js";
import { pruneLasting, readLasting, writeLasting } from "./store.js";
import { pageTitle } from "./visit.js";
import type { Wire } from "./wire.js";

const day = 86_400_000;
const longestDetail = 120;
const start = "_dflt_catalog_skip:";
const schedulers = ["cal.com", "calendly.com", "meetings.hubspot.com"];

export type SkipKind = "password_gate" | "no_fields" | "scheduler_embed";
/** The service whose scheduler a frame shows. */
export const schedulerHost = (address: string, base: string) => {
  const hostname = parseUrl(address, base)?.hostname.toLowerCase() ?? "";
  return schedulers.find(
    (host) => hostname === host || hostname.endsWith(`.${host}`)
  );
};
export const forgetSkips = () => pruneLasting(start);

interface SkipOptions {
  consent: ConsentKeeper;
  knowledge: FormKnowledge;
  wire: Wire;
}
/** Tell Default which parts of a page its catalog cannot describe. */
export const skipReports = ({ consent, knowledge, wire }: SkipOptions) => {
  const reported = new Set<string>();
  let counts = new Map<string, number>();
  return {
    /** Number equal details in page order. Every scan starts again. */
    detail(kind: SkipKind, name: string) {
      const text = name.slice(0, longestDetail);
      const key = `${kind}\0${text}`;
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return `${text}#${count}`;
    },
    report(kind: SkipKind, detail: string) {
      const key = `${location.pathname}\0${kind}\0${detail}`;
      if (!knowledge.current || reported.has(key)) {
        return;
      }
      reported.add(key);
      const isAllowed = consent.state.analytics;
      const name = start + hashText(key);
      if (isAllowed && Date.now() - Number(readLasting(name)) < day) {
        return;
      }
      wire.beacon(formRoutes.skip, {
        detail,
        kind,
        pageTitle: isAllowed ? pageTitle() : undefined,
        pageUrl: location.origin + location.pathname,
        publicKey: wire.publicKey,
        ts: Date.now(),
      });
      if (isAllowed) {
        pruneLasting(start, day);
        writeLasting(name, String(Date.now()));
      }
    },
    restart() {
      counts = new Map();
    },
  };
};
export type SkipReports = ReturnType<typeof skipReports>;
