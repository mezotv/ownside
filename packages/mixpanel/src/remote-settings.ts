import { isFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { encodeQuery } from "./encoding.js";
import type { Logger } from "./logger.js";
import { defaults, libraryVersion } from "./options.js";

const timeLimit = 500;
/** Read the settings of a project. Undefined means that they are not available. */
export const fetchSettings = async (
  {
    endpoint,
    logger,
    token,
  }: Record<"endpoint" | "token", string> & {
    logger: Logger;
  },
  signal: AbortSignal
): Promise<Fields | undefined> => {
  const query = encodeQuery({
    $lib_version: libraryVersion,
    mp_lib: "web",
    sdk_config: "1",
  });
  try {
    const response = await fetch(`${endpoint}?${query}`, {
      headers: { Authorization: `Basic ${btoa(`${token}:`)}` },
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeLimit)]),
    });
    if (!response.ok) {
      logger.critical("Network response was not ok");
      return;
    }
    const reply: Value = await response.json();
    const settings = isFields(reply) ? reply.sdk_config : undefined;
    const config = isFields(settings) ? settings.config : undefined;
    if (!isFields(config)) {
      return;
    }
    const known = defaults();
    const entries = Object.entries(config).filter(([name]) =>
      Object.hasOwn(known, name)
    );
    if (entries.length === 0) {
      logger.critical("No valid config keys found in remote settings.");
      return;
    }
    return Object.fromEntries(entries);
  } catch (error) {
    logger.critical("Failed to fetch remote settings", String(error));
  }
};
