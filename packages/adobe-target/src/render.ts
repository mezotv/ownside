import { isPresent } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { RenderStatus, RunAction, Hiding } from "./actions.js";
import { actions } from "./actions.js";
import type { Collect } from "./collect.js";
import { groupBy } from "./data.js";
import type { Interactions } from "./interactions.js";
import { messageProblem, navigate } from "./messages.js";
import type { ShowMessage } from "./messages.js";
import { schemas } from "./propositions.js";
import type { Item, Proposition } from "./propositions.js";
import type { Runtime } from "./runtime.js";

/** How an item is handled. An empty plan leaves the item to the page. */
interface Plan {
  attempted?: boolean;
  /** Nothing else can be shown, because the page is left. */
  exclusive?: boolean;
  /** Include the proposition in the display event. */
  notify?: boolean;
  render?: () => Promise<void> | void;
}

interface Planned {
  item: Item;
  plan: Plan;
}

const attribute = "adobePropositionIds";
const seenIn = (container: Element) =>
  container instanceof HTMLElement
    ? (container.dataset[attribute] ?? "").split(",")
    : [];
const statusOf = ({ id, proposition }: Item): RenderStatus => {
  if (proposition.scopeType !== "view") {
    return {
      done() {
        // Only views render again on the same page.
      },
      wanted: () => true,
    };
  }
  return {
    done(container) {
      if (container instanceof HTMLElement) {
        const ids = new Set([...seenIn(container), id]);
        container.dataset[attribute] = [...ids].toSorted().join(",");
      }
    },
    wanted: (container) => !seenIn(container).includes(id),
  };
};

interface Tools {
  collect: Collect;
  hiding: Hiding;
  interactions: Interactions;
  runAction: RunAction;
  showMessage: ShowMessage;
}

const createPlanner = (runtime: Runtime, tools: Tools) => {
  const { logger, signal } = runtime;
  const { collect, hiding, interactions, runAction, showMessage } = tools;
  const change = (item: Item, data: Fields): Plan => ({
    attempted: true,
    notify: true,
    render: () => runAction(data, interactions.decorator(item), statusOf(item)),
  });
  const domAction = (item: Item): Plan => {
    const { data } = item;
    const refuse = (reason: string) => {
      logger.warn(`Invalid DOM action data: ${reason}.`, data);
      return {};
    };
    if (!data?.["type"]) {
      return refuse("missing type");
    }
    if (data["type"] === "click") {
      if (!data["selector"]) {
        return refuse("missing selector");
      }
      interactions.follow(String(data["selector"]), item);
      return { attempted: true };
    }
    return actions.has(String(data["type"]))
      ? change(item, data)
      : refuse("unknown type");
  };
  const html = (item: Item): Plan => {
    const { data } = item;
    if (!data?.["selector"] || !data["type"]) {
      return {};
    }
    if (!actions.has(String(data["type"]))) {
      logger.warn("Invalid HTML content data", data);
      return {};
    }
    return change(item, data);
  };
  const redirect = ({ data, original, proposition }: Item): Plan => {
    const url = data?.["content"];
    if (!url) {
      logger.warn("Invalid Redirect data", data);
      return {};
    }
    return {
      attempted: true,
      exclusive: true,
      async render() {
        hiding.hide("BODY");
        const { notification } = proposition;
        try {
          await collect({ propositions: [notification], unloading: true });
          logger.report("onContentRendering", {
            data: {
              payload: { propositionDetails: notification, redirect: url },
              status: "rendering-redirect",
            },
            message: `Redirect action ${JSON.stringify(original)} executed.`,
          });
          signal.throwIfAborted();
          navigate(String(url), false);
        } catch (error) {
          hiding.show("BODY");
          throw error;
        }
      },
    };
  };
  const message = ({ data, proposition }: Item): Plan => {
    const problem = messageProblem(data);
    if (!data || problem) {
      logger.warn(problem ?? "", data);
      return {};
    }
    const { notification, suppressed } = proposition;
    return {
      attempted: true,
      notify: true,
      render() {
        if (!suppressed) {
          showMessage(data, (events, action) => {
            runtime.background("message interaction", async () => {
              await collect({
                action,
                events,
                propositions: [notification],
                type: "interact",
              });
            });
          });
        }
      },
    };
  };
  const planners = new Map<string, (item: Item) => Plan>([
    [schemas.defaultContent, () => ({ attempted: true, notify: true })],
    [schemas.domAction, domAction],
    [schemas.html, html],
    [schemas.inApp, message],
    [schemas.redirect, redirect],
  ]);
  return (item: Item): Plan => planners.get(item.schema ?? "")?.(item) ?? {};
};

const returned = (
  { payload, visible }: Proposition,
  items: Item[],
  renderAttempted: boolean
) => {
  if (!visible || items.length === 0) {
    return { decisions: [], propositions: [] };
  }
  const result = { ...payload, items: items.map(({ original }) => original) };
  return {
    decisions: renderAttempted ? [] : [result],
    propositions: [{ ...result, renderAttempted }],
  };
};

/** Decide what to show, and show it when the caller is ready. */
export const createRenderer = (runtime: Runtime, tools: Tools) => {
  const { logger, signal } = runtime;
  const planOf = createPlanner(runtime, tools);
  /** Run one item. A failed item still counts, because it was attempted. */
  const run = async (item: Item, render: NonNullable<Plan["render"]>) => {
    if (signal.aborted) {
      return;
    }
    const text = JSON.stringify(item.original);
    try {
      await render();
      logger.info(`Action ${text} executed.`);
      return item.original;
    } catch (error) {
      const known = error instanceof Error ? error : new Error(String(error));
      logger.report("onContentRendering", {
        data: {
          payload: {
            item: item.original,
            propositionDetails: item.proposition.notification,
          },
          status: "rendering-failed",
        },
        level: "warn",
        message: `Failed to execute action ${text}. ${known.message} ${known.stack}`,
      });
    }
  };
  const showAll = async (
    work: (() => Promise<Fields | null | undefined>)[]
  ) => {
    const results = await Promise.all(work.map((task) => task()));
    const shown = results.filter(isPresent);
    if (shown.length > 0) {
      const byScope = Object.fromEntries(
        groupBy(shown, ({ scope }) => String(scope))
      );
      logger.report("onContentRendering", {
        data: { payload: byScope, status: "rendering-succeeded" },
        message: `Scopes: ${JSON.stringify(byScope)} successfully executed.`,
      });
    }
    return shown.map(({ id, scope, scopeDetails }) => ({
      id,
      scope,
      scopeDetails,
    }));
  };
  return (shown: Proposition[], others: Proposition[] = []) => {
    const plans = shown.map((proposition) => {
      const planned: Planned[] = [];
      return { planned, proposition };
    });
    // Later items do not matter once one of them leaves the page.
    let leaving: Planned | undefined;
    for (const { planned, proposition } of plans) {
      for (const item of proposition.items()) {
        const plan = planOf(item);
        planned.push({ item, plan });
        if (plan.exclusive) {
          leaving = { item, plan };
          break;
        }
      }
      if (leaving) {
        break;
      }
    }
    const results: ReturnType<typeof returned>[] = [];
    const work: (() => Promise<Fields | null | undefined>)[] = [];
    if (leaving) {
      const { item, plan } = leaving;
      results.push(returned(item.proposition, [item], true));
      for (const proposition of shown) {
        if (proposition !== item.proposition) {
          results.push(returned(proposition, proposition.items(), false));
        }
      }
      work.push(async () => {
        await plan.render?.();
        return null;
      });
    } else {
      for (const { planned, proposition } of plans) {
        const pick = (attempted: boolean) =>
          planned
            .filter(({ plan }) => Boolean(plan.attempted) === attempted)
            .map(({ item }) => item);
        results.push(
          returned(proposition, pick(true), true),
          returned(proposition, pick(false), false)
        );
        const notify = planned.some(({ plan }) => plan.notify);
        const renders = planned.flatMap(({ item, plan: { render } }) =>
          render ? [() => run(item, render)] : []
        );
        if (renders.length > 0) {
          work.push(async () => {
            const items = await Promise.all(renders.map((task) => task()));
            return notify ? { ...proposition.notification, items } : undefined;
          });
        } else if (notify) {
          work.push(() => Promise.resolve(proposition.notification));
        }
      }
    }
    for (const proposition of others) {
      results.push(returned(proposition, proposition.items(), false));
    }
    return {
      decisions: results.flatMap(({ decisions }) => decisions),
      propositions: results.flatMap(({ propositions }) => propositions),
      render: () => showAll(work),
    };
  };
};
export type Renderer = ReturnType<typeof createRenderer>;
