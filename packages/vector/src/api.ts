import { quietly } from "@ownside/core/async";

import { parseObject, text } from "./json.js";
import type { JsonObject } from "./json.js";

const base = "https://api.vector.co";
/** Vector's account for the 5x5 identity graph. It is the same on every site. */
const graph =
  "b910e4cfe0d26c8f65884d90d71e4eb6628b4c8f3747dbae6c22ea24efcb8d5e";

export interface VisitorConsent extends JsonObject {
  action: "revoked";
  scope: "global";
}

const pixel = (id: string) => `/pixel/${encodeURIComponent(id)}`;
const person = (id: string, visitor: string) =>
  `${pixel(id)}/visitor/${encodeURIComponent(visitor)}`;

/** Vector's HTTP endpoints. A failed request rejects with the server's message. */
export const vectorApi = (signal: AbortSignal) => {
  const pending = new Set<Promise<Response>>();
  const track = (response: Promise<Response>) => {
    pending.add(response);
    const forget = async () => {
      await quietly(response);
      pending.delete(response);
    };
    forget();
    return response;
  };
  const call = async (method: string, path: string, body?: JsonObject) => {
    signal.throwIfAborted();
    const response = await track(
      fetch(`${base}${path}`, {
        body: body ? JSON.stringify(body) : null,
        headers: {
          "Content-Type": "application/json",
          "X-Request-URL": location.href,
        },
        method,
        signal,
      })
    );
    const reply = parseObject(await response.text());
    signal.throwIfAborted();
    if (!response.ok) {
      throw new Error(text(reply.message) ?? "Vector rejected the request");
    }
    return reply;
  };
  return {
    activity: (id: string, body: JsonObject) =>
      call("POST", `${pixel(id)}/visitor-activity`, body),
    announceResolution: (id: string) =>
      call("POST", "/pixel/li", {
        domain: location.hostname.split(".").slice(-2).join("."),
        pixelId: id,
      }),
    company: (id: string, visitor: string, body: JsonObject) =>
      call("POST", `${person(id, visitor)}/ip-company-lookup`, body),
    consent: (id: string, visitor: string, body: VisitorConsent) =>
      call("PUT", `${person(id, visitor)}/consent`, body),
    createVisitor: (id: string, body: JsonObject) =>
      call("POST", `${pixel(id)}/visitor`, body),
    createVisitorVisit: (id: string, body: JsonObject) =>
      call("POST", `${pixel(id)}/new-visitor`, body),
    enrich: (id: string, visitor: string, body: JsonObject) =>
      call("POST", `${person(id, visitor)}/cerebro`, body),
    hubspotToken: (id: string, visitor: string, hubspotutk: string) =>
      call("POST", `${person(id, visitor)}/utk-refresh`, { hubspotutk }),
    ipInfo: () => call("GET", "/pixel/ip-info"),
    settings: (id: string) => call("GET", `${pixel(id)}/settings`),
    async settled() {
      await Promise.allSettled(pending);
    },
    syncGraph(id: string, visitor: string) {
      const visit = `${encodeURIComponent(id)}|${encodeURIComponent(visitor)}`;
      track(
        fetch(`${base}/pixel/phoenix/5x5/cs?pid=${graph}&puid=${visit}`, {
          credentials: "omit",
          keepalive: true,
          mode: "no-cors",
          signal,
        })
      );
    },
    updateVisitor: (id: string, visitor: string, body: JsonObject) =>
      call("PUT", person(id, visitor), body),
  };
};
export type VectorApi = ReturnType<typeof vectorApi>;
