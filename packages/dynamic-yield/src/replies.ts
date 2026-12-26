import { replyText } from "@ownside/core/request";
import { parseValue } from "@ownside/core/values";

const longestReply = 10_000_000;

/** Read the text of an answer, up to a size that no real answer has. */
export const readReply = async (response: Response, signal: AbortSignal) => {
  const text = await replyText(response, longestReply, signal);
  if (text === undefined) {
    throw new Error("The answer is too long or arrived too late.");
  }
  return text;
};
/** Read an answer that holds JSON. */
export const readJson = async (response: Response, signal: AbortSignal) => {
  const value = parseValue(await readReply(response, signal));
  if (value === undefined) {
    throw new Error("The answer is not JSON.");
  }
  return value;
};
