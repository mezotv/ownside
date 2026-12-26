import { request } from "@ownside/core/request";
import { element } from "@ownside/widget/dom";
import { focusableIn } from "@ownside/widget/focus";
import { openModal } from "@ownside/widget/modal";

import { deviceType } from "../targeting.js";
import { widgetClass } from "./context.js";
import type { SurveyContext } from "./context.js";
import { createFlow } from "./flow.js";
import { createSurveyHost, createToggle } from "./frame.js";
import { decorate } from "./look.js";
import type { Poll } from "./model.js";
import { finalStep, questionStep } from "./steps.js";

const narrowPage = 650;

export interface ViewOptions {
  onClose: () => void;
  onInteract: () => void;
  parent: Element;
}

/** Show a survey in an element and lead the visitor through its questions. */
export const showSurvey = (
  signal: AbortSignal,
  poll: Poll,
  context: SurveyContext,
  { onClose, onInteract, parent }: ViewOptions
) => {
  const { hosts, minimized: minimizedIds } = context;
  const { css, display } = poll;
  const labels = context.labels(poll.language);
  const isLaunched = display === "button" || display === "bubble";
  const isPopover = display === "popover" || display === "mobile_popover";
  const isOnce = poll.persist === "once";

  const host = createSurveyHost(poll, parent);
  host.element.classList.add(widgetClass, `_hj-widget-theme-${poll.skin}`);
  void request({
    method: "GET",
    signal: context.signal,
    url: `https://${hosts.impressions}/hit?id=${poll.id}&device=${deviceType()}&survey_type=${display}`,
  });

  const flow = createFlow(poll, context);
  let isMinimized =
    (isLaunched || isPopover) &&
    (minimizedIds.has(poll.id) ||
      isLaunched ||
      (display === "popover" &&
        document.documentElement.clientWidth < narrowPage));
  let isOpen = true;
  let closeModal: (() => void) | undefined;
  const content = element("div", { class: "content" });
  const frame = element("section", { "aria-labelledby": "question" });
  decorate(frame, css.survey);
  const toggle = createToggle(poll, labels);

  const dispose = () => {
    isOpen = false;
    closeModal?.();
    host.dispose();
  };
  const close = () => {
    if (isOpen) {
      dispose();
      flow.close();
      onClose();
    }
  };
  const interact = () => {
    flow.interact();
    onInteract();
  };
  const refresh = () => {
    const isFinal = flow.question === undefined;
    toggle.element.hidden = isPopover && isFinal && !isMinimized;
    toggle.update(isMinimized, flow.question?.text ?? "");
    frame.classList.toggle("minimized", isMinimized);
    content.inert = isMinimized;
  };
  const onToggle = () => {
    if (display === "mobile_popover") {
      close();
      return;
    }
    if (isMinimized) {
      minimizedIds.remove(poll.id);
    } else {
      minimizedIds.add(poll.id);
    }
    if (isOnce && !isMinimized) {
      context.done.add(poll.id);
      close();
      return;
    }
    isMinimized = !isMinimized;
    refresh();
    toggle.element.focus();
  };

  const render = () => {
    const options = { context, labels, poll };
    const { question } = flow;
    const step = question
      ? questionStep(question, options, {
          advance(reply, isSkipped) {
            interact();
            flow.advance(reply, isSkipped);
            render();
          },
          interact,
        })
      : finalStep(options, {
          asksForConsent:
            poll.askForConsent && !flow.consented && !poll.submitted,
          close,
          connect: flow.connect,
        });
    content.replaceChildren(...step.filter((node) => node !== undefined));
    if (display === "external_link") {
      content.append(element("p", { class: "warning" }, labels.secretWarning));
    }
    refresh();
    if (flow.interacted) {
      focusableIn(content)[0]?.focus();
    }
  };

  frame.dataset.side = poll.position.endsWith("left") ? "left" : "right";
  if (isPopover || isLaunched) {
    const backdrop = element("button", {
      "aria-hidden": "true",
      class: "backdrop",
      tabindex: -1,
      type: "button",
    });
    backdrop.addEventListener("click", onToggle);
    toggle.element.addEventListener("click", onToggle);
    if (isPopover) {
      frame.className = "survey popover surface enter";
      frame.append(toggle.element, content);
      host.root.append(backdrop, frame);
    } else {
      frame.className = `survey launched ${display === "button" ? "tab" : "round"}`;
      frame.append(
        backdrop,
        element("div", { class: "card surface" }, content),
        toggle.element
      );
      host.root.append(frame);
    }
  } else if (display === "full_screen") {
    frame.className = "survey page";
    frame.append(content);
    const modal = openModal(host, frame, {
      closeLabel: labels.close,
      fullscreen: true,
      label: poll.questions[0]?.text ?? labels.feedback,
      onDismiss: close,
    });
    closeModal = modal.dispose;
  } else {
    frame.className = "survey inline surface";
    frame.append(content);
    host.root.append(frame);
  }
  render();
  signal.addEventListener("abort", dispose, { once: true });
  void flow.show();
  return { dispose };
};
