import { request } from "@ownside/core/request";
import { parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { longestReply, second, serverOf, webhook } from "./wire.js";

interface Access {
  /** Headers that only the endpoints of the chatbot get. */
  botHeaders: () => Record<string, string>;
  region: () => string;
  /** Ends the calls of one conversation, or all calls of the widget. */
  signal: (lasting: boolean) => AbortSignal;
  token: () => string | undefined;
}
interface Call {
  /** The token of a conversation that is already over. */
  access?: string | undefined;
  body?: Fields;
  bot?: boolean;
  /** Finish even when the conversation ends. */
  lasting?: boolean;
  method?: "GET" | "POST" | "PUT";
  timeout?: number;
}
export interface Answer {
  data: Fields;
  ok: boolean;
  status: number;
  text: string;
}

const patience = 60 * second;

/** Calls to the chat server of the account. A failed call resolves with `ok: false`. */
export const createApi = ({ botHeaders, region, signal, token }: Access) => {
  const call = async (
    path: string,
    {
      access = token(),
      body,
      bot = false,
      lasting = false,
      method = "GET",
      timeout = patience,
    }: Call = {}
  ): Promise<Answer> => {
    const { status, text } = await request({
      ...(body && { body: JSON.stringify(body) }),
      headers: {
        ...(access && { Authorization: `Bearer ${access}` }),
        ...(body && { "Content-Type": "application/json" }),
        ...(bot && botHeaders()),
      },
      longest: longestReply,
      method,
      signal: AbortSignal.any([signal(lasting), AbortSignal.timeout(timeout)]),
      // The webhook of the channel has a host of its own. No other one gets the token.
      url: path.startsWith(`${webhook}/`)
        ? path
        : `${serverOf(region())}${path}`,
    });
    return {
      data: parseFields(text) ?? {},
      ok: status >= 200 && status < 300,
      status,
      text,
    };
  };
  return {
    address: (path: string) => `${serverOf(region())}${path}`,
    get: (path: string, options: Pick<Call, "bot"> = {}) => call(path, options),
    post: (
      path: string,
      body?: Fields,
      options: Omit<Call, "body" | "method"> = {}
    ) => call(path, { ...options, ...(body && { body }), method: "POST" }),
    put: (path: string, body: Fields) =>
      call(path, { body, lasting: true, method: "PUT" }),
  };
};
export type Api = ReturnType<typeof createApi>;
