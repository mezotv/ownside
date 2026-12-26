import type { Fields, Value } from "@ownside/core/values";
import { isFields, isText } from "@ownside/core/values";

import { isBlank } from "./text.js";

const shared = [
  "countryCode",
  "countryName",
  "stateCode",
  "stateName",
  "city",
  "street",
  "continent",
  "postalCode",
  "regionName",
  "timeZone",
  "latitude",
  "longitude",
];
const userFields = new Set([
  ...shared,
  "globalId",
  "gender",
  "firstName",
  "lastName",
  "signUpDate",
  "title",
  "role",
  "subscriptionId",
  "phone",
  "accountId",
  "firstVisitDate",
  "score",
  "userHash",
  "sfdcContactId",
]);
const accountFields = new Set([
  ...shared,
  "id",
  "name",
  "trackedSubscriptionId",
  "industry",
  "numberOfEmployees",
  "sicCode",
  "website",
  "naicsCode",
  "plan",
  "sfdcId",
  "parentGroupId",
]);
const splitFields = (known: ReadonlySet<string>, values: Fields): Fields => {
  const entries = Object.entries(values);
  return {
    ...Object.fromEntries(entries.filter(([name]) => known.has(name))),
    customAttributes: Object.fromEntries(
      entries.filter(([name]) => !known.has(name))
    ),
  };
};
/** Write a user in the form that PX expects, with its own fields apart. */
export const userOf = ({ email, id, ...rest }: Fields, account?: Value) => {
  const user: Fields = {};
  if (id) {
    user.ide = String(id);
  }
  if (!isBlank(email)) {
    user.usem = email;
  }
  const fields = { ...user, ...splitFields(userFields, rest) };
  return isFields(account) && account.id
    ? { ...fields, accountId: account.id }
    : fields;
};
export const accountOf = (account: Fields) =>
  splitFields(accountFields, account);

const longest = 1024;
/** Cut long texts and nested values in the properties of a custom event. */
export const shortened = (properties: Fields): Fields =>
  Object.fromEntries(
    Object.entries(properties).map(([name, value]) => {
      if (isText(value)) {
        return [name, value.slice(0, longest)];
      }
      const nested =
        isFields(value) || Array.isArray(value) ? JSON.stringify(value) : "";
      return [name, nested.length > longest ? nested.slice(0, longest) : value];
    })
  );
