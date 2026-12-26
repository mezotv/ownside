import { replyText } from "@ownside/core/request";

const longestReply = 20_000_000;

/**
 * Read the text of an answer, up to a size that no real answer has. It fails like
 * `text()` when the signal of the request aborts.
 */
export const readReply = async (response: Response) => {
  const text = await replyText(response, longestReply);
  if (text === undefined) {
    throw new Error("The answer is too long.");
  }
  return text;
};
