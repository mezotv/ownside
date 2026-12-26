import { isCallable } from "@ownside/core/callable";
import type { Value } from "@ownside/core/values";
import { isPresent, isText, textOf } from "@ownside/core/values";

import type { PxArgument } from "./arguments.js";
import { dataOf, isRecord, recordOf } from "./arguments.js";
import type { Listener } from "./hub.js";
import type { Px } from "./px.js";
import type { IdentityTokenProvider, PxConfig } from "./settings.js";

type Command = (px: Px, ...values: PxArgument[]) => Value;
const isListener = (value: PxArgument): value is Listener => isCallable(value);
const isProvider = (value: PxArgument): value is IdentityTokenProvider =>
  isCallable(value);

const setters = new Map<string, (px: Px, ...values: PxArgument[]) => void>(
  Object.entries({
    eventListener(px: Px, name: PxArgument, listener: PxArgument) {
      if (isListener(listener)) {
        px.hub.replace(String(dataOf(name)), listener);
      }
    },
    globalContext(px: Px, values: PxArgument) {
      px.globalContext.set(dataOf(values));
    },
    notification(px: Px, id: PxArgument) {
      px.notification(dataOf(id));
    },
    user(px: Px, user: PxArgument) {
      px.setUser(recordOf(user));
    },
  })
);
const configure = (
  px: Px,
  name: PxArgument,
  value: PxArgument,
  options: PxArgument
) => {
  if (name === "enableTag") {
    px.enableTag(dataOf(value));
  } else if (name === "tagKey" && isText(dataOf(value))) {
    const { tagConfig } = recordOf(options);
    // SAFETY: Settings that PX does not know are ignored.
    px.useProduct(String(value), recordOf(tagConfig) as PxConfig);
  } else if (name === "identityTokenProvider" && isProvider(value)) {
    px.settings.tokenProvider = value;
    px.hub.emit("tokenProvider");
  }
};

const commands = new Map<string, Command>(
  Object.entries({
    account(px: Px, details: PxArgument) {
      px.account(details);
    },
    addListener(px: Px, name: PxArgument, listener: PxArgument) {
      if (isListener(listener)) {
        px.hub.listen(String(dataOf(name)), listener);
      }
    },
    bot(px: Px, name: PxArgument, options: PxArgument) {
      px.knowledgeCenter.runFirst(dataOf(name), options);
    },
    enableEngagements: (px: Px, isEnabled: PxArgument) =>
      px.tracker.pull.enable(dataOf(isEnabled)),
    event(px: Px, name: PxArgument, properties: PxArgument) {
      px.trackCustom(dataOf(name), dataOf(properties));
    },
    get(px: Px, name: PxArgument, extra: PxArgument) {
      if (name === "engagement") {
        px.tracker.pull.fetch(recordOf(extra));
      }
    },
    hasLiveEngagement: (px: Px) => px.engagements.isShowing,
    identify(px: Px, ...values: PxArgument[]) {
      const [user, account, context, security] = values;
      px.identify(user, account, context, security);
    },
    initWithExternalState(px: Px, session: PxArgument, user: PxArgument) {
      px.visitor.assign(textOf(dataOf(user)), 2);
      px.visitor.useSession(String(dataOf(session)));
      px.tracker.pull.fetch();
    },
    kcb(px: Px, name: PxArgument, options: PxArgument) {
      px.knowledgeCenter.run(dataOf(name), options);
    },
    lead(px: Px, email: PxArgument, fields: PxArgument) {
      px.lead(dataOf(email), fields);
    },
    pageView(px: Px, details: PxArgument) {
      const page = isRecord(details) ? details : undefined;
      px.track({
        page: page && {
          path: textOf(page.path),
          referrer: textOf(page.referrer),
          title: textOf(page.title),
          url: textOf(page.url),
        },
        type: "pageview",
      });
    },
    remove(px: Px, name: PxArgument, names: PxArgument) {
      if (name === "globalContext") {
        px.globalContext.remove(dataOf(names));
      }
    },
    render(px: Px, name: PxArgument, answer: PxArgument, origin: PxArgument) {
      if (name === "engagement" && isRecord(answer)) {
        px.engagements.reporter.desktop.payload = isRecord(origin)
          ? origin
          : {};
        px.show(answer);
      }
    },
    reset(px: Px) {
      px.reset();
    },
    send(px: Px, name: PxArgument, details: PxArgument) {
      const data = dataOf(details);
      if (name === "feedback" && isRecord(details)) {
        px.feedback(details);
      } else if (name === "click" && Array.isArray(data)) {
        const { signal: run } = px.run;
        const report = async () => {
          const elementTree = px.cipher.isOn
            ? await px.cipher.tree(data)
            : data;
          if (!run.aborted) {
            px.track({ properties: { elementTree }, type: "click" });
          }
        };
        void report();
      }
    },
    set(px: Px, name: PxArgument, ...values: PxArgument[]) {
      setters.get(String(dataOf(name)))?.(px, ...values);
    },
    setOnce(px: Px, name: PxArgument, values: PxArgument) {
      if (name === "globalContext") {
        px.globalContext.set(dataOf(values), true);
      }
    },
    track(px: Px, name: PxArgument, properties: PxArgument) {
      px.trackCustom(dataOf(name), dataOf(properties));
    },
  })
);
/** What a call of the page decides with `enableTag`, the switch of PX. */
export const decisionOf = ([name, setting, value]: PxArgument[]) => {
  const given = dataOf(value);
  return dataOf(name) === "config" &&
    setting === "enableTag" &&
    isPresent(given)
    ? Boolean(given)
    : undefined;
};
/** PX ignores other commands without a value. */
const complete = new Set(["hasLiveEngagement", "reset"]);
/** In a frame, these belong to the copy of PX in the page around it. */
const topOnly = new Set([
  "bot",
  "enableEngagements",
  "initWithExternalState",
  "kcb",
  "render",
]);
export const run = (px: Px, values: PxArgument[]): Value => {
  const [name, ...rest] = values;
  const key = String(dataOf(name));
  if (px.isFramed && topOnly.has(key)) {
    return;
  }
  if (key === "config") {
    const [setting, value, options] = rest;
    if (value !== undefined) {
      configure(px, setting, value, options);
    }
    return;
  }
  if (px.isOn && (rest.length > 0 || complete.has(key))) {
    return commands.get(key)?.(px, ...rest);
  }
};
