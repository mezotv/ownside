import { isCallable } from "@ownside/core/callable";
import { isNumber } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { isWord, listIn, present } from "./checks.js";
import type { Log } from "./log.js";
import type { DataProvider, TargetHost } from "./types.js";
import { within } from "./waiting.js";

const patience = 2000;
const isUsable = ({ name, provider, timeout, version }: DataProvider) =>
  isWord(name) &&
  name !== "" &&
  isWord(version) &&
  version !== "" &&
  (!present(timeout) || isNumber(timeout)) &&
  isCallable(provider);

/** Collect parameters from the services that the page lists in its settings. */
export const createProviders = (
  host: TargetHost,
  log: Log,
  signal: AbortSignal
) => {
  let latest: Fields = {};
  const ask = async ({ name, provider, timeout, version }: DataProvider) => {
    const { promise, reject, resolve } = Promise.withResolvers<
      Fields | undefined
    >();
    try {
      const finish: Parameters<typeof provider>[0] = (problem, params) => {
        if (present(problem)) {
          reject(problem instanceof Error ? problem : new Error(problem));
        } else {
          resolve(params);
        }
      };
      provider(finish);
      const params = await within(
        signal,
        timeout || patience,
        "timed out",
        promise
      );
      log.trace({ dataProvider: { name, params, version } });
      return params ?? {};
    } catch (error) {
      log.trace({ dataProvider: { error: String(error), name, version } });
      return {};
    }
  };
  return {
    async collect() {
      const listed = listIn(host.targetGlobalSettings?.dataProviders);
      if (listed.length === 0) {
        return {};
      }
      const found = await Promise.all(listed.filter(isUsable).map(ask));
      latest = Object.assign({}, ...found);
      return latest;
    },
    latest: () => latest,
  };
};
export type Providers = ReturnType<typeof createProviders>;
