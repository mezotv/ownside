import { later } from "@ownside/core/client";
import { textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { topic } from "./bus.js";
import { toActivity } from "./events.js";
import type { FlowChild } from "./flow.js";
import { flowEvents } from "./flow.js";
import { mount } from "./mount.js";
import {
  fillFrame,
  frameNode,
  holdFocus,
  nextFrame,
  node,
  onPress,
  place,
  returnFocus,
} from "./nodes.js";
import type { StepFactory } from "./runs.js";
import { surveySheet } from "./sheets.js";

const collapseTime = 500;
const toastTime = 5000;
const textLimit = 500;
const property = (name: string) => `_appcuesSatisfaction_${name}`;

interface State {
  collapsed: boolean;
  /** The visitor closed the survey without an answer. */
  isLater: boolean;
  feedback: string;
  index: number;
  submitted?: "qualitative" | "quantitative" | undefined;
  toast: boolean;
}

const brightness = (color: string) => Number(`0x${color.replace("#", "")}`);
const colorsOf = ({ data }: FlowChild) => {
  const background = textOf(data.background_color) || "#FFFFFF";
  const foreground = textOf(data.foreground_color) || "#000000";
  return {
    action: {
      "background-color": textOf(data.foreground_color) || "#FFFFFF",
      color: textOf(data.background_color) || "#000000",
    },
    box: { "background-color": background, color: foreground },
    field:
      brightness(background) < brightness(foreground) ? "#FFFFFF" : "#000000",
  };
};
/** The frame covers only what is visible, so that the page can be used. */
const frameSize = ({ collapsed, isLater, submitted, toast }: State) => {
  if (!collapsed || isLater) {
    return { height: "0px", margin: "0px", width: "100%" };
  }
  if (toast) {
    return { height: "40px", margin: "0px", width: "100%" };
  }
  return submitted === "qualitative"
    ? { height: "0px", margin: "296px", width: "0px" }
    : { height: "40px", margin: "296px", width: "125px" };
};
const hint = (name: string, written: string | undefined, text: string) =>
  node("label", { class: `${name}-hint` }, written || text);
const closeButton = (id: string | null, text: string) =>
  node(
    "a",
    { class: "ask-me-later", id, role: "button", tabindex: 0 },
    node("div", { class: "close-icon" }, "✕"),
    node("div", { class: "ask-me-later-text" }, text)
  );

/** Ask for a score from 0 to 10, then for the reason. */
export const createSurvey: StepFactory = ({
  flow,
  host,
  hub,
  signal,
  step,
}) => {
  const { children } = step;
  const before = document.activeElement;
  const events = flowEvents(flow, hub.sessionId());
  const state: State = {
    collapsed: false,
    feedback: "",
    index: 0,
    isLater: false,
    toast: false,
  };
  const changed = topic();
  const update = (values: Partial<State>) => {
    Object.assign(state, values);
    changed.emit();
  };
  const report = (
    id: string,
    name: string,
    details: Fields,
    properties: Fields
  ) => {
    const event = events.flow(id, details, name);
    void hub.announce(flow.id, event);
    hub.mergeUser(properties);
    hub.send({ events: [toActivity(event)], properties });
  };
  const collapse = () => {
    update({ collapsed: true, toast: false });
    later(signal, collapseTime, () => {
      update({ toast: true });
      later(signal, toastTime, () => update({ toast: false }));
    });
  };
  const score = (value: number, { data }: FlowChild) => {
    if (data.collapse_before_next_step) {
      collapse();
    }
    update({ submitted: "quantitative", toast: false });
    report(
      "nps_score",
      "NPS Score",
      { score: value },
      {
        [property("MostRecentNPSScore")]: value,
        [property("NPSLastCollectedAt")]: Date.now(),
      }
    );
    if (children[state.index + 1]) {
      update({ index: state.index + 1 });
    }
  };
  const postpone = () => {
    update({ collapsed: true, toast: false });
    const askMeLaterSelectedAt = Date.now();
    report(
      "nps_ask_me_later_selected_at",
      "NPS Ask Me Later Selected At",
      { askMeLaterSelectedAt },
      { [property("AskMeLaterSelectedAt")]: askMeLaterSelectedAt }
    );
    update({ isLater: true });
  };
  const comment = () => {
    const { feedback } = state;
    update({ submitted: "qualitative", toast: false });
    report(
      "nps_feedback",
      "NPS Feedback",
      { feedback },
      {
        [property("MostRecentFeedback")]: feedback,
        [property("NPSFeedbackLastCollectedAt")]: Date.now(),
      }
    );
    collapse();
  };
  const back = () => {
    if (!children[state.index - 1]) {
      return;
    }
    const clickedUpdateNPSScore = Date.now();
    report(
      "nps_clicked_update_nps_score",
      "NPS Clicked Update NPS Score",
      { clickedUpdateNPSScore },
      { [property("ClickedUpdateNPSScore")]: clickedUpdateNPSScore }
    );
    update({ index: state.index - 1 });
  };

  const drawScores = (child: FlowChild) => {
    const { data } = child;
    const { action } = colorsOf(child);
    const form = node("form", { name: "NPS options" });
    const options = Array.from({ length: 11 }, (_, value) => {
      const label = node(
        "label",
        { class: "nps-number-link", for: `option-#${value}` },
        String(value)
      );
      place(label, action);
      const input = node("input", {
        class: "nps-number-input",
        id: `option-#${value}`,
        name: "nps-options",
        type: "radio",
        value,
      });
      label.addEventListener("click", (event) => {
        event.stopPropagation();
        event.preventDefault();
        score(value, child);
      });
      return node("div", { class: "nps-number-option" }, input, label);
    });
    form.append(
      node(
        "fieldset",
        {
          "aria-labelledby": "quantitative-question-text",
          class: "nps-options",
          role: "radiogroup",
        },
        ...options,
        node("input", { hidden: true, type: "submit", value: "Submit" })
      )
    );
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const chosen = form.querySelector<HTMLInputElement>("input:checked");
      if (chosen) {
        score(Number(chosen.value), child);
      }
    });
    const close = closeButton(
      "ask-me-later",
      textOf(data.ask_me_postponetext_override) || "Ask Me Later"
    );
    onPress(close, postpone);
    return node(
      "div",
      {},
      node("div", {}, close),
      node(
        "div",
        { class: "quantitative-question", id: "quantitative-question" },
        node(
          "div",
          { class: "question-text", id: "quantitative-question-text" },
          textOf(data.question_text)
        ),
        form,
        node(
          "div",
          { class: "context-hints" },
          hint(
            "not-likely",
            textOf(data.not_likely_text_override),
            "Not likely"
          ),
          hint(
            "very-likely",
            textOf(data.very_likely_text_override),
            "Very likely"
          )
        )
      )
    );
  };
  const drawComment = (child: FlowChild) => {
    const { data } = child;
    const { action, field } = colorsOf(child);
    const box = node("textarea", {
      "aria-labelledby": "qualitative-question-text",
      id: "feedback-box",
      tabindex: 0,
    });
    place(box, { color: field });
    const count = node("span", {}, "0");
    const submit = node(
      "a",
      { role: "button", tabindex: 0 },
      textOf(data.submit_text_override) || "Submit"
    );
    place(submit, action);
    const read = () => {
      const { length } = state.feedback;
      const isLong = length > textLimit;
      count.textContent = String(length);
      count.className =
        isLong || state.feedback.trim() === ""
          ? "numerator-character-count disabled"
          : "numerator-character-count";
      submit.className = isLong ? "submit-button disabled" : "submit-button";
    };
    // SAFETY: The tag name decides the type of the element.
    const input = box as HTMLTextAreaElement;
    input.value = state.feedback;
    for (const name of ["change", "keyup"]) {
      input.addEventListener(name, () => {
        state.feedback = input.value;
        read();
      });
    }
    read();
    onPress(submit, comment);
    const close = closeButton(
      null,
      textOf(data.cancel_text_override) || "Close"
    );
    onPress(close, () => update({ collapsed: true, toast: false }));
    const change = node(
      "a",
      { class: "back-to-nps", id: "back-to-nps", role: "button", tabindex: 0 },
      textOf(data.update_text_override) || "Update Your Score"
    );
    onPress(change, back);
    return node(
      "div",
      {},
      node("div", {}, close, change),
      node(
        "div",
        { class: "qualitative-question", id: "qualitative-question" },
        node(
          "div",
          { class: "question-text", id: "qualitative-question-text" },
          textOf(data.question_text)
        ),
        node("div", {}, box),
        node(
          "div",
          { class: "buttons" },
          node("div", { class: "appcues-powdered-by-wrapper" }),
          node(
            "div",
            {},
            node("div", { class: "character-count" }, count, " ", "/ ", "500"),
            submit
          )
        )
      )
    );
  };

  const modal = node("div", { class: "nps-modal", id: "nps-modal" });
  const box = node("div", { class: "appcues-nps" }, modal);
  const link = node(
    "a",
    { class: "feedback-link", tabindex: 0 },
    node(
      "div",
      { class: "satisfaction-feedback", id: "satisfaction-overlay" },
      "Feedback"
    )
  );
  onPress(link, () => update({ collapsed: false, toast: false }));
  const toast = node("div", {
    class: "confirmation-toast",
    id: "confirmation-toast",
  });
  const tab = node("div", { class: "feedback-tab" }, toast);
  const attributes = {
    "data-pattern-type": textOf(step.attributes.pattern_type),
    "data-position": textOf(step.attributes.position),
  };
  const root = node(
    "appcues",
    { class: "active apc-hidden", ...attributes },
    node(
      "survey-container",
      {},
      node(
        "cue",
        { class: "active" },
        node("div", {}, node("section", {}, box), tab)
      )
    )
  );
  const frame = frameNode({ "aria-label": "NPS Survey" });
  place(frame, { bottom: "0", position: "fixed", right: "0" });
  const container = node(
    "appcues-container",
    { class: "appcues-ontop apc-hidden", ...attributes },
    frame
  );
  place(container, {
    bottom: "0px",
    display: "none",
    left: "0px",
    position: "fixed",
    width: "100%",
  });

  let drawn = -1;
  let size: string | undefined;
  const fit = () => {
    const { height, margin, width } = frameSize(state);
    place(frame, { height, "margin-right": margin, width });
    const { scrollHeight } = box;
    if (state.collapsed || state.submitted === "qualitative" || !scrollHeight) {
      return;
    }
    size ??= `${Math.min(scrollHeight + 15, window.innerHeight)}px`;
    place(frame, { height: size });
    place(modal, { height: size });
  };
  const draw = () => {
    const child = children[state.index];
    if (!child) {
      return;
    }
    const isComment = child.data.step_number === 2;
    const { box: colors } = colorsOf(child);
    if (drawn !== state.index) {
      drawn = state.index;
      size = undefined;
      modal.style.removeProperty("height");
      modal.className = isComment ? "nps-modal qualitative" : "nps-modal";
      modal.replaceChildren(isComment ? drawComment(child) : drawScores(child));
    }
    for (const item of modal.querySelectorAll("a, textarea")) {
      item.setAttribute("tabindex", isComment && state.collapsed ? "-1" : "0");
    }
    for (const item of [box, toast]) {
      place(item, colors);
    }
    const overlay = link.firstElementChild;
    if (overlay && "style" in overlay) {
      // SAFETY: The link holds an element that this file made.
      place(overlay as HTMLElement, colors);
    }
    box.dataset.state = state.collapsed ? "closed" : "open";
    tab.classList.toggle("collapsed", state.collapsed);
    if (state.submitted === "quantitative" && !link.isConnected) {
      tab.prepend(link);
    } else if (state.submitted !== "quantitative") {
      link.remove();
    }
    const fallback =
      state.submitted === "quantitative"
        ? "← Thanks! Have any additional feedback?"
        : "Thanks!";
    toast.replaceChildren(
      node(
        "span",
        {},
        ` ${textOf(child.data.completion_toast_copy) || fallback} `
      )
    );
    toast.dataset.state = state.toast ? "shown" : "hidden";
    fit();
  };
  changed.on(signal, draw);

  draw();
  const holder = mount(hub.site, container);
  fillFrame(frame, [surveySheet], [root], fit);
  host.ready();
  return {
    begin() {
      const [first] = children;
      if (first) {
        host.activate(first.id);
      }
    },
    leave() {
      container.classList.add("apc-hidden");
      root.classList.add("apc-hidden");
    },
    remove() {
      holder.remove();
      returnFocus(before);
    },
    reveal() {
      container.style.removeProperty("display");
      container.classList.remove("apc-hidden");
      root.classList.remove("apc-hidden");
      fit();
      nextFrame(signal, () => holdFocus(signal, frame));
    },
  };
};
