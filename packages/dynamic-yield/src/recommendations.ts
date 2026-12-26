import { fieldsOf, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Experiments } from "./experiments.js";
import type { Shown } from "./lifecycle.js";
import { decodeFields, decodeText } from "./parameters.js";
import type { Parameters } from "./parameters.js";
import type {
  Recommendation,
  RecommendationReports,
  Slot,
} from "./recommendation-reports.js";
import { slotsOf } from "./recommendation-requests.js";
import type {
  RecommendationOptions,
  RecommendationRequests,
} from "./recommendation-requests.js";
import { readMarkup } from "./render.js";
import type { Script } from "./render.js";
import type { Reports } from "./reports.js";
import type { Runtime } from "./runtime.js";
import type { SmartObject, Variation } from "./site.js";
import { createStyle } from "./styles.js";
import { fillTemplate } from "./templates.js";
import type { Units } from "./units.js";
import { elementsFor } from "./waiting.js";

const titleField = "_dyStrategyTitle_";
const slotAttribute = "dy-rcom-slot-info";
const itemHolder = "[data-dy-recommendation-item-container]";
const strategyHolder = "[data-dy-strategy-container]";
interface Drawn {
  answer: Recommendation;
  context: Value;
  elements: (HTMLElement | undefined)[];
  slots: Slot[];
}
export interface RecommendationTarget extends RecommendationOptions {
  target: string;
}
export interface Source {
  campaign: string;
  element: HTMLElement;
  object: SmartObject;
  onScript: (script: Script) => void;
  shown: Shown;
  variation: Variation;
}
const onlyElements = (nodes: Iterable<Node>) =>
  [...nodes].filter(
    (node): node is HTMLElement =>
      node instanceof HTMLElement && !["SCRIPT", "STYLE"].includes(node.tagName)
  );
/** Widget templates know no sections. Names without a value stay as they are. */
const fillNames = (template: string, values: Value) => {
  let text = template;
  for (const [name, value] of Object.entries(fieldsOf(values))) {
    if (value !== null && !(value instanceof Object)) {
      text = text.replaceAll(`\${${name}}`, () => String(value));
    }
  }
  return text;
};

/** Move the mark in front of a repeated item onto the elements of that item. */
const markSlots = (root: ParentNode) => {
  const walker = document.createTreeWalker(
    root instanceof Node ? root : document,
    NodeFilter.SHOW_COMMENT
  );
  const marks: ChildNode[] = [];
  while (walker.nextNode()) {
    const { currentNode } = walker;
    if (
      currentNode instanceof Comment &&
      currentNode.data.startsWith(`${slotAttribute}:`)
    ) {
      marks.push(currentNode);
    }
  }
  for (const mark of marks) {
    const info = (mark.textContent ?? "").slice(slotAttribute.length + 1);
    let next = mark.nextSibling;
    while (next && !marks.includes(next)) {
      if (next instanceof Element) {
        next.setAttribute(slotAttribute, info);
      }
      next = next.nextSibling;
    }
  }
  for (const mark of marks) {
    mark.remove();
  }
};

/** Find where a strategy goes and fill in what the template says about it. */
const strategyHolderOf = (root: ParentNode, strategy: Fields) => {
  const own = root.querySelector<HTMLElement>(strategyHolder);
  const found = own ?? root.querySelector<HTMLElement>(itemHolder);
  const parent = found?.parentElement;
  if (!found || !parent) {
    return;
  }
  found.dataset.dyStrategyContainer = "";
  const filled = fillNames(parent.innerHTML, strategy);
  if (filled !== parent.innerHTML) {
    parent.replaceChildren(readMarkup(filled).content);
  }
  const holder = [...root.querySelectorAll<HTMLElement>(strategyHolder)].at(-1);
  if (holder) {
    holder.dataset.dyStrategyId = String(strategy.id);
  }
  return holder;
};

const slotMark = (item: Fields) =>
  isText(item[slotAttribute])
    ? `<!--${slotAttribute}:${item[slotAttribute]}-->`
    : "";

/** Show products that Dynamic Yield recommends and report what visitors do. */
export const createRecommendations = (
  runtime: Runtime,
  {
    experiments,
    parameters,
    recommendationReports,
    reports,
    requests,
    units,
  }: {
    experiments: Experiments;
    parameters: Parameters;
    recommendationReports: RecommendationReports;
    reports: Reports;
    requests: RecommendationRequests;
    units: Units;
  }
) => {
  const { data, hooks, nonce, signal } = runtime;
  const strategies = new Map<string, Value>();

  const titleOf = (name: Value) => {
    const texts = fieldsOf(fieldsOf(data.translations)[String(name)]);
    const language = (runtime.context()?.lng ?? "Default").split("_")[0] ?? "";
    return String(texts[language] || texts.Default || "");
  };

  /** Report a drawn widget now, and its products once visitors see or click them. */
  const follow = ({ answer, context, elements, slots }: Drawn) => {
    const widgets = [...new Set(slots.map(({ strId }) => strId))];
    const seenWidgets = new Set<Value>();
    const seeWidget = (strategy: Value) => {
      if (!seenWidgets.has(strategy)) {
        seenWidgets.add(strategy);
        recommendationReports.addWidget("WRIMP", context, answer, strategy);
      }
    };
    for (const slot of slots) {
      recommendationReports.addProduct("PIMP", context, answer, slot);
    }
    for (const strategy of widgets) {
      recommendationReports.addWidget("WIMP", context, answer, strategy);
    }
    for (const [index, slot] of slots.entries()) {
      const element = elements[index];
      if (!element) {
        continue;
      }
      let isSeen = false;
      const see = () => {
        if (!isSeen) {
          isSeen = true;
          recommendationReports.addProduct("PRIMP", context, answer, slot);
        }
      };
      units.watch(element, () => {
        see();
        seeWidget(slot.strId);
      });
      element.addEventListener(
        "mousedown",
        () => {
          recommendationReports.addProduct("PCLICK", context, answer, slot);
          seeWidget(slot.strId);
          see();
        },
        { signal }
      );
    }
  };

  const template = (id: Value) => {
    const found = fieldsOf(data.rcom?.tpls)[String(id)];
    if (!found) {
      throw new Error(`Could not find template id ${String(id)}`);
    }
    return fieldsOf(found);
  };
  const buildFrom = (
    { css, html, js }: Fields,
    values: Value,
    onScript?: (code: string) => void
  ) => {
    const { content, scripts } = readMarkup(
      fillNames(String(html ?? ""), values)
    );
    if (css) {
      for (const node of onlyElements(content.childNodes)) {
        node.prepend(createStyle(fillNames(String(css), values), nonce));
      }
    }
    if (onScript) {
      for (const { code } of [
        ...scripts,
        { code: fillNames(String(js ?? ""), values) },
      ]) {
        onScript(code);
      }
    }
    return [...content.childNodes];
  };
  const runWidgetScript = (code: string) => {
    if (code.trim()) {
      hooks.onCampaignScript?.({ campaignId: 0, code, experienceId: 0 });
    }
  };
  const draw = async (id: number | string, options: RecommendationTarget) => {
    const widget = requests.findWidget(id);
    const [target] = elementsFor(options.target);
    if (!widget) {
      throw new Error(`Could not find widget with id ${id}`);
    }
    const answer = await requests.load(widget, options);
    // The hooks of the page can withdraw consent, here and further down.
    if (signal.aborted) {
      return;
    }
    if (!target) {
      throw new Error(`Could not find target element for widget ${id}`);
    }
    const context = options.context ?? { ...runtime.context() };
    const nodes = buildFrom(
      template(widget.widgetTplId),
      widget.staticParams,
      runWidgetScript
    );
    if (signal.aborted) {
      return;
    }
    for (const node of nodes) {
      if (node instanceof HTMLElement) {
        node.dataset.dyWidgetId = String(widget.id);
        node.dataset.dyFeedId = String(widget.feedId);
        node.dataset.dyctx = JSON.stringify(context);
      }
    }
    target.replaceChildren(...nodes);
    const slots = slotsOf(answer);
    const strategy = slots.find(({ strId }) => strId !== -1)?.strId ?? 1;
    const title = titleOf(answer.name);
    const holder = strategyHolderOf(target, {
      id: strategy,
      name: answer.name,
      [titleField]: title,
    });
    // Without a strategy container the original shows no products either.
    const items = holder?.querySelector(itemHolder);
    const elements = slots.map((slot, index) => {
      const built = buildFrom(
        template(widget.itemTplId),
        { ...slot.item, [titleField]: title },
        index === 0 ? runWidgetScript : undefined
      );
      const roots = onlyElements(built);
      for (const element of roots) {
        element.dataset.dyProductId = String(slot.item.sku);
        element.dataset.dyRcomDecision = encodeURIComponent(
          JSON.stringify(slot.item._dy_decision) ?? "undefined"
        );
      }
      if (!signal.aborted) {
        items?.append(...built);
      }
      return roots[0];
    });
    if (!signal.aborted) {
      follow({ answer, context, elements, slots });
    }
  };

  /** The widgets that a variation shows and the section names they fill. */
  const sectionsOf = (variation: Variation) =>
    Object.entries(fieldsOf(decodeFields(variation.params).rcom)).map(
      ([name, value]) => {
        const { translations, value: usual } = fieldsOf(value);
        const translated = fieldsOf(translations);
        const chosen =
          translated[runtime.context()?.lng ?? ""] ??
          translated.DEFAULT_LANGUAGE;
        const settings = fieldsOf(chosen ?? value);
        return {
          count: Number(settings.numOfItems ?? fieldsOf(value).numOfItems),
          name,
          nested: fieldsOf(settings.nested ?? fieldsOf(value).nested),
          widget: String(settings.value ?? usual),
        };
      }
    );
  const viewOf = (
    sections: ReturnType<typeof sectionsOf>,
    answers: Recommendation[],
    context: Value
  ): Fields => {
    const lists = sections.map(({ name, nested, widget }) => {
      const answer = answers.find(({ wId }) => String(wId) === widget);
      const items = answer
        ? slotsOf(answer).map(({ item, strId }, slot): Fields => {
            const values = Object.entries(nested).flatMap(([key, field]) =>
              item[String(field)] === undefined
                ? []
                : [[key, item[String(field)]] as const]
            );
            return {
              ...Object.fromEntries(values),
              [slotAttribute]: encodeURIComponent(
                JSON.stringify({
                  context,
                  fId: answer.fId,
                  fallback: answer.fallback,
                  pId: item.sku,
                  slot,
                  strId,
                  wId: answer.wId,
                })
              ),
            };
          })
        : [];
      return [name, items] as const;
    });
    return {
      ...Object.fromEntries(lists),
      [titleField]: titleOf(answers[0]?.name),
    };
  };

  return {
    draw,
    /** Report on products that the page itself drew. */
    follow(root: HTMLElement, answer: Recommendation, context: Value) {
      const elements = [
        ...root.querySelectorAll<HTMLElement>("[data-dy-product-id]"),
      ];
      const slots = slotsOf(answer).filter(({ item }) =>
        elements.some(({ dataset }) => dataset.dyProductId === String(item.sku))
      );
      follow({
        answer,
        context,
        elements: slots.map(({ item }) =>
          elements.find(
            ({ dataset }) => dataset.dyProductId === String(item.sku)
          )
        ),
        slots,
      });
    },
    async load(id: number | string, options: RecommendationOptions = {}) {
      const widget = requests.findWidget(id);
      if (!widget) {
        throw new Error(`Could not find widget with id ${id}`);
      }
      return await requests.load(widget, options, {
        direct: !options.distinct,
      });
    },
    /** Fill a variation that shows recommended products. */
    async render({
      campaign,
      element,
      object,
      onScript,
      shown,
      variation,
    }: Source) {
      const id = String(object.experiment);
      const context = { ...runtime.context() };
      const report = {
        attributionProps: experiments.attributionProps(id),
        expId: object.experiment,
        variationIds: [shown.id],
        versionDataStr: experiments.versionOf(id),
      };
      const sections = sectionsOf(variation);
      const widgets = sections.flatMap(({ count, widget }) => {
        const found = requests.findWidget(widget);
        return found ? [{ ...found, numOfItems: count }] : [];
      });
      reports.later({
        ...report,
        rcomInfo: widgets.map((widget: Fields) => ({
          context,
          fId: widget.feedId,
          wId: widget.id,
        })),
        type: "imp",
      });
      const results = await Promise.allSettled(
        widgets.map((widget) => requests.load(widget, { context }))
      );
      const answers = results.flatMap((result) => {
        if (result.status === "rejected") {
          hooks.onError?.("recommendations", String(result.reason));
          return [];
        }
        return [result.value];
      });
      for (const { autoStrategyProps, wId } of answers) {
        strategies.set(String(wId), autoStrategyProps);
      }
      reports.later({
        ...report,
        rcomInfo: (answers.length ? answers : [{ name: "", slots: [] }]).map(
          (answer: Recommendation): Fields => ({
            context,
            ...(answer.autoStrategyProps
              ? { autoStrategyProps: answer.autoStrategyProps }
              : undefined),
            fId: answer.fId,
            fallback: answer.fallback,
            slots: slotsOf(answer).map(({ item, md, strId }) => ({
              md: md || {},
              pId: item.sku,
              strId,
            })),
            wId: answer.wId,
          })
        ),
        type: "strategy_imp",
      });
      if (signal.aborted) {
        return;
      }
      const { values } = parameters.forVariation(
        campaign,
        object,
        shown.name,
        variation.params
      );
      const view = viewOf(sections, answers, context);
      const fill = (group: "css" | "html" | "js", code: Value) =>
        fillTemplate(
          decodeText(code),
          { ...view, ...values(group) },
          group === "html" ? slotMark : undefined
        );
      const { content, scripts } = readMarkup(fill("html", variation.htmlCode));
      element.append(
        createStyle(fill("css", variation.cssCode), nonce),
        content
      );
      markSlots(element);
      for (const script of [
        ...scripts,
        { code: fill("js", variation.jsCode) },
      ]) {
        onScript({ ...script, element });
      }
      if (signal.aborted) {
        return;
      }
      document.dispatchEvent(
        new CustomEvent("dy-rcom-rendered", {
          detail: { tagId: Number(campaign) },
        })
      );
    },
    strategyOf: (widget: string) => strategies.get(widget),
  };
};
export type Recommendations = ReturnType<typeof createRecommendations>;
