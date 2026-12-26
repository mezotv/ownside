import { isFields, isText, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Logger } from "./logger.js";

export type HeaderReader = (name: string) => string | null | undefined;

const regionOf = (header: string | null | undefined, logger: Logger) => {
  if (!header) {
    return {};
  }
  const regionId = Math.trunc(Number(header.split(";")[1]));
  if (Number.isNaN(regionId)) {
    logger.warn(`Invalid adobe edge: "${header}"`);
    return {};
  }
  return { regionId };
};

/** The service answers with a list of typed parts, called handles. */
export const createResponse = (
  body: Fields,
  header: HeaderReader,
  logger: Logger
) => ({
  body,
  edge: regionOf(header("x-adobe-edge"), logger),
  payloads(type: string): Fields[] {
    const found: Value[] = listOf(body["handle"])
      .filter(isFields)
      .filter((handle) => handle["type"] === type)
      .flatMap((handle) => handle["payload"]);
    return found.filter(isFields);
  },
});
export type EdgeResponse = ReturnType<typeof createResponse>;

/** Refuse failed or malformed answers and log the notes in good ones. */
export const checkAnswer = (
  status: number,
  text: string,
  parsed: Value,
  logger: Logger
) => {
  const prefix = "The server responded with a";
  const valid = isFields(parsed)
    ? Array.isArray(parsed["handle"])
    : !parsed && status === 204;
  if (status < 200 || status >= 300 || !valid) {
    const shown = parsed ? JSON.stringify(parsed, null, 2) : text;
    const suffix = shown ? `response body:\n${shown}` : "no response body.";
    throw new Error(`${prefix} status code ${status} and ${suffix}`);
  }
  if (isFields(parsed)) {
    for (const warning of listOf(parsed["warnings"])) {
      logger.warn(`${prefix} warning:`, warning);
    }
    for (const error of listOf(parsed["errors"])) {
      logger.error(`${prefix} non-fatal error:`, error);
    }
  }
};

export interface StoredState {
  domain?: string;
  expires?: Date;
  key: string;
  sameSite?: string;
  secure?: boolean;
  value: string;
}
/** Read the cookies that the service asks the page to store. */
export const storedState = (response: EdgeResponse): StoredState[] =>
  response.payloads("state:store").map((item) => {
    const attributes = isFields(item["attrs"]) ? item["attrs"] : {};
    const site = attributes["SameSite"];
    const sameSite = isText(site) ? site.toLowerCase() : undefined;
    return {
      key: String(item["key"]),
      value: String(item["value"]),
      ...(item["maxAge"] !== undefined && {
        expires: new Date(Date.now() + Number(item["maxAge"]) * 1000),
      }),
      ...(sameSite && { sameSite }),
      ...(sameSite === "none" && { secure: true }),
    };
  });
