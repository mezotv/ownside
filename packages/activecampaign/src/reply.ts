import { isText, parseValue, textOf } from "@ownside/core/values";

export interface PrismReply {
  email?: string | undefined;
  services?: string[] | undefined;
  visitorId?: string | undefined;
}

const call =
  /\b(?<name>setVisitorId|setEmail|setWhitelistedServices)\((?<list>[^()]*)\)/gu;

/** Read the setters in a visitor reply. The reply is a script, which never runs. */
export const parseReply = (text: string) => {
  const reply: PrismReply = {};
  for (const { groups } of text.matchAll(call)) {
    const parsed = parseValue(`[${(groups?.list ?? "").replaceAll("'", '"')}]`);
    const value = Array.isArray(parsed) ? parsed[0] : undefined;
    if (groups?.name === "setVisitorId") {
      reply.visitorId = textOf(value);
    } else if (groups?.name === "setEmail") {
      reply.email = textOf(value);
    } else {
      reply.services = Array.isArray(value)
        ? value.filter(isText)
        : (textOf(value) ?? "").split(",");
    }
  }
  return reply;
};
