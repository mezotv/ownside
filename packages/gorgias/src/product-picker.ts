import type { Fields } from "@ownside/core/values";
import { numberOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import type { App } from "./app.js";
import { money } from "./content.js";
import {
  choicesOf,
  isAvailable,
  optionsOf,
  plansOf,
  priceOf,
  variantsOf,
  variantWith,
} from "./product-data.js";

const mostButtons = 4;
const longestButton = 20;

interface Options {
  app: App;
  currency: string | undefined;
  details: Fields;
  /** Start with this variant instead of the first available one. */
  first?: number | undefined;
}
interface Redraw {
  run?: () => void;
}

/** Let the visitor choose a variant and a subscription. Its node reports each `change`. */
export const createPicker = (options: Options) => {
  const { app, currency, details, first } = options;
  const variants = variantsOf(details);
  const requiresPlan = details.requires_selling_plan === true;
  let variant =
    variants.find(({ id }) => first !== undefined && id === first) ??
    variants.find(({ available }) => available === true) ??
    variants[0] ??
    {};
  let plan: number | null = null;
  const node = element("div", { class: "picker" });
  const valuesNow = () => choicesOf(details, variant).map(({ value }) => value);
  const groupsNow = () =>
    plansOf(details, variant, app.texts.app("subscribeAndSaveLabel"));
  const settlePlan = () => {
    const groups = groupsNow();
    const isOffered = groups.some(({ plans }) =>
      plans.some(({ id }) => id === plan)
    );
    if (!isOffered) {
      plan = requiresPlan ? (groups[0]?.plans[0]?.id ?? null) : null;
    }
  };
  const redraw: Redraw = {};
  const change = () => {
    settlePlan();
    redraw.run?.();
  };

  const choose = (index: number, value: string) => {
    const found = variantWith(details, valuesNow().with(index, value), index);
    if (found) {
      variant = found;
      change();
    }
  };
  const drawOption = ({
    index,
    name,
    values,
  }: ReturnType<typeof optionsOf>[number]) => {
    const chosen = valuesNow();
    const current = chosen[index] ?? "";
    const isLong =
      values.length > mostButtons ||
      values.some((value) => value.length > longestButton);
    const legend = element("legend", {}, `${name}: ${current}`);
    if (isLong) {
      const select = element(
        "select",
        { "aria-label": name, "data-option": index },
        ...values.map((value) =>
          element("option", { selected: value === current, value }, value)
        )
      );
      select.addEventListener("change", () => choose(index, select.value));
      return element("fieldset", {}, legend, select);
    }
    return element(
      "fieldset",
      {},
      legend,
      element(
        "div",
        { class: "row" },
        ...values.map((value) => {
          const input = element("input", {
            checked: value === current,
            class: "visually-hidden",
            "data-option": `${index}:${value}`,
            name: `option-${index}`,
            type: "radio",
            value,
          });
          input.addEventListener("change", () => choose(index, value));
          const isOffered = isAvailable(details, chosen, index, value);
          return element(
            "label",
            { class: isOffered ? "chip" : "chip unavailable" },
            input,
            value
          );
        })
      )
    );
  };
  const drawPlan = (id: number | null, label: string, saving?: string) => {
    const input = element("input", {
      checked: id === plan,
      "data-option": `plan:${id ?? ""}`,
      name: "plan",
      type: "radio",
      value: id ?? "",
    });
    input.addEventListener("change", () => {
      plan = id;
      change();
    });
    return element(
      "label",
      { class: "choice" },
      input,
      label,
      saving ? element("span", { class: "hint" }, saving) : undefined
    );
  };
  const drawPlans = () => {
    const groups = groupsNow();
    if (groups.length === 0) {
      return [];
    }
    return [
      ...(requiresPlan ? [] : [drawPlan(null, "One-time purchase")]),
      ...groups.map(({ name, plans }) =>
        element(
          "fieldset",
          {},
          element("legend", {}, name),
          ...plans.map(({ id, name: label, saving }) =>
            drawPlan(id, label, saving)
          )
        )
      ),
    ];
  };
  redraw.run = () => {
    const root = node.getRootNode();
    const active = root instanceof ShadowRoot ? root.activeElement : null;
    const focused =
      active instanceof HTMLElement && node.contains(active)
        ? active.dataset.option
        : undefined;
    node.replaceChildren(
      ...optionsOf(details)
        .filter(({ values }) => values.length > 1)
        .map(drawOption),
      ...drawPlans()
    );
    if (focused !== undefined) {
      node
        .querySelector<HTMLElement>(`[data-option="${CSS.escape(focused)}"]`)
        ?.focus({ preventScroll: true });
    }
  };
  settlePlan();
  redraw.run();

  return {
    get canAdd() {
      return (
        variant.available === true &&
        numberOf(variant.id) !== undefined &&
        !(requiresPlan && plan === null)
      );
    },
    node,
    get plan() {
      return plan;
    },
    /** Draw the price of the current choice. */
    price() {
      const { before, price } = priceOf(variant, plan);
      return element(
        "span",
        { class: "price" },
        before === undefined
          ? undefined
          : element("s", {}, money(before, currency, app.texts.language)),
        " ",
        money(price, currency, app.texts.language)
      );
    },
    get variant() {
      return variant;
    },
  };
};
export type Picker = ReturnType<typeof createPicker>;
