import type { createReporter } from "./errors.js";
import type { Requests } from "./http.js";
import { errorOf } from "./logger.js";
import type { Logger } from "./logger.js";
import type { RudderStackLoadOptions } from "./options.js";
import { configAddress, parseSource } from "./settings.js";
import type { Source } from "./settings.js";
import { isCallable, isPresent, isText } from "./values.js";
import type { Fields, Value } from "./values.js";

const context = "ConfigManager";
const failed = "Failed to fetch the source config";
const unreadable = "Unable to process/parse source configuration response";

interface SourceSetup {
  getSourceConfig: RudderStackLoadOptions["getSourceConfig"];
  logger: Logger;
  options: Fields;
  report: ReturnType<typeof createReporter>["report"];
  requests: Requests;
  writeKey: string;
}

const readResponse = async ({
  getSourceConfig,
  logger,
  options,
  report,
  requests,
  writeKey,
}: SourceSetup): Promise<Value> => {
  if (!getSourceConfig) {
    const reply = await requests.send(
      configAddress(options.configUrl, writeKey, logger)
    );
    if (reply.error) {
      report(context, failed, reply.error);
      return null;
    }
    return reply.text;
  }
  if (!isCallable(getSourceConfig)) {
    logger.error(
      `${context}:: The "getSourceConfig" load API option must be a function that returns valid source configuration data.`
    );
    return null;
  }
  try {
    const value = await getSourceConfig();
    if (!isPresent(value)) {
      report(context, "", new Error(failed));
    }
    return value;
  } catch (error) {
    report(context, "SourceConfig", errorOf(error));
    return null;
  }
};

/** Get the account settings and check them. */
export const readSource = async (
  setup: SourceSetup
): Promise<Source | undefined> => {
  const value = await readResponse(setup);
  if (!isPresent(value)) {
    return undefined;
  }
  try {
    const source = parseSource(isText(value) ? JSON.parse(value) : value);
    if (source === null) {
      setup.logger.error(
        "The source is disabled. Please enable the source in the dashboard to send events."
      );
      return undefined;
    }
    if (!source) {
      setup.report(context, "", new Error(unreadable));
    }
    return source;
  } catch (error) {
    setup.report(context, unreadable, errorOf(error));
  }
};

/** A content blocker also stops this harmless address. */
export const isBlocked = async (
  requests: Requests,
  options: Fields,
  writeKey: string,
  quiet: Logger
) => {
  const { origin, pathname } = new URL(
    configAddress(options.configUrl, writeKey, quiet)
  );
  const address = `${origin}${pathname}?view=ad`;
  const reply = await requests.send(address, { method: "HEAD" });
  return reply.error !== undefined || reply.url !== address;
};
