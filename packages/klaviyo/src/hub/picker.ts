import type { Fields } from "@ownside/core/values";
import type { Child } from "@ownside/widget/dom";
import { element } from "@ownside/widget/dom";

import { nextNumber } from "../forms/ids.js";
import type { Product, Variant } from "../recommendations/products.js";
import type { Hub } from "./context.js";
import { box, button, hidden, paragraph, picture } from "./parts.js";
import { createSelect } from "./select.js";
import {
  canChoose,
  chosenOf,
  firstAnswers,
  listQuestions,
  notesOf,
  readChoices,
  soldOutChoices,
  variantWith,
} from "./variants.js";

const many = 12;

interface Choice {
  color?: string | undefined;
  image?: string | undefined;
  isSoldOut: boolean;
  name: string;
}

export const priceOf = (hub: Hub, { currency, data, price }: Variant) =>
  data.priceString
    ? String(data.priceString)
    : hub.formatMoney(price, currency);

/** One option of a product, with a button for each of its values. */
const buildChoices = (
  hub: Hub,
  signal: AbortSignal,
  label: string,
  value: string,
  choices: Choice[],
  onChange: (value: string) => void
) => {
  const isPlain = choices.every(({ color, image }) => !color && !image);
  if (choices.length > many && isPlain) {
    const soldOut = hub.say("customerHub.product.actions.soldOut");
    return box(
      "k-stack k-gap-4",
      element("div", {}, label),
      createSelect(signal, {
        label,
        onChange,
        options: choices.map(({ isSoldOut, name }) => ({
          text: isSoldOut ? `${name} (${soldOut})` : name,
          value: name,
        })),
        value,
      })
    );
  }
  const group = `k-choice-${nextNumber()}`;
  return element(
    "fieldset",
    { class: "kl-hub-radio-group" },
    element("legend", {}, label),
    ...choices.map(({ color, image, isSoldOut, name }) => {
      const id = `${group}-${name}`;
      const input = element("input", {
        "aria-label": name,
        checked: name === value,
        class: "kl-hub-radio-button__input",
        id,
        name: group,
        type: "radio",
      });
      input.addEventListener("change", () => onChange(name));
      const fill = element("span", { class: "k-swatch" });
      if (color) {
        fill.style.setProperty("background", color);
      }
      const isSwatch = Boolean(color ?? image);
      return element(
        "label",
        {
          class: `kl-hub-radio-button${isSwatch ? " kl-hub-swatch-radio-button" : ""}${isSoldOut ? " k-gone" : ""}`,
          for: id,
        },
        input,
        ...(isSwatch
          ? [image ? picture(image, "", "k-swatch") : fill, hidden(name)]
          : [name])
      );
    })
  );
};

/** Lets the visitor choose a variant, and does something with it. */
export const buildPicker = (
  hub: Hub,
  signal: AbortSignal,
  product: Product,
  {
    asks = false,
    label,
    needsStock = false,
    onPick,
    start,
  }: {
    /** Whether to ask what the merchant wants to know for the cart. */
    asks?: boolean;
    label: string;
    needsStock?: boolean;
    onPick: (variant: Variant, notes: Fields) => void;
    start?: Variant | undefined;
  }
) => {
  const { say, settings } = hub;
  const choices = readChoices(product);
  const questions = asks
    ? listQuestions(product, settings.data.lineItemFields)
    : [];
  const answers = firstAnswers(questions);
  let current = start ?? product.variants[0];
  const node = box("k-picker");
  const draw = () => {
    const variant = current;
    if (!variant) {
      return;
    }
    const change = (next: Variant | undefined) => {
      current = next ?? variant;
      draw();
    };
    const soldOut = say("customerHub.product.actions.soldOut");
    const options: Child[] =
      choices.length === 0
        ? [
            createSelect(signal, {
              label: say("customerHub.product.actions.selectVariant"),
              onChange: (id) =>
                change(product.variants.find((item) => item.id === id)),
              options: product.variants.map(({ id, isAvailable, title }) => ({
                text: isAvailable ? title : `${title} (${soldOut})`,
                value: id,
              })),
              value: variant.id,
            }),
          ]
        : choices.map(({ name, values }, place) =>
            buildChoices(
              hub,
              signal,
              name,
              chosenOf(variant)[name] ?? "",
              values.map((value) => ({
                ...value,
                isSoldOut: !canChoose(
                  product,
                  choices,
                  place,
                  value.name,
                  variant
                ),
              })),
              (value) => change(variantWith(product, variant, name, value))
            )
          );
    const gone = questions.map((question) =>
      soldOutChoices(product, question, variant)
    );
    const asked = questions.map((question, place) =>
      buildChoices(
        hub,
        signal,
        question.label,
        answers[question.key] ?? "",
        question.choices.map((name) => ({
          isSoldOut: gone[place]?.has(name) ?? false,
          name,
        })),
        (value) => {
          answers[question.key] = value;
          draw();
        }
      )
    );
    const isOpen = questions.some(({ key }, place) => {
      const answer = answers[key];
      return !answer || (needsStock && gone[place]?.has(answer));
    });
    node.replaceChildren(
      box(
        "k-row k-gap-12",
        picture(
          variant.data.imageUrl ? String(variant.data.imageUrl) : product.image,
          "",
          "k-mini"
        ),
        box(
          "k-grow",
          paragraph("normal", product.name, { className: "k-clamp" }),
          paragraph("normal", priceOf(hub, variant), {
            className: "kl-hub-price",
          })
        )
      ),
      box("k-stack k-gap-12 k-choices", ...options, ...asked),
      button(label, {
        disabled: isOpen || (needsStock && !variant.isAvailable),
        isFull: true,
        onClick: () => onPick(variant, notesOf(questions, answers)),
        variant: "secondary",
      })
    );
  };
  draw();
  return node;
};
