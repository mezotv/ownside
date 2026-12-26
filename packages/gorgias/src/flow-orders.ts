import { fieldsOf, listOf, numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import type { App } from "./app.js";
import { money } from "./content.js";
import { button } from "./controls.js";
import { addressOf } from "./orders.js";

const currencyOf = (order: Fields) => fieldsOf(order.currency).code;
/** Flows give amounts in hundredths. */
const priceIn = ({ texts }: App, order: Fields, amount: Fields["amount"]) =>
  money((numberOf(amount) ?? 0) / 100, currencyOf(order), texts.language) ?? "";

/** An order in one line, which also becomes the answer of the visitor. */
export const labelOf = (app: App, order: Fields) => {
  const { texts } = app;
  const placed = new Date(textOf(order.created_datetime) ?? 0);
  const date = new Intl.DateTimeFormat(texts.language.replace("cz", "cs"), {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(placed);
  return [
    textOf(order.name) ?? "",
    priceIn(app, order, order.total_amount),
    date,
  ].join(" - ");
};

const messageOf = (message: Fields) =>
  element("p", {}, textOf(message.text) ?? "");

const dateOf = (order: Fields) =>
  new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(textOf(order.created_datetime) ?? 0));

/** Choose one of the orders. A single order is shown as well. */
export const showOrderChoice = (
  app: App,
  action: Fields,
  onChoose: (order: Fields) => void
) =>
  app.chat.showSheet(
    element("h3", {}, app.texts.portal("myOrders")),
    messageOf(fieldsOf(action.message)),
    ...listOf(action.orders)
      .map(fieldsOf)
      .map((order) => {
        const choice = button("", "entry line", () => onChoose(order));
        choice.append(
          element(
            "span",
            {},
            element("strong", {}, `Order ${textOf(order.name) ?? ""}`),
            element("span", { class: "hint" }, dateOf(order))
          ),
          element("span", {}, priceIn(app, order, order.total_amount))
        );
        return choice;
      })
  );

/** What the visitor chose, in the words that the agents get. */
const describeItems = (
  app: App,
  order: Fields,
  chosen: readonly (readonly [Fields, number])[]
) => {
  const { texts } = app;
  const total = chosen.reduce(
    (sum, [item, count]) =>
      sum +
      ((numberOf(item.total_amount) ?? 0) / (numberOf(item.quantity) || 1)) *
        count,
    0
  );
  const placed = new Date(textOf(order.created_datetime) ?? 0);
  return [
    `${texts.portal("orderNumber")}: ${textOf(order.name) ?? ""} \n`,
    `${texts.portal(chosen.length > 1 ? "selectedItems" : "selectedItem")}: \n${chosen
      .map(([item, count]) => `${count}x ${textOf(item.name) ?? ""}`)
      .join("\n")}\n`,
    `${texts.portal("total")}: ${priceIn(app, order, total)} \n`,
    `${texts.portal("orderCreated")}: ${placed.toLocaleString("en-US")}\n`,
    `${texts.portal("shippingAddress")}: ${addressOf(order)}\n`,
  ].join("\n");
};

const stepper = (sign: string, name: string) =>
  element("button", { "aria-label": name, type: "button" }, sign);

/** One item with buttons for its quantity, which starts at none. */
const itemRow = (
  app: App,
  order: Fields,
  item: Fields,
  onChange: () => void
) => {
  const most = numberOf(item.quantity) ?? 0;
  const name = textOf(item.name) ?? "";
  const [picture] = listOf(fieldsOf(item.product).images);
  const output = element("output", { "aria-label": name }, "0");
  const less = stepper("−", "decrease quantity");
  const more = stepper("+", "increase quantity");
  let count = 0;
  const set = (next: number) => {
    count = Math.min(most, Math.max(0, next));
    output.textContent = String(count);
    less.disabled = count === 0;
    more.disabled = count === most;
  };
  const change = (difference: number) => {
    set(count + difference);
    onChange();
  };
  less.addEventListener("click", () => change(-1));
  more.addEventListener("click", () => change(1));
  set(0);
  return {
    get count() {
      return count;
    },
    item,
    most,
    node: element(
      "li",
      { class: "item" },
      textOf(picture) &&
        element("img", { alt: "", loading: "lazy", src: textOf(picture) }),
      element(
        "div",
        { class: "fill" },
        element("div", {}, name),
        element(
          "div",
          { class: "hint" },
          priceIn(app, order, item.total_amount)
        ),
        element(
          "div",
          { class: "hint" },
          `${app.texts.portal("quantity")}: ${most}`
        )
      ),
      element(
        "div",
        { "aria-label": name, class: "counter", role: "group" },
        less,
        output,
        more
      )
    ),
    set,
  };
};

/** Choose items of one order, with a quantity each. */
export const showItemChoice = (
  app: App,
  action: Fields,
  onChoose: (items: Fields[], text: string) => void
) => {
  const { chat, texts } = app;
  const order = fieldsOf(action.order);
  const all = element("input", { type: "checkbox" });
  const allLabel = element("span", {});
  const rows: ReturnType<typeof itemRow>[] = [];
  const submit = button(texts.portal("selectItems"), "primary", () => {
    const chosen = rows.filter(({ count }) => count > 0);
    onChoose(
      chosen.map(({ count, item }) => ({
        external_id: item.external_id,
        name: textOf(item.name) || null,
        quantity: count,
      })),
      describeItems(
        app,
        order,
        chosen.map(({ count, item }) => [item, count])
      )
    );
  });
  const update = () => {
    const { length } = rows.filter(({ count }) => count > 0);
    all.checked = length > 0 && length === rows.length;
    all.indeterminate = length > 0 && length < rows.length;
    submit.disabled = length === 0;
    allLabel.textContent =
      length === 0
        ? texts.portal("selectAll")
        : texts.portal(
            length === 1
              ? "numberOfItemSelectedLabel"
              : "numberOfItemsSelectedLabel",
            { count: length }
          );
  };
  rows.push(
    ...listOf(order.line_items)
      .map(fieldsOf)
      .map((item) => itemRow(app, order, item, update))
  );
  all.addEventListener("change", () => {
    for (const row of rows) {
      row.set(all.checked ? row.most : 0);
    }
    update();
  });
  update();
  chat.showSheet(
    element("h3", {}, texts.portal("myItems")),
    messageOf(fieldsOf(action.message)),
    element(
      "div",
      { class: "line" },
      element(
        "span",
        {},
        element(
          "strong",
          {},
          `${texts.portal("orderNumber")} ${textOf(order.name) ?? ""}`
        ),
        element("span", { class: "hint" }, dateOf(order))
      ),
      element("span", {}, priceIn(app, order, order.total_amount))
    ),
    element("label", {}, all, " ", allLabel),
    element("ul", { class: "items" }, ...rows.map(({ node }) => node)),
    submit
  );
};
