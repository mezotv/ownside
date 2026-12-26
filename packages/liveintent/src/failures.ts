import { hubVersion, pixelBase } from "./endpoints.js";
import type { PageDetails } from "./page.js";
import { Query } from "./query.js";

const sampleRate = 0.1;
const longestText = 120;
const longestTrace = 1000;

/** A failure under the name that LiveIntent gives it. */
export const liveConnectError = (
  name: string,
  message: string,
  cause?: Error
) => Object.assign(new Error(message, cause && { cause }), { name });
export class BlockedByConsentError extends Error {
  override name = "BlockedByConsentError";
  constructor() {
    super("Blocked by consent settings");
  }
}
export const asError = (value: Error | string) =>
  value instanceof Error ? value : new Error(value);

const chainOf = (failure: Error) => {
  const chain = [failure];
  let { cause } = failure;
  while (cause instanceof Error) {
    chain.push(cause);
    ({ cause } = cause);
  }
  return chain;
};
export const isBlocked = (failure: Error) =>
  chainOf(failure).some((error) => error instanceof BlockedByConsentError);

/** The account and wrapper that a failure belongs to. */
export interface FailureContext {
  appId?: string | undefined;
  distributorId?: string | undefined;
  wrapperName?: string | undefined;
}

/** Report one failure in ten to LiveIntent, with each of its causes. */
export const failureReporter = (
  signal: AbortSignal,
  { referrer, url }: PageDetails
) => {
  const page = url && new URL(url);
  if (page) {
    page.search = "";
  }
  const common = new Query()
    .add("tv", hubVersion)
    .add("refr", referrer)
    .add("pu", page?.href);
  return (failure: Error, context: FailureContext) => {
    if (signal.aborted || isBlocked(failure) || Math.random() > sampleRate) {
      return;
    }
    const chain = chainOf(failure);
    const messages = chain.map(({ message }) => message.slice(0, longestText));
    for (const [index, { name }] of chain.entries()) {
      const trace = messages.slice(index).join("\ncaused by: ");
      const query = common
        .copy()
        .add("aid", context.appId)
        .add("did", context.distributorId)
        .add("wpn", context.wrapperName)
        .encoded(
          "ae",
          JSON.stringify(
            {
              message: messages[index],
              name: name.slice(0, longestText),
              stackTrace: trace.slice(0, longestTrace),
            },
            ["name", "message", "stackTrace"]
          )
        );
      new Image().src = `${pixelBase}/p?${query}`;
    }
  };
};
