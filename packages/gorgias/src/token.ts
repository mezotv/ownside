import { parseFields, textOf } from "@ownside/core/values";

/** Read the conversation in a session token. The service checks the signature. */
export const conversationIn = (token: string) => {
  const body = token.split(".")[1] ?? "";
  try {
    const text = atob(body.replaceAll("-", "+").replaceAll("_", "/"));
    return textOf(parseFields(text)?.conversationId) ?? "";
  } catch {
    return "";
  }
};
