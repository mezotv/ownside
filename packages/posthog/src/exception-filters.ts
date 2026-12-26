import { matchesOperator } from "./property-match.js";
import type { ExceptionItem } from "./thrown.js";
import { listOf, recordOf, textOf } from "./values.js";
import type { Value } from "./values.js";

const maskedAddress = "webkit-masked-url:";
const extensionAddresses = [
  "chrome-extension://",
  "moz-extension://",
  "safari-extension:",
  "safari-web-extension:",
  maskedAddress,
];
/** Names that iOS browsers add to every page. */
const injected = ["__firefox__", "__gCrWeb"];

const framesOf = ({ stacktrace }: ExceptionItem) => stacktrace?.frames ?? [];
const isExtensionReply = ({ type, value }: ExceptionItem) =>
  type === "NoResponse" ||
  value === "No response from target" ||
  value.includes("isolatedAPI.contexts.topHostname");
const isFromExtension = (list: readonly ExceptionItem[]) => {
  const frames = list.flatMap(framesOf);
  const files = frames
    .map(({ filename }) => filename ?? "")
    .filter((file) =>
      extensionAddresses.some((start) => file.startsWith(start))
    );
  if (files.length === 0) {
    return false;
  }
  // Safari also masks the address of some page scripts.
  if (files.some((file) => !file.startsWith(maskedAddress))) {
    return true;
  }
  return (
    list.some(isExtensionReply) &&
    !frames.some(
      ({ filename, in_app: isPage }) =>
        isPage && !filename?.startsWith(maskedAddress)
    )
  );
};
const isInjected = (list: readonly ExceptionItem[]) =>
  list.some(({ value }) => injected.some((name) => value.includes(name)));

/** Apply the rules that a project set up for errors it does not want. */
const isSuppressed = (list: readonly ExceptionItem[], rules: Value) => {
  const given = new Map([
    ["$exception_types", list.map(({ type }) => type).filter(Boolean)],
    ["$exception_values", list.map(({ value }) => value).filter(Boolean)],
  ]);
  return listOf(rules)
    .map(recordOf)
    .some(({ type, values }) => {
      const results = listOf(values)
        .map(recordOf)
        .map(({ key, operator, value }) =>
          matchesOperator(
            textOf(operator) ?? "",
            value,
            given.get(textOf(key) ?? "")
          )
        );
      return type === "OR" ? results.some(Boolean) : results.every(Boolean);
    });
};

/** Say why an error must not be reported, or return undefined. */
export const dropReason = (
  list: readonly ExceptionItem[],
  { extensions, rules }: { extensions: boolean; rules: Value }
) => {
  if (list.length === 0) {
    return;
  }
  if (isSuppressed(list, rules)) {
    return "matched a suppression rule";
  }
  if (extensions) {
    return;
  }
  if (isFromExtension(list)) {
    return "thrown by a browser extension";
  }
  return isInjected(list) ? "thrown by an injected browser script" : undefined;
};
