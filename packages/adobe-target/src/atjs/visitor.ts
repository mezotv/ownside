import { isCallable } from "@ownside/core/callable";
import { fieldsOf, isFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { isFilled, present } from "./checks.js";
import type { Log } from "./log.js";
import type { Config } from "./settings.js";
import type { TargetHost, TargetVisitor } from "./types.js";
import { within } from "./waiting.js";

const states = new Map<Value, string>([
  [0, "unknown"],
  [1, "authenticated"],
  [2, "logged_out"],
]);
const describeIds = (ids: Fields, type: "DS" | "NS") =>
  Object.entries(ids).flatMap(([integrationCode, value]) => {
    const { authState, id, primary } = fieldsOf(value);
    if (!present(id) && !present(authState)) {
      return [];
    }
    return [
      {
        ...(isFilled(id) && { id }),
        ...(isFilled(integrationCode) && { integrationCode }),
        ...(present(authState) && {
          authenticatedState: states.get(authState) ?? "unknown",
        }),
        type,
        ...(primary ? { primary: true } : undefined),
      },
    ];
  });

/** Read the visitor that Adobe's ID service knows, if the page has the service. */
export const createVisitorLink = (
  host: TargetHost,
  settings: () => Config,
  log: Log,
  signal: AbortSignal
) => {
  const visitor = (): TargetVisitor | undefined => {
    const { imsOrgId, supplementalDataIdParamTimeout } = settings();
    if (!isFilled(imsOrgId) || !isCallable(host.Visitor?.getInstance)) {
      return;
    }
    const found = host.Visitor.getInstance(imsOrgId, {
      sdidParamExpiry: supplementalDataIdParamTimeout,
    });
    return found && isCallable(found.isAllowed) && found.isAllowed()
      ? found
      : undefined;
  };
  const ask = (done: (values: Fields) => void) => {
    const found = visitor();
    if (!isCallable(found?.getVisitorValues)) {
      done({});
      return;
    }
    const fields = ["MCMID", "MCAAMB", "MCAAMLH"];
    found.getVisitorValues(
      done,
      settings().optoutEnabled ? [...fields, "MCOPTOUT"] : fields
    );
  };
  return {
    customerIds() {
      const found = visitor();
      const ids = isCallable(found?.getCustomerIDs)
        ? found.getCustomerIDs(true)
        : undefined;
      if (!isFields(ids)) {
        return [];
      }
      const { dataSources, nameSpaces } = ids;
      return nameSpaces || dataSources
        ? [
            ...describeIds(fieldsOf(nameSpaces), "NS"),
            ...describeIds(fieldsOf(dataSources), "DS"),
          ]
        : describeIds(ids, "DS");
    },
    supplementalDataId(consumer: string) {
      const found = visitor();
      return isCallable(found?.getSupplementalDataID)
        ? found.getSupplementalDataID(consumer)
        : undefined;
    },
    trackingServers() {
      const { trackingServer, trackingServerSecure } = visitor() ?? {};
      return { trackingServer, trackingServerSecure };
    },
    /** Wait for the service, but let the offers go on without it. */
    async values(): Promise<Fields> {
      const { promise, resolve } = Promise.withResolvers<Fields>();
      ask(resolve);
      try {
        return await within(
          signal,
          settings().visitorApiTimeout,
          "Visitor API requests timed out",
          promise
        );
      } catch (error) {
        log.debug("Visitor API requests error", String(error));
        return {};
      }
    },
    /** Use only what the service answers at once. */
    valuesNow() {
      let values: Fields = {};
      ask((found) => {
        values = found;
      });
      return values;
    },
  };
};
export type VisitorLink = ReturnType<typeof createVisitorLink>;
