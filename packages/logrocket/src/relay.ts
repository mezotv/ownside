import { itemsOf, member, stringOf } from "./items.js";
import type { Item } from "./items.js";

/** The page gets these texts from `sessionURL`, so they stay as LogRocket writes them. */
const quotaMessages = new Map([
  ["APP_QUOTA_EXCEEDED", "App quota exceeded."],
  ["QUOTA_EXCEEDED", "Session quota exceeded. Please upgrade your plan."],
  ["USER_QUOTA_EXCEEDED", "User quota exceeded. Please upgrade your plan."],
]);
export const quotaMessage = quotaMessages.get("QUOTA_EXCEEDED") ?? "";

export interface RelayMessage {
  data: Item;
  /** Text that explains an exceeded quota. */
  quota?: string | undefined;
  type: string;
}
/** Split the server's instructions into settings and lists of triggers. */
export const readRelay = (messages: readonly Item[]) => {
  const known = messages.flatMap((message): RelayMessage[] => {
    const type = stringOf(member(message, "type"));
    return type === undefined
      ? []
      : [{ data: itemsOf(message).data, quota: quotaMessages.get(type), type }];
  });
  const listed = (kind: string) =>
    known
      .filter(({ type }) => type.startsWith(`${kind}|`))
      .map(({ data }) => data);
  return {
    conditions: listed("RECORDING_CONDITIONS"),
    filters: listed("FILTERS"),
    guides: listed("GUIDES"),
    messages: known,
  };
};
