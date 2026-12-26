import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isPresent, textOf } from "@ownside/core/values";

import type { PxArgument } from "./arguments.js";
import { callbackOf, isRecord } from "./arguments.js";
import { isBlank } from "./text.js";

/** Read a Segment facade, whose values are behind methods. */
const reader =
  (source: PxArgument) =>
  (name: string): Value => {
    const method = isRecord(source) ? callbackOf(source, name) : undefined;
    if (!method) {
      return;
    }
    // SAFETY: The facade returns data for each of its named methods.
    return (method as () => Value).call(source);
  };
/** PX sends these fields in this order. */
const inOrder = (entries: [string, Value][]): Fields =>
  Object.fromEntries(entries);
const isSegment = (context: PxArgument) =>
  isRecord(context) && context.name === "aptrinsic-segment";

export interface SegmentIdentity {
  account?: Fields;
  /** Group calls wait until PX knows the user. */
  isGroup: boolean;
  user?: Fields;
}
/** Read the user and the account of a call that Segment made. */
export const segmentIdentity = (
  user: PxArgument,
  account: PxArgument,
  context: PxArgument
): SegmentIdentity | undefined => {
  if (!isSegment(context)) {
    return;
  }
  const major = Number(
    (textOf(isRecord(context) ? context.version : "") ?? "").split(".", 1)[0]
  );
  const readUser = reader(user);
  const readAccount = reader(account);
  const isGroup = !isBlank(readAccount("anonymousId"));
  if (Number.isNaN(major) || major < 1) {
    return { isGroup };
  }
  const traits = fieldsOf(readUser("traits"));
  const address = readUser("address");
  const gender = textOf(readUser("gender"));
  const mapped: Fields = {
    ...traits,
    ...inOrder([
      ["id", readUser("userId")],
      ["email", readUser("email")],
      ["title", traits.title],
      ["firstName", readUser("firstName")],
      ["lastName", readUser("lastName")],
      ["gender", gender?.toUpperCase()],
      ["phone", readUser("phone")],
      ["accountId", readAccount("groupId")],
    ]),
  };
  if (isPresent(address)) {
    const { city, country, postalCode, state, street } = fieldsOf(address);
    Object.assign(
      mapped,
      inOrder([
        ["street", street],
        ["countryCode", country],
        ["stateCode", state],
        ["city", city],
        ["postalCode", postalCode],
      ])
    );
  }
  if (isPresent(traits.company)) {
    const company = fieldsOf(traits.company);
    Object.assign(
      mapped,
      inOrder([
        ["organization", company.name],
        ["organizationIndustry", company.industry],
        [
          "organizationEmployees",
          isPresent(company.employee_count)
            ? String(company.employee_count)
            : company.employee_count,
        ],
      ])
    );
  }
  const id = readAccount("groupId");
  if (!id) {
    return { isGroup, user: mapped };
  }
  const facts = fieldsOf(readAccount("traits"));
  return {
    account: {
      ...facts,
      ...inOrder([
        ["id", id],
        ["street", readAccount("street")],
        ["city", readAccount("city")],
        ["countryCode", readAccount("country")],
        ["postalCode", readAccount("zip")],
        ["numberOfEmployees", Math.trunc(Number(facts.employees))],
      ]),
    },
    isGroup,
    user: mapped,
  };
};
