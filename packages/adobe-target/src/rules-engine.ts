import {
  fieldsOf,
  isFields,
  isText,
  listOf,
  parseFields,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { browserName } from "./browser.js";
import { createCollect } from "./collect.js";
import { libraryVersion } from "./context.js";
import { flatten, valueAt } from "./data.js";
import type {
  Decision,
  Extension,
  PersonalizationOptions,
} from "./extension.js";
import { activityOf, createHistory } from "./history.js";
import type { History } from "./history.js";
import { eventTypes, isPropositionEvent } from "./interactions.js";
import type { PropositionEvent } from "./interactions.js";
import { orgKey } from "./jar.js";
import { accepted } from "./options.js";
import { schemas } from "./propositions.js";
import { readRuleset } from "./rules.js";
import type { Consequence } from "./rules.js";
import type { Runtime } from "./runtime.js";
import {
  exactRecord,
  flag,
  handler,
  list,
  openRecord,
  required,
  text,
} from "./schema.js";
import { untilStopped } from "./stopping.js";
import { memoryStore, pageStore } from "./storage.js";

export interface EvaluateRulesetsOptions {
  personalization?: PersonalizationOptions;
  renderDecisions?: boolean;
}
/** Report what the page did with items that it shows itself. */
export type CollectItemEvent = (
  event: PropositionEvent,
  propositions?: Fields[]
) => Promise<void>;
export interface SubscribeRulesetItemsOptions {
  callback: (
    result: { propositions: Fields[] },
    collectEvent: CollectItemEvent
  ) => void;
  schemas?: string[];
  surfaces?: string[];
}

const adapt = ({ detail, id, type }: Consequence): Fields => {
  const details = fieldsOf(detail);
  if (type === "cjmiam") {
    return {
      data: {
        content: details["html"],
        contentType: "text/html",
        mobileParameters: details["mobileParameters"],
        webParameters: {},
      },
      id,
      schema: schemas.inApp,
    };
  }
  return type === "schema"
    ? {
        data: details["data"],
        id: details["id"] || id,
        schema: details["schema"],
      }
    : details;
};

/** Rulesets come as their own kind of item or inside plain JSON offers. */
const rulesetIn = (item: Value) => {
  const { data, schema } = fieldsOf(item);
  if (schema !== schemas.ruleset && schema !== schemas.json) {
    return;
  }
  const content = schema === schemas.ruleset ? data : fieldsOf(data)["content"];
  const ruleset = isText(content) ? parseFields(content) : content;
  if (!isFields(ruleset)) {
    return;
  }
  return schema === schemas.ruleset ||
    (Object.hasOwn(ruleset, "version") && Object.hasOwn(ruleset, "rules"))
    ? ruleset
    : undefined;
};

/** Keep the rulesets that arrived, by activity, and find what qualifies now. */
const createRulesets = (history: History) => {
  const known = new Map<
    Value,
    { evaluate: (context: Fields) => Fields; rank: number }
  >();
  return {
    add(payload: Fields) {
      const activity = activityOf(payload);
      const rulesets = listOf(payload["items"])
        .map(rulesetIn)
        .filter((item) => item !== undefined);
      if (!activity || rulesets.length === 0) {
        return;
      }
      const executors = rulesets.map((item) => readRuleset(item, history));
      known.set(activity, {
        evaluate(context) {
          const [displayedDate] =
            history.times({
              eventId: activity,
              eventType: eventTypes.display,
            }) ?? [];
          const items = executors
            .flatMap((execute) => execute(context))
            .map(adapt)
            .map((item) => {
              const [qualifiedDate] = history.add({
                eventId: activity,
                eventType: "trigger",
              });
              const dates = { displayedDate, qualifiedDate };
              return { ...item, data: { ...fieldsOf(item["data"]), ...dates } };
            });
          return { ...payload, items };
        },
        rank: Number(valueAt(payload, "scopeDetails.rank")) || Infinity,
      });
    },
    evaluate: (context: Fields) =>
      [...known.values()]
        // Two unranked activities would otherwise compare as not a number.
        .toSorted((left, right) =>
          left.rank === right.rank ? 0 : left.rank - right.rank
        )
        .map(({ evaluate }) => evaluate(context))
        .filter(({ items }) => listOf(items).length > 0),
  };
};

const edgeSource = "com.adobe.eventSource.requestContent";
const lifecycle = "~state.com.adobe.module.lifecycle/lifecyclecontextdata.";
/** Facts about the page and time that rules can test. */
const createContext = () => {
  const loaded = Date.now();
  const name = browserName(navigator.userAgent);
  return (type: string, added: Fields = {}): Fields => {
    const now = new Date();
    const current = now.getTime();
    return flatten({
      browser: { name },
      currentDate: now.getDate(),
      currentMinute: now.getMinutes(),
      currentMonth: now.getMonth(),
      currentTimestamp: current,
      currentYear: now.getFullYear(),
      pageLoadTimestamp: loaded,
      pageVisitDuration: current - loaded,
      window: { scrollX, scrollY },
      [`${lifecycle}dayofweek`]: now.getDay() + 1,
      [`${lifecycle}hourofday`]: now.getHours(),
      "~sdkver": libraryVersion,
      "~source": edgeSource,
      "~timestampu": current / 1000,
      "~timestampz": now.toISOString(),
      "~type": type,
      ...added,
    });
  };
};

/** Pass qualified items to the page, which can show them itself. */
const createSubscriptions = (runtime: Runtime) => {
  const collect = createCollect(runtime);
  const subscribers = new Set<(propositions: Fields[]) => void>();
  const reported = new Set<string>();
  let latest: Fields[] | undefined;
  const collectEvent: CollectItemEvent = async (type, propositions = []) => {
    if (!Array.isArray(propositions) || !isPropositionEvent(type)) {
      return;
    }
    // Only interactions count more than once on a page.
    const repeats = type === "interact" || type === "dismiss";
    const current = new Set<string>();
    const fresh = propositions.filter(({ id }) => {
      const key = `${type}-${String(id)}`;
      const wanted = !current.has(key) && (repeats || !reported.has(key));
      current.add(key);
      reported.add(key);
      return wanted;
    });
    if (fresh.length > 0) {
      await untilStopped(runtime.signal, () =>
        collect({
          propositions: fresh.map(({ id, scope, scopeDetails }) => ({
            id,
            scope,
            scopeDetails,
          })),
          type,
          unloading: true,
        })
      );
    }
  };
  return {
    refresh(propositions: Fields[]) {
      latest = propositions;
      for (const notify of subscribers) {
        if (runtime.signal.aborted) {
          return;
        }
        notify(propositions);
      }
    },
    subscribe(options: SubscribeRulesetItemsOptions) {
      const { callback, schemas: kinds, surfaces } = options;
      const notify = (propositions: Fields[]) => {
        const wanted = propositions
          .filter(({ scope }) => !surfaces || surfaces.includes(String(scope)))
          .map((proposition) => ({
            ...proposition,
            items: listOf(proposition["items"]).filter(
              (item) =>
                !kinds || kinds.includes(String(fieldsOf(item)["schema"]))
            ),
          }))
          .filter(({ items }) => items.length > 0);
        // oxlint-disable-next-line promise/prefer-await-to-callbacks -- The page is told about every change.
        callback({ propositions: wanted }, collectEvent);
      };
      subscribers.add(notify);
      if (latest) {
        notify(latest);
      }
      return {
        unsubscribe() {
          subscribers.delete(notify);
        },
      };
    },
  };
};

/** Perform the changes to the history that rules ask for, and drop them. */
const applyOperations = (propositions: Fields[], history: History) =>
  propositions.map((proposition) => {
    const items = listOf(proposition["items"]).map(fieldsOf);
    const operations = items
      .filter(({ schema }) => schema === schemas.eventHistory)
      .map(({ data }) => fieldsOf(data));
    for (const { content, operation } of operations) {
      const { "iam.eventType": eventType, "iam.id": eventId } =
        fieldsOf(content);
      history.add({ eventId, eventType }, operation === "insertIfNotExists");
    }
    return {
      ...proposition,
      items: items.filter(({ schema }) => schema !== schemas.eventHistory),
    };
  });

/** Decide in the browser which messages and content a visitor qualifies for. */
export const rulesExtension = (runtime: Runtime): Extension => {
  const { config, consent, logger, signal } = runtime;
  const store = pageStore(
    "localStorage",
    `${orgKey(config.orgId)}.decisioning.`,
    signal
  );
  const persistent = config.personalizationStorageEnabled;
  if (!persistent) {
    store.clear();
  }
  const history = createHistory(memoryStore(), logger);
  const rulesets = createRulesets(history);
  const contextOf = createContext();
  const subscriptions = createSubscriptions(runtime);
  const useStored = async () => {
    try {
      await consent.granted();
      history.use(store);
    } catch {
      store.clear();
    }
  };
  const decide = (decision: Decision) => {
    const propositions = applyOperations(decision.propositions, history);
    runtime.decide({ ...decision, propositions });
    return { propositions };
  };
  return {
    commands: {
      evaluateRulesets: {
        rule: exactRecord({
          personalization: openRecord({ decisionContext: openRecord({}) }),
          renderDecisions: flag,
        }),
        run(options) {
          const { personalization, renderDecisions = false } =
            accepted<EvaluateRulesetsOptions>(options);
          const context = contextOf(
            "com.adobe.eventType.rulesEngine",
            personalization?.decisionContext
          );
          return decide({
            propositions: rulesets.evaluate(context),
            renderDecisions,
          });
        },
      },
      subscribeRulesetItems: {
        rule: exactRecord({
          callback: required(handler),
          schemas: list(text, { unique: true }),
          surfaces: list(text, { unique: true }),
        }),
        run: (options) =>
          subscriptions.subscribe(
            accepted<SubscribeRulesetItemsOptions>(options)
          ),
      },
    },
    hooks: {
      decision: ({ propositions }) => subscriptions.refresh(propositions),
      event({ event, onResponse, personalization, renderDecisions = false }) {
        const added = contextOf(
          "com.adobe.eventType.edge",
          personalization?.decisionContext
        );
        // Rules see the event as it is now, before other features add to it.
        const known = flatten(event.content());
        onResponse((response) => {
          const payloads = response.payloads("personalization:decisions");
          for (const payload of payloads) {
            rulesets.add(payload);
          }
          if (!event.content()["query"]) {
            return { propositions: [] };
          }
          return decide({
            event,
            personalization,
            propositions: rulesets.evaluate({ ...known, ...added }),
            renderDecisions,
          });
        });
      },
      request({ request: { events } }) {
        for (const event of events) {
          history.addReported(event.content());
        }
      },
      start() {
        if (persistent) {
          runtime.background("event history", useStored, { endless: true });
        }
      },
    },
    name: "RulesEngine",
  };
};
