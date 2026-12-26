import { fieldsOf, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Experience, StepData } from "./experience-types.js";

const titleOf = (id: string) =>
  id
    .split("_")
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join(" ");
/** What every event of an experience carries. */
export const describeExperience = (
  { data, id, locale }: Experience,
  instanceId: string | undefined,
  name: string
): Fields => {
  const { campaignId, tacticId } = data;
  return {
    experienceId: id,
    experienceInstanceId: instanceId,
    experienceName: data.name,
    experienceType: data.type,
    isCoreEvent: true,
    localeId: locale || "default",
    localeName: fieldsOf(data.context).locale_name || "default",
    name: titleOf(name),
    timestamp: Date.now(),
    version: data.version,
    ...(campaignId === null || campaignId === undefined
      ? null
      : { campaignId }),
    ...(tacticId === null || tacticId === undefined ? null : { tacticId }),
  };
};
export const describeStep = ({ data, id }: StepData): Fields => ({
  stepId: id,
  stepName: data.name,
  stepType: data.type,
});

const limit = 1024;
const ellipsis = "…[truncated]";
const encoder = new TextEncoder();
const sizeOf = (text: string) => encoder.encode(text).length;
/** Shorten a text to 1 KB. */
export const shortened = (value: Value) => {
  if (!isText(value) || sizeOf(value) <= limit) {
    return value;
  }
  let size = sizeOf(ellipsis);
  let result = "";
  for (const character of value) {
    size += sizeOf(character);
    if (size > limit) {
      break;
    }
    result += character;
  }
  return `${result}${ellipsis}`;
};

const withoutSlash = (path: string) => path.replace(/\/+$/u, "");
const plainFragment = (fragment: string) => {
  const [route = ""] = fragment.slice(1).split("#");
  // Only fragments such as `#/path` and `#!/path` name a page.
  if (!/^!?\//u.test(route)) {
    return "";
  }
  const path = withoutSlash(route.split("?")[0] ?? "");
  return path === "!" ? "" : path;
};
/** The address of a page without its query and other private parts. */
export const plainAddress = (address: string | undefined) => {
  if (!address || !URL.canParse(address)) {
    return;
  }
  const url = new URL(address);
  url.username = "";
  url.password = "";
  url.search = "";
  url.hash = plainFragment(url.hash);
  url.pathname = url.pathname.replace(/(?<first>.)\/+$/u, "$<first>");
  return url.href;
};
export const isOtherPage = (
  one: string | undefined,
  two: string | undefined
) => {
  const [first, second] = [plainAddress(one), plainAddress(two)];
  return first !== undefined && second !== undefined && first !== second;
};
