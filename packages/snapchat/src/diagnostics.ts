import { readCookie } from "@ownside/core/cookies";
import { whenParsed } from "@ownside/core/page";
import { compact } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Identity } from "./identity.js";
import type { Registry } from "./settings.js";

const blockedCookie = "_sc_cspv";
const longestStack = 12;

/** Snap's own names for the problems that this package can meet. */
export type Problem =
  | "CLCSP"
  | "CLJ"
  | "CLTO"
  | "CM"
  | "CSP"
  | "DOM_ACCESS"
  | "GWCSP"
  | "HPXHRR"
  | "NCIDV"
  | "NPMU"
  | "SHI"
  | "SHIU"
  | "SHPFY"
  | "SHT"
  | "SHTA"
  | "STHA"
  | "STRQA"
  | "TPCID"
  | "TPFA";
export type Report = (problem: Problem, cause?: Error | string) => void;

/** The calls that led to an error, without the line that repeats its message. */
const callsOf = ({ message, stack = "" }: Error) => {
  const lines = stack.trim().split("\n");
  const [first = ""] = lines;
  const isHeading =
    (message !== "" && first.includes(message)) ||
    first.trim().toLowerCase() === "error";
  return lines.slice(isHeading ? 1 : 0).slice(0, longestStack);
};

interface Parts {
  add: (fields: Fields) => void;
  audience: (feature: string) => string[];
  registry: Registry;
}
/** Report the first problem of each kind, as soon as the settings of a pixel allow it. */
export const diagnostics = ({ add, audience, registry }: Parts): Report => {
  const seen = new Set<Problem>();
  return (problem, cause = "") => {
    // Shopify's integration reports several errors of its own under one name.
    if (seen.has(problem) && problem !== "SHPFY") {
      return;
    }
    seen.add(problem);
    const error = cause instanceof Error ? cause : new Error(cause);
    const stack = callsOf(error).join("\n");
    // Snap repeats what it knows whenever the settings of one more pixel arrive.
    registry.arrived.subscribe(() => {
      if (registry.using("ERR").length > 0) {
        add({
          log: compact({
            message: error.message,
            name: problem,
            pids: audience("ERR"),
            stack,
          }),
        });
      }
    });
  };
};

/** Fails when the outer page has another origin. */
const outerDocument = () => window.top?.document;
const hostOf = (address: string) => {
  const url = URL.parse(address);
  return url?.protocol === "https:" ? url.hostname : "";
};
const isSnap = (host: string) =>
  host === "sc-static.net" || /(?:^|\.)snapchat\.com$/u.test(host);

/** Report requests that a content security policy blocks, and pages that cannot read their parent. */
export const observeLimits = (
  signal: AbortSignal,
  identity: Identity,
  registry: Registry,
  report: Report
) =>
  whenParsed(signal, () => {
    const blocked = readCookie(blockedCookie);
    document.addEventListener(
      "securitypolicyviolation",
      ({ blockedURI, disposition, effectiveDirective }) => {
        const host = hostOf(blockedURI);
        if (isSnap(host)) {
          // Snap itself is out of reach here, so the next page reports this.
          identity.setCookie(blockedCookie, blockedURI);
        } else if (
          [...registry.settings.values()].some(
            ({ gateway }) => gateway?.host.toLowerCase() === host
          )
        ) {
          report("GWCSP", `${disposition} ${effectiveDirective} ${blockedURI}`);
        }
        if (registry.pixels.size > 0) {
          report("CLCSP");
        }
      },
      { signal }
    );
    if (blocked) {
      identity.setCookie(blockedCookie, null);
      report("CSP", blocked);
    }
    try {
      outerDocument();
    } catch (error) {
      report("DOM_ACCESS", error instanceof Error ? error : undefined);
    }
  });
