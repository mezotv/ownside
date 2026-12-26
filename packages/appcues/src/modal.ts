import { later } from "@ownside/core/client";
import { fieldsOf, listOf, parseFields, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { topic } from "./bus.js";
import { activity } from "./events.js";
import type { FlowChild } from "./flow.js";
import type { FormField } from "./forms.js";
import {
  describeField,
  profileOf,
  readForm,
  showProblems,
  validate,
  wireForm,
} from "./forms.js";
import type { Hub } from "./hub.js";
import { readMarkup, wireLinks } from "./markup.js";
import { mount } from "./mount.js";
import {
  fillFrame,
  focusOn,
  frameNode,
  node,
  onPress,
  place,
  returnFocus,
  tabStops,
} from "./nodes.js";
import type { StepContext, StepFactory } from "./runs.js";
import { legacySheet, modalSheet } from "./sheets.js";

/** What the visitor read on the button that they used. */
export const textOfEvent = ({ target }: Event) =>
  target && "textContent" in target ? String(target.textContent) : "";
export const isElement = (target: EventTarget | null): target is Element =>
  target !== null && "closest" in target;

/** What links in any content can do besides moving to another page. */
export const contentActions = (
  hub: Hub,
  host: StepContext["host"],
  child: string
) => ({
  link(event: Event, address: string) {
    host.interact(child, address, { text: textOfEvent(event) }, "link");
  },
  nextContent: host.nextContent,
  profile(properties: Fields) {
    const { userId: _userId, ...rest } = properties;
    hub.mergeUser(rest);
    hub.send({ properties: rest, trigger: true });
  },
  show: host.show,
  track(name: string, properties: Fields) {
    hub.send({ events: [activity(name, properties)], trigger: true });
  },
});

interface Button {
  align: string;
  style: Fields | undefined;
  text: string;
  type: string;
}
const buttonsOf = ({ data }: FlowChild): Button[] => {
  const written = listOf(data.step_buttons).map(fieldsOf);
  const entries =
    written.length > 0
      ? written
      : [
          { align: "RIGHT", text: data.next_text, type: "NEXT" },
          { align: "LEFT", text: data.prev_text, type: "BACK" },
        ];
  return entries
    .filter((entry: Fields) => entry.isVisible !== false)
    .map((entry: Fields) => ({
      align: String(entry.align),
      style: parseFields(textOf(entry.style)),
      text: textOf(entry.text) ?? "",
      type: String(entry.type),
    }));
};
const plainText = (html: string) => readMarkup(html).content.textContent ?? "";

/** Let Tab stay inside the frame while a dialog is open. */
export const keepTab = (target: Document) => {
  target.addEventListener("keydown", (event) => {
    if (event.key !== "Tab") {
      return;
    }
    const stops = tabStops(target);
    const index = stops.findIndex((stop) => stop.matches(":focus"));
    const [first] = stops;
    const last = stops.at(-1);
    if (event.shiftKey ? index <= 0 : index === stops.length - 1) {
      event.preventDefault();
      (event.shiftKey && index === -1 ? last : first)?.focus();
    }
  });
};
/** Call a task on Escape, wherever the focus is. */
export const onEscape = (
  signal: AbortSignal,
  documents: Document[],
  task: () => void
) => {
  for (const target of documents) {
    target.addEventListener(
      "keyup",
      ({ key }) => {
        if (key === "Escape") {
          task();
        }
      },
      { capture: true, signal }
    );
  }
};

/** Show the pages of a modal, slideout or full-screen step. */
export const createModal: StepFactory = ({
  flow,
  host,
  hub,
  signal,
  step,
  theme,
}: StepContext) => {
  const { children } = step;
  const pattern = textOf(step.attributes.pattern_type) ?? "modal";
  const position = textOf(step.attributes.position);
  const { backdrop, skippable } = step.attributes;
  const isFull =
    Boolean(backdrop) || ["fullscreen", "left", "modal"].includes(pattern);
  const isSmall = !["fullscreen", "left", "modal"].includes(pattern);
  const isLegacy = flow.format === 1;
  const before = document.activeElement;
  const answers = new Map<string, FormField[]>();
  let current = 0;
  const child = () => children[current]?.id;

  const frame = frameNode();
  place(frame, { display: "block", height: "100%", width: "100%" });
  const container = node(
    "appcues-container",
    {
      class: `appcues-ontop${isFull ? " appcues-fullscreen" : ""} apc-hidden appcues--theme-${theme.id}`,
      "data-pattern-type": pattern,
      "data-position": position,
      tabindex: 0,
    },
    frame
  );
  place(container, {
    opacity: "0",
    visibility: "hidden",
    ...(isFull ? null : { height: "150px", width: "400px" }),
  });
  const bar = node("div", {
    "aria-label": "current step",
    "aria-valuemax": children.length,
    "aria-valuemin": 1,
    class: "appcues-progress-bar appcues-progress-bar-success",
    role: "progressbar",
  });
  const turned = topic<number>();
  let page = node("cue");
  const skip = () => host.skip(child());
  const close = node(
    "a",
    {
      "aria-label": "Close modal",
      "data-step": "skip",
      role: "button",
      tabindex: 0,
    },
    "×"
  );
  onPress(close, skip);
  const parts = [
    step.attributes.is_progress_bar_hidden
      ? null
      : node("div", { class: "appcues-progress" }, bar),
    skippable ? node("div", { class: "appcues-skip" }, close) : null,
    page,
  ];
  const root = node(
    "appcues",
    {
      class: "active apc-hidden",
      "data-pattern-type": pattern,
      "data-position": isSmall ? position : undefined,
    },
    ...(isSmall
      ? [
          node(
            "modal-container",
            { class: isFull ? "fullscreen" : null },
            ...parts
          ),
        ]
      : parts)
  );
  root.classList.toggle("fullscreen", isFull);
  if (isSmall) {
    place(root, { overflow: "auto" });
  }
  root.addEventListener("click", ({ target }) => {
    if (target === root && skippable && pattern !== "fullscreen") {
      skip();
    }
  });
  const shade = isFull
    ? node("div", {
        class: "appcues-backdrop apc-hidden",
        "data-pattern-type": pattern,
      })
    : null;

  const section = () => page.querySelector("section");
  const open = (index: number) => {
    const next = children[index];
    if (next) {
      current = index;
      turned.emit(index);
      host.activate(next.id);
    }
  };
  const leaveTo = (
    event: Event | undefined,
    index: number,
    destination: string
  ) => {
    const from = child();
    const text = event ? { text: textOfEvent(event) } : {};
    host.interact(from, destination, text);
    if (from) {
      host.deactivate(from);
    }
    open(index);
  };
  const finish = (event: Event | undefined, endFlow = false) => {
    const from = child();
    const text = event ? { text: textOfEvent(event) } : {};
    host.interact(from, endFlow ? "end-flow" : "end", text);
    if (from) {
      host.deactivate(from);
    }
    host.complete(endFlow);
  };

  /** Send the form of the page, then go on. */
  const submit = (task: () => void, ignoreProblems = false) => {
    const target = section();
    const from = child();
    if (!target?.querySelector(".form-field") || !from) {
      task();
      return;
    }
    const { fields, id } = readForm(target);
    answers.set(from, fields);
    const problems = validate(fields);
    if (problems.size > 0 && !ignoreProblems) {
      showProblems(target, problems);
      return;
    }
    if (!fields.some(({ value }) => value)) {
      task();
      return;
    }
    const response = fields.map(describeField);
    const base = { category: "form", formId: id };
    const more = { ...base, submissionId: host.journal.submissionId() };
    const report = (name: string, interaction: Fields) =>
      host.journal.event(name, step, from, {
        interaction,
        interactionType: "submit",
      });
    host.journal.report([
      report("step_interacted", { ...base, response }),
      report("form_submitted", { ...more, response }),
      ...response.map((field) =>
        report("form_field_submitted", { ...more, ...field })
      ),
    ]);
    task();
    hub.send({ properties: profileOf(fields.filter(({ label }) => label)) });
  };
  /** Links that only send data still check the form first. */
  const check = (task: () => void, ignoreProblems: boolean) => {
    const target = section();
    if (
      ignoreProblems ||
      !target?.querySelector(".form-field") ||
      validate(readForm(target).fields).size === 0
    ) {
      task();
    }
  };
  const isLast = () => current === children.length - 1;
  const advance = (event?: Event) =>
    submit(() => {
      if (isLast()) {
        finish(event);
      } else {
        leaveTo(event, current + 1, "next");
      }
    });
  const back = (event: Event) => leaveTo(event, current - 1, "previous");
  const move = (event: Event, target: string) => {
    if (/^\d+$/u.test(target)) {
      submit(() => leaveTo(event, Number(target), `step_${Number(target)}`));
    } else if (target === "next") {
      advance(event);
    } else if (target === "prev") {
      back(event);
    } else if (target === "end") {
      finish(event);
    } else if (target === "skip") {
      skip();
    } else if (target === "end-flow" || target === "skip-and-end-flow") {
      submit(() => finish(event, true), target === "skip-and-end-flow");
    }
  };
  const leaving = new Set([
    "end",
    "end-flow",
    "prev",
    "skip",
    "skip-and-end-flow",
  ]);

  const button = ({ style, text, type }: Button, isNext: boolean) => {
    const fallback = isLast() ? "OK, got it" : "Next";
    const goesNext = isLast() ? "end" : "next";
    const created = node(
      "a",
      {
        class: `appcues-button${isNext ? " appcues-button-success" : ""}`,
        "data-step": isNext ? goesNext : "prev",
        role: "button",
        tabindex: 0,
      },
      plainText(text) || (isNext ? fallback : "Back")
    );
    for (const [name, value] of Object.entries(style ?? {})) {
      const property = name.replaceAll(
        /[A-Z]/gu,
        (letter) => `-${letter.toLowerCase()}`
      );
      created.style.setProperty(property, String(value));
    }
    if (!isNext && current === 0) {
      created.style.display = "none";
    }
    if (type === "NEXT") {
      onPress(created, advance);
    } else if (type === "BACK") {
      onPress(created, back);
    }
    return created;
  };
  const actions = (item: FlowChild) => {
    const { data } = item;
    const buttons = buttonsOf(item);
    const pick = (side: string) =>
      buttons
        .filter(({ align }) => align === side)
        .map((entry) => button(entry, side === "RIGHT"));
    const noNext = Boolean(data.next_button_hidden);
    const noBack = Boolean(data.prev_button_hidden || data.is_button_centered);
    const right = [
      "appcues-actions-right",
      noBack ? "appcues-actions-full-row" : "",
      data.is_button_centered ? "appcues-actions-align-center" : "",
    ];
    return node(
      "div",
      { class: `appcues-actions${data.actions_hidden ? " hidden" : ""}` },
      noBack
        ? null
        : node(
            "div",
            {
              class: `appcues-actions-left${noNext ? " appcues-actions-full-row" : ""}`,
            },
            ...pick("LEFT")
          ),
      noNext
        ? null
        : node(
            "div",
            { class: right.filter(Boolean).join(" ") },
            ...pick("RIGHT")
          )
    );
  };
  const draw = (index: number) => {
    const item = children[index];
    if (!item) {
      return;
    }
    for (const [position_, _] of children.entries()) {
      root.classList.toggle(`cue-step-${position_}`, position_ === index);
    }
    const done = Math.round(((index + 1) / children.length) * 1000) / 10;
    bar.setAttribute("aria-valuenow", String(index + 1));
    bar.setAttribute(
      "aria-valuetext",
      `You are on step ${index + 1} of ${children.length}`
    );
    place(bar, { width: `${done}%` });
    const { content } = readMarkup(item.html);
    const body = node(
      "section",
      {
        "aria-describedby": "pattern-title",
        "aria-modal": String(isFull),
        role: "dialog",
        tabindex: -1,
      },
      content
    );
    const own = contentActions(hub, host, item.id);
    wireLinks(body, {
      ...own,
      link: (event, address) => own.link(event, address),
      move,
      profile: (_event, properties, target) =>
        check(() => own.profile(properties), leaving.has(target)),
      show: (id) => submit(() => own.show(id)),
      track: (_event, name, properties, target) =>
        check(() => own.track(name, properties), leaving.has(target)),
    });
    const classes = [
      "active",
      item.data.actions_hidden ? "appcues-actions-hidden" : "",
      isLegacy ? "" : "full-buttons",
    ];
    const drawn = node(
      "cue",
      { class: classes.filter(Boolean).join(" ") },
      body,
      isLegacy ? actions(item) : null
    );
    page.replaceWith(drawn);
    page = drawn;
    wireForm(body, answers.get(item.id) ?? [], () => advance());
    later(signal, 500, () => {
      if (
        body.isConnected &&
        !body.contains(body.ownerDocument.activeElement)
      ) {
        focusOn(tabStops(body)[0] ?? body);
      }
    });
  };
  turned.on(signal, draw);

  const rules = children.map(({ html }) => readMarkup(html).rules).join(" ");
  const sheets = [modalSheet, isLegacy ? legacySheet : "", theme.sheet, rules];
  const resize = () => {
    const box = root.querySelector("modal-container")?.getBoundingClientRect();
    if (box && box.height > 2 && !isFull) {
      place(container, {
        height: `${Math.ceil(box.height)}px`,
        width: `${Math.ceil(box.width)}px`,
      });
    }
  };
  draw(0);
  const holder = mount(hub.site, container);
  fillFrame(frame, sheets, shade ? [shade, root] : [root], (target) => {
    keepTab(target);
    if (skippable) {
      onEscape(signal, [document, target], skip);
    }
    const content = root.querySelector("modal-container");
    if (content && !isFull) {
      const observer = new ResizeObserver(resize);
      observer.observe(content);
      signal.addEventListener("abort", () => observer.disconnect());
    }
  });
  if (isFull) {
    document.body.classList.add("appcues-noscroll");
  }
  host.ready();

  const hidden = (value: boolean) => {
    for (const item of [container, root, shade]) {
      item?.classList.toggle("apc-hidden", value);
    }
  };
  return {
    begin() {
      const [first] = children;
      if (first) {
        host.activate(first.id);
      }
      focusOn(frame);
    },
    leave: () => hidden(true),
    remove() {
      holder.remove();
      document.body.classList.remove("appcues-noscroll");
      returnFocus(before);
    },
    reveal() {
      container.style.removeProperty("opacity");
      container.style.removeProperty("visibility");
      hidden(false);
      resize();
    },
  };
};
