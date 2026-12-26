import { request as send } from "@ownside/core/request";
import { isFields, isNumber, parseFields } from "@ownside/core/values";

import { isFilled } from "./checks.js";
import type { Identity } from "./identity.js";
import type { Log } from "./log.js";
import type { PreparedRequest } from "./request.js";
import { targetVersion } from "./settings.js";
import type { Config } from "./settings.js";
import type { Telemetry } from "./telemetry.js";
import type { DeliveryResponse } from "./types.js";

interface Tools {
  identity: Identity;
  log: Log;
  settings: () => Config;
  signal: AbortSignal;
  telemetry: Telemetry;
}

/** Talk to the delivery API of Target. */
export const createTransport = (tools: Tools) => {
  const { identity, log, settings, signal, telemetry } = tools;
  const addressOf = () => {
    const { clientCode, endpoint, secureOnly, serverDomain } = settings();
    const cluster = identity.cluster();
    const host = isFilled(cluster)
      ? `mboxedge${cluster}.tt.omtrdc.net`
      : serverDomain;
    const query = Object.entries({
      client: clientCode,
      sessionId: identity.sessionId(),
      version: targetVersion,
    })
      .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
      .join("&");
    const scheme = secureOnly || location.protocol === "file:" ? "https:" : "";
    return `${scheme}//${host}${endpoint}?${query}`;
  };
  return {
    /** Send data that must survive the end of the page. */
    async beacon(request: PreparedRequest) {
      if (signal.aborted) {
        return false;
      }
      const url = addressOf();
      const body = JSON.stringify(request);
      const sent = navigator.sendBeacon(url, body);
      if (sent) {
        log.debug("Beacon data sent", url, request);
      } else {
        log.warn("Beacon data sent failed", url, request);
      }
      return await Promise.resolve(sent);
    },
    async deliver(
      request: PreparedRequest,
      patience: number | undefined
    ): Promise<DeliveryResponse> {
      const address = addressOf();
      const { timeout } = settings();
      const limit = AbortSignal.timeout(
        isNumber(patience) && patience >= 0 ? patience : timeout
      );
      log.debug("request", request);
      log.trace({ request });
      const started = performance.now();
      const { status, text } = await send({
        body: JSON.stringify(request),
        credentials: true,
        headers: { "Content-Type": "text/plain" },
        signal: AbortSignal.any([signal, limit]),
        url: address,
      });
      const execution = performance.now() - started;
      if (status === 0) {
        throw new Error(
          limit.aborted ? "Request timed out" : "Network request failed"
        );
      }
      const received = performance.now();
      const answer = parseFields(text);
      const parsing = performance.now() - received;
      if (!answer) {
        throw new Error("Malformed response JSON");
      }
      const { message, status: problem, telemetryServerToken: token } = answer;
      if (isFilled(message) && problem !== undefined) {
        throw new Error(message);
      }
      telemetry.addDelivery({
        address,
        execution,
        parsing,
        request,
        requestId: request.requestId,
        size: new Blob([text]).size,
        token: isFilled(token) ? token : undefined,
      });
      log.debug("response", answer);
      log.trace({ response: answer });
      const delivered = isFields(answer) ? answer : {};
      // SAFETY: The delivery API answers in this form. Readers check each part.
      return {
        ...delivered,
        decisioningMethod: "server-side",
      } as DeliveryResponse;
    },
  };
};
export type Transport = ReturnType<typeof createTransport>;
