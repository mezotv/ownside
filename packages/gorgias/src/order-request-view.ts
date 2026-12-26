import {
  fieldsOf,
  isFlag,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { paths } from "./app.js";
import type { App, OpenView } from "./app.js";
import { button } from "./controls.js";
import { itemsOf, sendRequest } from "./orders.js";
import type { OrderFlow } from "./orders.js";

const requestOf = (state: Fields, flow: OrderFlow) => {
  const fulfillment = fieldsOf(state.fulfillment);
  return { flow, fulfillment, order: fieldsOf(state.order) };
};
const answerOf = (action: Fields) => {
  const content = fieldsOf(action.responseMessageContent);
  return textOf(content.text) || textOf(content.html) ? content : undefined;
};
const namesOf = (fulfillment: Fields) =>
  element(
    "ul",
    { class: "items" },
    ...itemsOf(fulfillment).map((item) =>
      element(
        "li",
        {},
        `${item.quantity}x ${textOf(item.name) ?? textOf(item.title) ?? ""}`
      )
    )
  );

/** Choose what is wrong with a shipment. */
export const openReportView: OpenView = (app, state) => {
  const { chat, texts } = app;
  const request = requestOf(state, "REPORT_ISSUE");
  const { flows } = request.fulfillment;
  const choose = (reason: Fields) => {
    const action = fieldsOf(reason.action);
    const answer = answerOf(action);
    if (answer && action.showHelpfulPrompt === true) {
      app.go(paths.reported, {
        fulfillment: request.fulfillment,
        order: request.order,
        reason,
      });
      return;
    }
    sendRequest(app, {
      ...request,
      automated: answer && {
        ...answer,
        ...(isFlag(action.showHelpfulPrompt) && {
          showHelpfulPrompt: action.showHelpfulPrompt,
        }),
      },
      reason,
    });
  };
  const reasons = listOf(fieldsOf(flows).report_issue_reasons).map(fieldsOf);
  chat.showSheet(
    element("h3", {}, texts.portal("whatIsWrongWithOrder")),
    ...reasons.map((reason) =>
      button(texts.named(textOf(reason.reasonKey) ?? ""), "secondary", () =>
        choose(reason)
      )
    )
  );
  return { title: "Report issue" };
};

/** Ask to cancel a shipment. */
export const openCancelView: OpenView = (app, state) => {
  const { chat, texts } = app;
  const request = requestOf(state, "CANCEL");
  const { flows } = request.fulfillment;
  const answer = answerOf(fieldsOf(fieldsOf(flows).cancel_order_action));
  chat.showSheet(
    element("h3", {}, texts.portal("cancelFulfillment")),
    namesOf(request.fulfillment),
    button(texts.portal("requestCancellation"), "primary", () =>
      sendRequest(app, { ...request, automated: answer })
    )
  );
  return { title: "Cancel order" };
};

/** Items of a shipment with a chosen quantity each. */
const chooseItems = (
  { texts }: App,
  fulfillment: Fields,
  onChange: (items: Fields[]) => void
) => {
  const chosen = new Map<Fields, number>();
  const items = itemsOf(fulfillment);
  const all = element("input", { type: "checkbox" });
  const update = () => {
    all.checked = chosen.size === items.length;
    all.indeterminate = chosen.size > 0 && chosen.size < items.length;
    onChange([...chosen].map(([item, quantity]) => ({ ...item, quantity })));
  };
  const rows = items.map((item) => {
    const name = textOf(item.name) ?? textOf(item.title) ?? "";
    const most = Math.max(1, numberOf(item.quantity) ?? 1);
    const box = element("input", { type: "checkbox" });
    const count = element("output", {}, String(most));
    let quantity = most;
    const setQuantity = (next: number) => {
      quantity = Math.min(most, Math.max(1, next));
      count.textContent = String(quantity);
      if (box.checked) {
        chosen.set(item, quantity);
        update();
      }
    };
    const set = (checked: boolean) => {
      box.checked = checked;
      if (checked) {
        chosen.set(item, quantity);
      } else {
        chosen.delete(item);
      }
    };
    box.addEventListener("change", () => {
      set(box.checked);
      update();
    });
    const label = texts.portal("quantity");
    return {
      node: element(
        "li",
        { class: "row" },
        element("label", {}, box, ` ${name}`),
        element(
          "span",
          { "aria-label": label, class: "steps", role: "group" },
          button(
            "−",
            "plain",
            () => setQuantity(quantity - 1),
            `${label} − ${name}`
          ),
          count,
          button(
            "+",
            "plain",
            () => setQuantity(quantity + 1),
            `${label} + ${name}`
          )
        )
      ),
      set,
    };
  });
  all.addEventListener("change", () => {
    for (const { set } of rows) {
      set(all.checked);
    }
    update();
  });
  return element(
    "div",
    {},
    element("label", {}, all, ` ${texts.portal("selectAll")}`),
    element("ul", { class: "items" }, ...rows.map(({ node }) => node))
  );
};

/** Returns that another service of the store handles on its own page. */
const showReturnPage = (app: App, order: Fields, signal: AbortSignal) => {
  const { chat, portal, texts } = app;
  const status = element("p", { "aria-live": "polite" });
  const follow = async (open: HTMLButtonElement) => {
    open.disabled = true;
    const link = await portal.deepLink(order);
    if (signal.aborted) {
      return;
    }
    open.disabled = false;
    if (link && URL.parse(link)?.protocol === "https:") {
      window.open(link, "_blank", "noopener");
      status.textContent = texts.portal("completeReturnDeepLink");
    } else {
      status.textContent = texts.portal("errorGeneratingReturnPortalLink");
    }
  };
  const open = button(texts.portal("goToReturnPortal"), "primary", () => {
    void follow(open);
  });
  chat.showSheet(element("h3", {}, texts.portal("returnOrder")), open, status);
};

/** Ask to return items of a shipment. */
export const openReturnView: OpenView = (app, state, signal) => {
  const { chat, texts } = app;
  const title = "Return order";
  const request = requestOf(state, "RETURN");
  const { flows } = request.fulfillment;
  const action = fieldsOf(fieldsOf(flows).return_order_action);
  if (action.type === "loop_returns") {
    showReturnPage(app, request.order, signal);
    return { title };
  }
  const answer = answerOf(action);
  let items: Fields[] = [];
  const submit = button(texts.portal("requestReturn"), "primary", () =>
    sendRequest(app, {
      ...request,
      automated: answer,
      items,
    })
  );
  submit.disabled = true;
  const choice = chooseItems(app, request.fulfillment, (chosen) => {
    items = chosen;
    submit.disabled = chosen.length === 0;
  });
  chat.showSheet(
    element("h3", {}, texts.portal("returnItems")),
    choice,
    submit
  );
  return { title };
};
