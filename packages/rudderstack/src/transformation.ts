import { isTransient } from "./delivery.js";
import type { Active } from "./destinations.js";
import { memoryEngine } from "./engines.js";
import type { Requests } from "./http.js";
import { errorOf } from "./logger.js";
import type { ErrorReport, Logger } from "./logger.js";
import { RetryQueue } from "./retry-queue.js";
import type { Attempt, Done } from "./retry-queue.js";
import { fieldsOf, hasFields, serializeEvent } from "./values.js";
import type { Fields, Value } from "./values.js";

const context = "DeviceModeTransformationPlugin";
const untransformed = "Sending untransformed event";
const dropped = "Dropping the event";

export interface TransformationSetup {
  authToken: () => string | null;
  dataPlaneUrl: string;
  deliver: (event: Fields, destination: Active) => void;
  /** Destinations whose integration is ready. */
  destinations: readonly Active[];
  logger: Logger;
  report: ErrorReport;
  requests: Requests;
  signal: AbortSignal;
  writeKey: string;
}

const idOf = ({ id, originalId }: Active) => originalId ?? id;

/** Let the servers of RudderStack change events before an integration sees them. */
export const createTransformation = (setup: TransformationSetup) => {
  const { deliver, logger, report } = setup;

  /** The payload for one destination after a complete answer. */
  const accepted = (
    text: string,
    event: Fields,
    { displayName, propagateEventsUntransformedOnError: propagates }: Active,
    id: string
  ) => {
    const { transformedBatch } = fieldsOf(JSON.parse(text));
    const batch = (Array.isArray(transformedBatch) ? transformedBatch : [])
      .map((item) => fieldsOf(item))
      .find((item) => item.id === id);
    let reported = false;
    return (Array.isArray(batch?.payload) ? batch.payload : []).flatMap(
      (item) => {
        const { event: changed, status } = fieldsOf(item);
        if (status === "200") {
          return [fieldsOf(changed)];
        }
        if (!reported) {
          reported = true;
          const reason =
            status === "410" ? "Transformation is not available" : "Unknown";
          logger[propagates ? "warn" : "error"](
            `${context}:: Event transformation unsuccessful for destination "${displayName}" with id "${id}". Reason: ${reason}. ${propagates ? untransformed : dropped}.`
          );
        }
        return propagates ? [event] : [];
      }
    );
  };
  const resultFor = (
    status: number,
    text: string,
    event: Fields,
    destination: Active
  ) => {
    const id = idOf(destination);
    if (status === 200) {
      return accepted(text, event, destination, id);
    }
    if (status === 404) {
      logger.warn(
        `${context}:: Transformation server access is denied. The configuration data seems to be out of sync. Sending untransformed event to the destination.`
      );
      return [event];
    }
    const propagates = destination.propagateEventsUntransformedOnError;
    logger[propagates ? "warn" : "error"](
      `${context}:: [Destination: ${destination.displayName} with id "${id}"].Transformation request failed with status: ${status || undefined}. Retries exhausted. ${propagates ? untransformed : dropped}.`
    );
    return propagates ? [event] : [];
  };

  const finish = (ids: Value, status: number, text: string, event: Fields) => {
    const wanted = Array.isArray(ids) ? ids : [];
    for (const destination of setup.destinations) {
      if (wanted.includes(idOf(destination))) {
        try {
          for (const item of resultFor(status, text, event, destination)) {
            if (hasFields(item)) {
              deliver(item, destination);
            }
          }
        } catch (error) {
          report(
            context,
            `Transformation failed for destination "${destination.displayName}" with id "${destination.id}"`,
            errorOf(error)
          );
        }
      }
    }
  };

  const send = async (item: Value, done: Done, attempt: Attempt) => {
    const { destinationIds, event, token } = fieldsOf(item);
    const reply = await setup.requests.send(`${setup.dataPlaneUrl}/transform`, {
      body: serializeEvent({
        batch: [{ destinationIds, event, orderNo: Date.now() }],
        metadata: { "Custom-Authorization": token },
      }),
      method: "POST",
    });
    if (setup.signal.aborted) {
      return;
    }
    const isLast = attempt.retryAttemptNumber === attempt.maxRetryAttempts;
    if (reply.error && isTransient(reply.status) && !isLast) {
      done({});
      return;
    }
    finish(destinationIds, reply.status, reply.text, fieldsOf(event));
    done();
  };
  const queue = new RetryQueue({
    engine: memoryEngine(),
    logger,
    name: `rudder_dmt_${setup.writeKey}`,
    options: { backoffFactor: 2, maxAttempts: 3, minRetryDelay: 500 },
    process: send,
    report,
    signal: setup.signal,
  });

  return {
    add(event: Fields, destinations: Active[]) {
      queue.add({
        destinationIds: [...new Set(destinations.map((item) => idOf(item)))],
        event,
        token: setup.authToken(),
      });
    },
    start: () => queue.start(),
  };
};
