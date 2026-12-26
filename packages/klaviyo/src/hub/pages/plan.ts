import type { Fields } from "@ownside/core/values";
import { fieldsOf, listOf, numberOf, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { idOf } from "../../forms/data.js";
import { infoCard, lastDigits, paidWith } from "../cards.js";
import { snakeCase } from "../client.js";
import type { PageContext } from "../context.js";
import type { TextName } from "../english.js";
import { linkTo } from "../goods.js";
import { drawIcon } from "../icons.js";
import { box, button, cover, heading, paragraph, picture } from "../parts.js";
import type { HubStore } from "../store.js";
import { holding, input } from "./kit.js";
import { buildLineList } from "./lines.js";
import { intervalName, planStatus } from "./plans.js";

const longestDelay = 90;
interface Change {
  asksDays?: boolean;
  body: TextName;
  confirm: TextName;
  failure: TextName;
  heading: TextName;
  path: string;
  text: TextName;
}
/** What a customer can do with a subscription. */
const changes = {
  delay: {
    asksDays: true,
    body: "customerHub.subscriptions.confirmation.delay.body",
    confirm: "customerHub.subscriptions.button.delay",
    failure: "customerHub.subscriptions.delayFailed",
    heading: "customerHub.subscriptions.confirmation.delay.heading",
    path: "delay",
    text: "customerHub.subscriptions.button.delay",
  },
  pause: {
    body: "customerHub.subscriptions.confirmation.pause.body",
    confirm: "customerHub.subscriptions.button.pause",
    failure: "customerHub.subscriptions.pauseFailed",
    heading: "customerHub.subscriptions.confirmation.pause.heading",
    path: "pause",
    text: "customerHub.subscriptions.button.pause",
  },
  resume: {
    body: "customerHub.subscriptions.confirmation.unpause.body",
    confirm: "customerHub.subscriptions.button.unpause.modal",
    failure: "customerHub.subscriptions.unpauseFailed",
    heading: "customerHub.subscriptions.confirmation.unpause.heading",
    path: "unpause",
    text: "customerHub.subscriptions.button.unpause",
  },
  sendNow: {
    body: "customerHub.subscriptions.confirmation.sendNow.body",
    confirm: "customerHub.subscriptions.button.sendNow",
    failure: "customerHub.subscriptions.sendNowFailed",
    heading: "customerHub.subscriptions.confirmation.sendNow.heading",
    path: "send-now",
    text: "customerHub.subscriptions.button.sendNow",
  },
  skip: {
    body: "customerHub.subscriptions.confirmation.skip.body",
    confirm: "customerHub.subscriptions.button.skip",
    failure: "customerHub.subscriptions.skipFailed",
    heading: "customerHub.subscriptions.confirmation.skip.heading",
    path: "skip",
    text: "customerHub.subscriptions.button.skip",
  },
} satisfies Record<string, Change>;

/** How many days the next shipment waits. */
const createDays = (label: string) => {
  const node = input({
    "aria-label": label,
    inputmode: "numeric",
    pattern: "[0-9]*",
    type: "text",
    value: "1",
  });
  const read = () => Math.trunc(Number(node.value)) || 0;
  const write = (days: number) => {
    node.value = String(Math.min(longestDelay, Math.max(1, days)));
  };
  node.addEventListener("beforeinput", (event) => {
    if (event.data && /\D/u.test(event.data)) {
      event.preventDefault();
    }
  });
  node.addEventListener("blur", () => write(read()));
  node.addEventListener("keydown", (event) => {
    const step = { ArrowDown: -1, ArrowUp: 1 }[event.key];
    if (step) {
      event.preventDefault();
      write(read() + step);
    }
  });
  const stepper = (icon: "down" | "up", step: number) => {
    const control = element(
      "button",
      { "aria-hidden": "true", tabindex: -1, type: "button" },
      drawIcon(icon, 16)
    );
    control.addEventListener("click", () => write(read() + step));
    return control;
  };
  return {
    node: box(
      "k-days",
      node,
      element("span", { class: "k-secondary" }, label),
      box("k-steppers", stepper("up", 1), stepper("down", -1))
    ),
    read,
  };
};

const detailsOf = ({ hub }: PageContext, id: string) =>
  hub.store.keyed(`subscription ${id}`, () =>
    hub.client.mine(`subscriptions/${encodeURIComponent(id)}/details`)
  );
const statusOf = (store: HubStore, context: PageContext) =>
  store.keyed("subscription app", () =>
    context.hub.client.appStatus("subscription")
  );

/** Ask before a subscription changes. */
const ask = (
  context: PageContext,
  change: Change,
  plan: Fields,
  id: string,
  place: HTMLElement
) => {
  const { hub, signal } = context;
  const { client, say } = hub;
  const days = change.asksDays
    ? createDays(say("customerHub.subscriptions.confirmation.days"))
    : undefined;
  const close = () => place.replaceChildren();
  const cancel = button(say("customerHub.subscriptions.button.cancel"), {
    isFull: true,
    onClick: close,
    variant: "secondary",
  });
  const send = () => {
    if (change.path === "skip") {
      return client.askAsMember("subscriptions/skip", {
        body: { charge_id: plan.chargeId ?? "", purchase_item_id: id },
        method: "POST",
      });
    }
    const path = `subscriptions/${encodeURIComponent(id)}/${change.path}`;
    return client.askAsMember(
      path,
      days
        ? {
            body: fieldsOf(snakeCase({ daysToDelay: days.read() })),
            method: "POST",
          }
        : { method: "POST" }
    );
  };
  const confirm = button(say(change.confirm), {
    isFull: true,
    onClick: () => {
      void holding(confirm, signal, () =>
        holding(cancel, signal, async () => {
          try {
            await send();
          } catch {
            hub.toast(say(change.failure), { icon: "bad" });
            return;
          }
          close();
          await detailsOf(context, id).refresh();
        })
      );
    },
  });
  place.replaceChildren(
    box(
      "k-shade",
      box(
        "k-panel",
        heading(3, say(change.heading), { className: "k-spaced" }),
        paragraph("small", say(change.body), { className: "k-spaced" }),
        days?.node,
        box(
          "k-row k-gap-12 k-panel-actions",
          box("k-grow", cancel),
          box("k-grow", confirm)
        )
      )
    )
  );
};

const drawTop = (
  context: PageContext,
  plan: Fields,
  id: string,
  place: HTMLElement
) => {
  const { hub } = context;
  const { say, session, store } = hub;
  const isActive = plan.status === "active";
  const change = (
    name: keyof typeof changes,
    isPrimary = false,
    disabled = false
  ) =>
    button(say(changes[name].text), {
      disabled,
      isFull: true,
      onClick: () => ask(context, changes[name], plan, id, place),
      variant: isPrimary ? "primary" : "secondary",
    });
  const { subscriptionLink } = store.profile;
  const edit = () =>
    subscriptionLink
      ? button(say("customerHub.subscriptions.manage.editSubscriptionButton"), {
          href: textOf(fieldsOf(subscriptionLink).subscriptionUrl),
          isFull: true,
          variant: "secondary",
        })
      : undefined;
  const actions = isActive
    ? [
        change("sendNow", false, !plan.shouldEnableSendNow),
        change("delay"),
        change("skip"),
        plan.supportsPause ? change("pause") : undefined,
        edit(),
      ]
    : [change("resume", true), edit()];
  const hasActions = isActive || plan.status === "paused";
  return box(
    "kl-hub-subscription-summary__top k-center",
    heading(2, say(planStatus(plan.status)), {
      className: plan.status === "paused" ? "k-accent" : "",
    }),
    box(
      "k-after",
      paragraph(
        "small",
        say("customerHub.subscriptions.manage.shippingInterval", {
          count: plan.billingPolicyIntervalCount,
          interval: say(intervalName(plan.billingPolicyInterval)),
        })
      ),
      isActive
        ? paragraph("small", [
            element(
              "span",
              {},
              say("customerHub.subscriptions.manage.nextShipment")
            ),
            element(
              "b",
              {},
              hub.formatDate(plan.nextBillingDate, {
                day: "numeric",
                month: "long",
                weekday: "long",
              })
            ),
          ])
        : undefined
    ),
    hasActions && session.token
      ? box("k-stack k-gap-12", ...actions)
      : undefined
  );
};

const nameLine = ({ productTitle, productVariantTitle }: Fields) =>
  [productTitle, productVariantTitle].filter(Boolean).join(" - ");

const drawLine = ({ hub }: PageContext, line: Fields) =>
  box(
    "k-line",
    picture(
      textOf(line.imageSrc),
      textOf(line.productTitle) ?? "",
      "k-picture"
    ),
    box(
      "k-grow",
      paragraph(
        "large",
        hub.say("customerHub.subscriptions.manage.quantity", {
          count: numberOf(line.quantity) ?? 1,
          itemName: nameLine(line),
        })
      ),
      paragraph(
        "normal",
        hub.formatMoney(Number(line.price), line.currencyCode),
        {
          className: "kl-hub-price",
        }
      )
    )
  );

const joined = (parts: (string | undefined)[], mark: string) =>
  parts.filter(Boolean).join(mark);

const drawCards = (context: PageContext, plan: Fields) => {
  const { hub } = context;
  const { say, session, store } = hub;
  const lines = listOf(plan.subscriptionLines).map(fieldsOf);
  const address = fieldsOf(plan.shippingAddress);
  const payment = fieldsOf(plan.paymentMethod);
  const { subscriptionLink } = store.profile;
  const edit = () =>
    subscriptionLink
      ? linkTo(
          textOf(fieldsOf(subscriptionLink).subscriptionUrl),
          [say("customerHub.subscriptions.manage.editSubscription")],
          { class: "k-edit" }
        )
      : undefined;
  const isMember = Boolean(session.token);
  const [first, last, address1, address2, city, province, zip, country] = [
    "firstName",
    "lastName",
    "address1",
    "address2",
    "city",
    "province",
    "zip",
    "country",
  ].map((name) => textOf(address[name]));
  const written = [
    joined([first, last], " "),
    address1,
    address2,
    joined([city, province], ", "),
    zip,
    country,
  ].filter(Boolean);
  return box(
    "kl-hub-subscriptions-summary__cards k-stack k-gap-16",
    lines.length > 0
      ? infoCard(say("customerHub.subscriptions.manage.inThisSubscription"), [
          buildLineList(lines.map((line) => drawLine(context, line))),
        ])
      : undefined,
    isMember
      ? infoCard(
          say("customerHub.subscriptions.manage.shippingInfo"),
          written.map((line) => paragraph("normal", line)),
          { action: edit() }
        )
      : undefined,
    isMember
      ? infoCard(
          say("customerHub.subscriptions.manage.payment"),
          [
            payment.brand && payment.lastDigits
              ? paidWith(
                  say("customerHub.card.companyAndLastFourDigits", {
                    company: payment.brand,
                    digits: lastDigits(idOf(payment.lastDigits)),
                  })
                )
              : element(
                  "span",
                  {},
                  say("customerHub.subscriptions.manage.noPayment")
                ),
          ],
          { action: edit() }
        )
      : undefined
  );
};

/** One subscription, with what can be done about it. */
export const buildPlan = (context: PageContext) => {
  const {
    hub,
    live,
    parts: [id = ""],
  } = context;
  const { store } = hub;
  const details = detailsOf(context, id);
  const app = statusOf(store, context);
  const place = box("k-contents");
  return box(
    "k-pad-page kl-hub-subscription-summary",
    place,
    live([details, app, store.get("profile")], () => {
      if (details.status === "loading" || app.status === "loading") {
        return [cover()];
      }
      const plan = fieldsOf(
        fieldsOf(fieldsOf(details.data).subscriptions).subscription
      );
      if (!fieldsOf(app.data).enabled || !plan.status) {
        queueMicrotask(() => hub.replace("/orders"));
        return [];
      }
      return [drawTop(context, plan, id, place), drawCards(context, plan)];
    })
  );
};
