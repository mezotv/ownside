import { isFormToken, memberOf } from "@ownside/core/forms";
import { isText } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { rememberFocus, trapFocus } from "@ownside/widget/focus";
import { accountMarkup } from "@ownside/widget/markup";
import { createScope } from "@ownside/widget/scope";
import type { Scope } from "@ownside/widget/scope";
import { safeLink } from "@ownside/widget/urls";

import type { CallbackDetail, Callbacks } from "./callbacks.js";
import type { CampaignBundle } from "./campaigns.js";
import { classicStyles } from "./classic-styles.js";
import type { PageData } from "./page-data.js";
import { flatten } from "./properties.js";
import type { Scenario } from "./scenario.js";
import type { State } from "./state.js";
import type { FormField, Tracking } from "./tracking.js";
import type { Triggers } from "./triggers.js";

/**
 * A classic campaign as data. Wisepops generates code for these campaigns, so
 * the page describes them here instead.
 *
 * - `wisepops-close` on an element closes the campaign.
 * - Links, and elements with `wisepops-track-click`, count as a click.
 * - `data-wisepops-step` on an element opens a step after the click.
 * - A form reports its fields, then opens the next step or closes.
 */
export interface CampaignDefinition {
  css?: string;
  /** The name that analytics tools get. */
  name?: string;
  /** Hide the page behind a popup. On by default. */
  overlay?: boolean;
  position?:
    | "bottom"
    | "bottom-left"
    | "bottom-right"
    | "center"
    | "top"
    | "top-left"
    | "top-right";
  /** Where a tab appears: before the campaign, or after the visitor closed it. */
  showTab?: "after_close" | "before_popup";
  /** The HTML of every step. */
  steps: readonly string[];
  /** The HTML of the tab. */
  tab?: string;
}

const hideTime = 200;
const nodeOf = (className: string, html: string) => {
  const node = document.createElement("div");
  node.className = className;
  node.append(accountMarkup(html));
  return node;
};
const labels = { bar: "Announcement", popup: "Popup" };

const fieldsIn = (form: HTMLFormElement): FormField[] =>
  [...memberOf(form, "elements")].flatMap((control) => {
    if (
      !(
        control instanceof HTMLInputElement ||
        control instanceof HTMLSelectElement ||
        control instanceof HTMLTextAreaElement
      ) ||
      !control.name ||
      control.disabled ||
      isFormToken(control)
    ) {
      return [];
    }
    const isChoice =
      control instanceof HTMLInputElement &&
      ["checkbox", "radio"].includes(control.type);
    return isChoice && !control.checked
      ? []
      : [{ name: control.name, type: control.type, value: control.value }];
  });

interface Control {
  close: () => void;
}
export interface ClassicParts {
  callbacks: Callbacks;
  pageData: PageData;
  scope: Scope;
  state: State;
  tracking: Tracking;
  triggers: Triggers;
}

/** Draw a classic campaign from a definition. */
export const createClassic = (
  scenario: Scenario,
  definition: CampaignDefinition,
  { callbacks, pageData, scope, state, tracking, triggers }: ClassicParts
): CampaignBundle => {
  const { campaignId, id, selector, type } = scenario;
  const name = definition.name ?? `Campaign ${id}`;
  const showTab = scenario.showTab ?? definition.showTab;
  const isTab = type === "sticky";
  const position = definition.position ?? (type === "bar" ? "top" : "center");
  const { session } = state;
  const life = createScope();
  let popup: HTMLElement | undefined;
  let tab: HTMLElement | undefined;
  let view: Scope | undefined;
  let step = 0;
  let earlier: FormField[] = [];

  const styles = document.createElement("style");
  styles.textContent = `${classicStyles}\n${definition.css ?? ""}`;
  const control: Control = {
    close: () => {
      // Set below, before anything appears.
    },
  };
  const detail = (): CallbackDetail => ({
    location: pageData.location(),
    popup: {
      close: () => control.close(),
      getElement: () => popup ?? tab,
      id,
      trackClick: () => tracking.click(id, name),
      ...(campaignId !== undefined && { campaignId }),
      ...(scenario.wisebrainId && { wisebrainId: scenario.wisebrainId }),
    },
    properties: flatten(state.properties.all()),
  });
  const notify = (
    event: Parameters<Callbacks["dispatch"]>[0],
    target: HTMLElement,
    cancelable = true
  ) =>
    !callbacks.dispatch(event, { ...detail(), target }, { cancelable, target })
      .defaultPrevented;
  const place = (node: HTMLElement) => {
    if (type === "embed") {
      document.querySelector(selector ?? "body")?.append(node);
    } else {
      document.body.append(node);
    }
  };
  const showStep = (index: number) => {
    const html = definition.steps[index];
    if (!popup || html === undefined) {
      return false;
    }
    step = index;
    const content = nodeOf("wisepops-step", html);
    content.dataset.step = String(index);
    popup.querySelector(".wisepops-step")?.remove();
    popup.append(content);
    if (session.tab(id)) {
      session.setTab(id, "step", index);
    }
    return true;
  };
  const submit = (form: HTMLFormElement) => {
    if (!notify("before-form-submit", form)) {
      return;
    }
    const current = fieldsIn(form);
    const email = current.find((field) => field.type === "email");
    const phone = current.find((field) => field.type === "tel");
    const fields = [
      ...earlier.map((field) => ({ ...field, currentStep: false })),
      ...current,
    ];
    const formSession = session.tabValue(id, "formSession");
    const extra: Fields = isText(formSession)
      ? { form_session: formSession }
      : {};
    if (email) {
      tracking.signup(
        id,
        name,
        email.value,
        fields,
        undefined,
        null,
        null,
        extra
      );
    } else if (phone) {
      tracking.phone(id, name, null, fields, undefined, null, null, extra);
    } else {
      tracking.survey(id, name, null, fields, undefined, null, null, extra);
    }
    earlier = [...earlier, ...current];
    if (notify("after-form-submit", form)) {
      const { wisepopsLink, wisepopsStep } = memberOf(form, "dataset");
      const link = safeLink(wisepopsLink ?? "");
      if (link) {
        location.assign(link);
      } else if (!showStep(Number(wisepopsStep ?? step + 1))) {
        control.close();
      }
    }
  };
  const click = (event: MouseEvent, node: HTMLElement) => {
    if (!notify("before-tracked-click", popup ?? document.body)) {
      event.preventDefault();
      return;
    }
    tracking.click(id, name);
    const target = event.target instanceof HTMLElement ? event.target : popup;
    if (target && !notify("after-tracked-click", target)) {
      event.preventDefault();
      return;
    }
    const next = node.dataset.wisepopsStep;
    if (next !== undefined && showStep(Number(next))) {
      event.preventDefault();
    }
  };
  const actions = {
    close() {
      const node = popup;
      if (!node) {
        return;
      }
      view?.dispose();
      popup = undefined;
      state.history.setClosed(id);
      session.setClosed(id);
      node.classList.add("wisepops-hidden");
      life.timeout(() => {
        notify("after-popup-close", node, false);
        node.remove();
        if (showTab === "after_close" || isTab) {
          actions.openTab();
        }
      }, hideTime);
    },
    listen(inner: Scope, node: HTMLElement) {
      inner.listen(node, "click", (event) => {
        const target =
          event.target instanceof Element ? event.target : undefined;
        if (target === node && node.classList.contains("wisepops-overlay")) {
          actions.close();
          return;
        }
        if (target?.closest(".wisepops-close")) {
          event.preventDefault();
          actions.close();
          return;
        }
        const tracked = target?.closest<HTMLElement>(
          "a[href], .wisepops-track-click, [data-wisepops-step]:not(form)"
        );
        if (tracked) {
          click(event, tracked);
        }
      });
      inner.listen(node, "submit", (event) => {
        event.preventDefault();
        if (event.target instanceof HTMLFormElement) {
          submit(event.target);
        }
      });
      if (type === "popup" || isTab) {
        inner.add(rememberFocus());
        inner.add(trapFocus(node));
        node.tabIndex = -1;
        node.focus({ preventScroll: true });
        inner.listen(document, "keydown", ({ key }) => {
          if (key === "Escape") {
            actions.close();
          }
        });
      }
    },
    openPopup() {
      const [first] = definition.steps;
      if (popup || first === undefined) {
        return;
      }
      const node = document.createElement("div");
      node.className = `wisepops-popup wisepops-${type} wisepops-${position} wisepops-hidden`;
      if (type === "popup" && definition.overlay !== false) {
        node.classList.add("wisepops-overlay");
      }
      popup = node;
      const saved = Number(session.tabValue(id, "step") ?? 0);
      if (!showStep(saved)) {
        showStep(0);
      }
      place(node);
      if (!notify("before-popup-display", node)) {
        node.remove();
        popup = undefined;
        return;
      }
      tab?.remove();
      tab = undefined;
      node.classList.remove("wisepops-hidden");
      if (type !== "embed") {
        node.setAttribute("role", type === "bar" ? "region" : "dialog");
        node.setAttribute(
          "aria-label",
          type === "bar" ? labels.bar : labels.popup
        );
      }
      view = createScope();
      actions.listen(view, node);
      tracking.display(id, name, undefined, type);
    },
    openTab() {
      if (tab || popup || definition.tab === undefined) {
        return false;
      }
      const node = nodeOf("wisepops-tab wisepops-hidden", definition.tab);
      node.setAttribute("role", "button");
      node.tabIndex = 0;
      document.body.append(node);
      if (!notify("before-tab-display", node)) {
        node.remove();
        return true;
      }
      tab = node;
      session.enableTab(id);
      node.classList.remove("wisepops-hidden");
      life.listen(node, "click", (event) => {
        if (
          event.target instanceof Element &&
          event.target.closest(".wisepops-close")
        ) {
          session.disableTab(id);
          node.remove();
          tab = undefined;
        } else {
          actions.openPopup();
        }
      });
      life.listen(node, "keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          actions.openPopup();
        }
      });
      return true;
    },
  };
  const release = scope.add(life.dispose);
  let disarm: (() => void) | undefined;
  life.add(() => {
    disarm?.();
    view?.dispose();
    popup?.remove();
    tab?.remove();
    styles.remove();
  });
  return {
    destroy: () => {
      release();
    },
    popupId: id,
    /** Wait for the trigger. A second call waits for it again. */
    start() {
      if (!life.active) {
        return;
      }
      document.head.append(styles);
      disarm?.();
      disarm = triggers.whenFired(scenario, () => {
        const first = isTab || showTab === "before_popup";
        if (!first || !actions.openTab()) {
          actions.openPopup();
        }
      });
    },
    version: scenario.version,
  };
};
