import type { Fields } from "@ownside/core/values";

import type { Runtime } from "./runtime.js";

const database = { key: "alloyConfig", name: "alloyPushNotifications" };
const table = "config";

const answered = <Result>(request: IDBRequest<Result>) => {
  const { promise, reject, resolve } = Promise.withResolvers<Result>();
  request.addEventListener("success", () => resolve(request.result));
  request.addEventListener("error", () => reject(request.error));
  return promise;
};

/** Leave settings for Adobe's service worker, which handles the messages. */
export const sharePushSettings = async (
  values: Fields,
  { logger, signal }: Pick<Runtime, "logger" | "signal">
) => {
  if (signal.aborted) {
    return;
  }
  try {
    const opening = indexedDB.open(database.name, 1);
    opening.addEventListener("upgradeneeded", () => {
      if (!opening.result.objectStoreNames.contains(table)) {
        opening.result.createObjectStore(table, { keyPath: "id" });
      }
    });
    const opened = await answered(opening);
    try {
      const current: Fields | undefined = await answered(
        opened.transaction(table).objectStore(table).get(database.key)
      );
      // A write that started before consent ended runs before the deletion.
      if (signal.aborted) {
        return;
      }
      const next = {
        ...current,
        ...values,
        id: database.key,
        timestamp: Date.now(),
      };
      await answered(
        opened.transaction(table, "readwrite").objectStore(table).put(next)
      );
      logger.info("Successfully saved web SDK config to IndexedDB", next);
    } finally {
      opened.close();
    }
  } catch (error) {
    logger.error("Failed to save config to IndexedDB", String(error));
  }
};

/** Delete those settings, because they hold the visitor's ID. */
export const forgetPushSettings = async () => {
  try {
    const opening = indexedDB.open(database.name);
    // Without this, the check itself would leave an empty database behind.
    opening.addEventListener("upgradeneeded", () =>
      opening.transaction?.abort()
    );
    const opened = await answered(opening);
    try {
      await answered(
        opened
          .transaction(table, "readwrite")
          .objectStore(table)
          .delete(database.key)
      );
    } finally {
      opened.close();
    }
  } catch {
    // Nothing was stored, or the browser denies access to storage.
  }
};
