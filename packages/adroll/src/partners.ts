import { isFields } from "@ownside/core/values";

import type { Permission } from "./types.js";

type Decision = Permission | undefined;
/** The name of 33Across in a decision. AdRoll's own list of partners has none for it. */
const idPartner = "33across";
/** The name that 33Across's ID has in `adroll_tpc`. */
const idName = "lx3";

/** Whether a decision allows one partner. A partner that it does not name is refused. */
export const allowsPartner = (decision: Decision, partner: string) =>
  isFields(decision) ? decision[partner] === true : decision === true;

/**
 * Whether the visitor may be matched with a partner. Decisions do not name variants of
 * a code, such as "b_s", so these follow the partner before the underscore.
 */
export const allowsMatch = (decision: Decision, code: string) => {
  const isNamed = isFields(decision) && Object.hasOwn(decision, code);
  return allowsPartner(decision, isNamed ? code : (code.split("_")[0] ?? code));
};

/** The partner code of a match address such as `https://d.adroll.com/cm/g/out`. */
export const matchCodeOf = (address: string) => {
  if (!URL.canParse(address, location.href)) {
    return;
  }
  const { hostname, pathname } = new URL(address, location.href);
  return hostname.endsWith("d.adroll.com")
    ? /^\/cm\/(?<code>[^/]+)/u.exec(pathname)?.groups?.code
    : undefined;
};

/** Whether a decision about individual partners leaves out 33Across. */
export const refusesIdPartner = (decision: Decision) =>
  isFields(decision) && !allowsPartner(decision, idPartner);
export const isIdOfPartner = (name: string) => name === idName;
export const holdsIdOfPartner = (stored: string | undefined) =>
  stored?.startsWith(`${idName}=`) === true;
