import { isSecret, memberOf } from "@ownside/core/forms";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";

import type { Context } from "./context.js";
import { errorOf } from "./context.js";
import { targetOf } from "./element-facts.js";
import { inOrder } from "./field-order.js";
import { matchesPage } from "./guide-places.js";
import { findOne } from "./selectors.js";
import { readText } from "./text-rules.js";

const submitRest = 2;
const chatPreset = "chatgpt";
/** A rule for every host starts with one slash too many. */
const cleanRule = (rule: Value) => {
  const text = String(rule ?? "");
  return text.startsWith("//*/") ? text.slice(1) : text;
};
const fitsPage = ({ pageRule }: Fields, address: string) =>
  matchesPage(
    Array.isArray(pageRule)
      ? pageRule
          .filter((rule) => String(rule ?? "").trim())
          .map((rule) => cleanRule(rule))
      : cleanRule(pageRule),
    address
  );
const selectorsOf = (agent: Fields, type: string) =>
  listOf(agent.cssSelectors)
    .map((item) => fieldsOf(item))
    .filter((item) => item.type === type)
    .map(({ cssSelector }) => textOf(cssSelector));
const isEnter = (event: KeyboardEvent) =>
  (event.code === "Enter" || event.key === "Enter") && !event.shiftKey;
const promptIn = (element: Element) => {
  if (element instanceof HTMLInputElement) {
    return isSecret(element) ? "" : element.value;
  }
  return element instanceof HTMLTextAreaElement
    ? element.value
    : readText(element, { limit: Infinity });
};

const find = (selectors: (string | undefined)[]) =>
  selectors.flatMap((selector) => findOne(selector) ?? []);
/**
 * Report what visitors ask the AI agents of the page. The account names the fields and
 * the buttons of each agent, so nothing else is read.
 */
export const watchPrompts = (
  { address, config, events, hub, report, signal }: Context,
  pageAddress: () => string
) => {
  const agents = listOf(config.value("aiAgents"))
    .map((item) => fieldsOf(item))
    .filter(
      ({ preset, trackingMethod }) =>
        (!preset || preset === chatPreset) && trackingMethod !== "network"
    );
  const listen = <Name extends keyof DocumentEventMap>(
    name: Name,
    selectors: (string | undefined)[],
    handle: (event: DocumentEventMap[Name], target: Node) => void
  ) =>
    document.addEventListener(
      name,
      (event) => {
        const target = targetOf(event);
        if (
          target &&
          find(selectors).some((item) =>
            memberOf(item, "contains").call(item, target)
          )
        ) {
          try {
            handle(event, target);
          } catch (error) {
            report("Pendo could not read a prompt", errorOf(error));
          }
        }
      },
      { capture: true, signal }
    );
  const watch = (agent: Fields) => {
    const inputs = selectorsOf(agent, "input");
    const buttons = selectorsOf(agent, "submit");
    const composing = new WeakSet<Node>();
    let latest = "";
    let lastSubmit = 0;
    let active = true;
    const read = () =>
      find(inputs)
        .map((element) => promptIn(element).trim())
        .find(Boolean) ?? "";
    const submit = (prompt: string) => {
      const now = Date.now();
      if (!prompt || !active || now - lastSubmit < submitRest) {
        return;
      }
      lastSubmit = now;
      events.collect(
        "prompt",
        inOrder("promptType agentType agentId prompt", {
          agentId: agent.id,
          agentType: "prompt",
          prompt,
          promptType: "request",
        }),
        { agentic: true }
      );
    };
    const capture = () => {
      latest = read();
    };
    listen("compositionstart", inputs, (_event, target) => {
      composing.add(target);
    });
    listen("compositionupdate", inputs, (_event, target) => {
      composing.add(target);
    });
    listen("compositionend", inputs, (_event, target) => {
      composing.delete(target);
      capture();
    });
    listen("blur", inputs, (_event, target) => {
      composing.delete(target);
    });
    listen("input", inputs, (_event, target) => {
      if (!composing.has(target)) {
        capture();
      }
    });
    listen("change", inputs, capture);
    listen("keydown", inputs, (event) => {
      if (isEnter(event) && !event.isComposing) {
        submit(latest);
      }
    });
    listen("keyup", inputs, (event) => {
      if (!event.isComposing) {
        capture();
      }
    });
    listen("mousedown", buttons, () => submit(read() || latest));
    listen("keydown", buttons, (event) => {
      if (isEnter(event)) {
        submit(read() || latest);
      }
    });
    return (next: boolean) => {
      active = next;
    };
  };
  const watched = new Map<Fields, (active: boolean) => void>();
  const check = (current: string) => {
    for (const agent of agents) {
      const fits = fitsPage(agent, current);
      const setActive = watched.get(agent);
      if (setActive) {
        setActive(fits);
      } else if (fits) {
        watched.set(agent, watch(agent));
      }
    }
  };
  if (agents.length === 0) {
    return;
  }
  check(address.normalized());
  hub.on("guidesLoaded", () => check(pageAddress()));
  hub.on("urlChanged", () => check(pageAddress()));
};
