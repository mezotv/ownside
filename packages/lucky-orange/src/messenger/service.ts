import { isFields, isText, parseValue } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Context } from "../context.js";

const bucket =
  /https:\/\/storage\.googleapis\.com\/(?<name>lucky-orange-public(?:-uploads)?)\//gu;

/** Pictures are served from the host of their bucket. */
export const fixPictures = (value: Value): Value => {
  if (isText(value)) {
    return value.replaceAll(bucket, "https://$<name>.storage.googleapis.com/");
  }
  if (Array.isArray(value)) {
    return value.map(fixPictures);
  }
  return isFields(value)
    ? Object.fromEntries(
        Object.entries(value).map(([name, item]) => [name, fixPictures(item)])
      )
    : value;
};

/** A reply of the chat service that is not a success. */
export class ServiceError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Lucky Orange answered with ${status}`);
    this.name = "ServiceError";
    this.status = status;
  }
}

/** The JSON service behind chats, forms and audiences. */
export const createService = (
  { hosts, settings, signal }: Context,
  visitorId: string
) => {
  const send = async (path: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    headers.set("X-Lucky-Site-Id", settings.getSiteId());
    headers.set("X-Lucky-Uid", visitorId);
    const response = await fetch(`https://${hosts.api}/${path}`, {
      ...init,
      headers,
      signal,
    });
    const text = await response.text();
    if (!response.ok) {
      throw new ServiceError(response.status);
    }
    return fixPictures(parseValue(text) ?? (text || undefined));
  };
  return {
    get: (path: string) => send(path, {}),
    post: (path: string, body: Fields) =>
      send(path, {
        body: JSON.stringify(body),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      }),
    upload(path: string, files: readonly File[]) {
      const body = new FormData();
      for (const file of files) {
        body.append("file", file);
      }
      return send(path, { body, method: "POST" });
    },
  };
};
export type Service = ReturnType<typeof createService>;
