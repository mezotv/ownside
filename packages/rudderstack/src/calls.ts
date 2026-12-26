import {
  parseAlias,
  parseGroup,
  parseIdentify,
  parsePage,
  parseTrack,
} from "./arguments.js";
import type { Core } from "./core.js";
import type { CustomIntegration } from "./destinations.js";
import { dataOf } from "./values.js";
import type { Argument, Fields } from "./values.js";

type IntegrationCall = ["addCustomIntegration", string, CustomIntegration];
/** A call that a snippet queued: the method and its arguments. */
export type QueuedCall = IntegrationCall | [string, ...Argument[]];
const isIntegrationCall = (call: QueuedCall): call is IntegrationCall =>
  call[0] === "addCustomIntegration";

/** Run a queued call. Unknown methods are ignored. */
export const replay = (core: Core, call: QueuedCall) => {
  if (isIntegrationCall(call)) {
    core.addCustomIntegration(call[1], call[2]);
    return;
  }
  const [name, ...values] = call;
  const [first, second] = values;
  const actions = {
    alias: () => core.alias(parseAlias(...values)),
    clearCustomContext: () => core.clearCustomContext(),
    consent: () => core.consent(dataOf(first)),
    endSession: () => core.endSession(),
    group: () => core.group(parseGroup(...values)),
    identify: () => core.identify(parseIdentify(...values)),
    page: () => core.page(parsePage(...values)),
    ready: () => core.ready(first),
    reset: () => core.reset(dataOf(first)),
    setAnonymousId: () => core.setAnonymousId(dataOf(first), dataOf(second)),
    setAuthToken: () => core.setAuthToken(dataOf(first)),
    setCustomContext: () => core.setCustomContext(dataOf(first)),
    startSession: () => core.startSession(dataOf(first)),
    track: () => core.track(parseTrack(...values)),
  };
  new Map(Object.entries(actions)).get(name)?.();
};

/** Calls from the address, such as "?ajs_event=Signed up". */
export const queryCalls = (): QueuedCall[] => {
  const query = new URLSearchParams(location.search);
  const collect = (prefix: string): Fields =>
    Object.fromEntries(
      [...query]
        .filter(([name]) => name.startsWith(prefix))
        .map(([name]) => [name.slice(prefix.length), query.get(name)])
    );
  const calls: QueuedCall[] = [];
  const anonymousId = query.get("ajs_aid");
  const userId = query.get("ajs_uid");
  const event = query.get("ajs_event");
  const traits = collect("ajs_trait_");
  if (anonymousId) {
    calls.push(["setAnonymousId", anonymousId]);
  }
  if (userId || Object.keys(traits).length > 0) {
    calls.push(userId ? ["identify", userId, traits] : ["identify", traits]);
  }
  if (event) {
    calls.push(["track", event, collect("ajs_prop_")]);
  }
  return calls;
};
