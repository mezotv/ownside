import { isCallable } from "@ownside/core/callable";
import { fieldsOf, isText, parseFields } from "@ownside/core/values";
import { accountMarkup } from "@ownside/widget/markup";
import { createScope } from "@ownside/widget/scope";
import type { Scope } from "@ownside/widget/scope";

import type { Logger } from "./logger.js";
import type { Network } from "./network.js";
import { service } from "./site.js";
import type { WisepopsSite } from "./site.js";
import type { PopupChoice } from "./visitor.js";

const attempts = 2;
const timeout = 5000;
const serverError = 500;
const fade = 150;

const frameStyles = `
  :host { all: initial; position: fixed; inset: 0; z-index: 2147483647; display: block; }
  .wp-backdrop {
    display: flex; align-items: center; justify-content: center;
    position: fixed; inset: 0; min-height: 100dvh; background: rgb(0 0 0 / 40%);
  }`;
const stepStyles = `
  [data-wp-step] { opacity: 1; transform: none; transition: opacity ${fade}ms ease, transform ${fade}ms ease; }
  .wp-step-leaving, .wp-step-entering { opacity: 0; }`;
const stepTime = 200;

/** What the code of a popup variant can do. */
export interface PopupSteps {
  getCurrentStep: () => string | null;
  goToStep: (name: string) => boolean;
}
export interface PopupScript extends PopupSteps {
  campaignId: number | string;
  /** The JavaScript that the account wrote. It is never run. */
  code: string;
  root: ShadowRoot;
  variantId: number | string;
}
/** Local code for a popup variant, in place of its remote JavaScript. */
export type PopupScriptHandler = (script: PopupScript) => void;

const styleOf = (css: string) => {
  const style = document.createElement("style");
  style.textContent = css;
  return style;
};
const nameOf = (step: HTMLElement | undefined) => step?.dataset.wpStep ?? null;
const createSteps = (
  scope: Scope,
  logger: Logger,
  { backdrop, root }: { backdrop: HTMLElement; root: ShadowRoot }
): PopupSteps => {
  const steps = [...backdrop.querySelectorAll<HTMLElement>("[data-wp-step]")];
  if (steps.length < 2) {
    return { getCurrentStep: () => null, goToStep: () => false };
  }
  root.append(styleOf(stepStyles));
  const initial =
    steps.find((step) => Object.hasOwn(step.dataset, "wpStepInitial")) ??
    steps[0];
  for (const step of steps) {
    step.style.display = step === initial ? "" : "none";
  }
  let current = initial;
  let moving = false;
  const enter = (step: HTMLElement) => {
    step.classList.add("wp-step-entering");
    step.style.display = "";
    requestAnimationFrame(() => {
      step.classList.remove("wp-step-entering");
      scope.timeout(() => {
        moving = false;
      }, stepTime);
    });
    step.dispatchEvent(new CustomEvent("step-activated"));
  };
  const goToStep = (name: string) => {
    if (moving || name === nameOf(current)) {
      return name === nameOf(current);
    }
    const next = steps.find((step) => nameOf(step) === name);
    if (!next) {
      logger.log("warn", `[Popups V2] Step not found: ${name}`);
      return false;
    }
    const previous = current;
    moving = true;
    current = next;
    previous?.classList.add("wp-step-leaving");
    scope.timeout(() => {
      previous?.classList.remove("wp-step-leaving");
      previous?.style.setProperty("display", "none");
      enter(next);
    }, stepTime);
    return true;
  };
  scope.listen(backdrop, "click", (event) => {
    const name =
      event.target instanceof Element &&
      event.target.closest<HTMLElement>("[data-wp-goto]")?.dataset.wpGoto;
    if (name) {
      goToStep(name);
      event.preventDefault();
    }
  });
  return { getCurrentStep: () => nameOf(current), goToStep };
};

interface Variant {
  css: string;
  html: string;
  js: string;
}
interface Parts {
  logger: Logger;
  network: Network;
  onScript?: PopupScriptHandler | undefined;
  scope: Scope;
  site: WisepopsSite;
}

/** Popups of the second generation, which the service describes as data. */
export const createPopups = ({
  logger,
  network,
  onScript,
  scope,
  site,
}: Parts) => {
  const load = async (
    campaignId: number | string,
    variantId: number | string
  ) => {
    const url = `${service}/v2/popups/campaigns/${campaignId}/variants/${variantId}?h=${site.siteId}`;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        // oxlint-disable-next-line no-await-in-loop -- The second attempt follows a failure.
        const response = await network.fetch(url, {
          signal: AbortSignal.timeout(timeout),
        });
        if (response.ok) {
          // oxlint-disable-next-line no-await-in-loop -- The answer ends the loop.
          return parseFields(await response.text()) ?? {};
        }
        if (response.status < serverError) {
          logger.log(
            "error",
            `[Popups V2] Campaign ${campaignId} failed: ${response.status}`
          );
          return;
        }
      } catch {
        if (attempt === attempts) {
          logger.log("error", `[Popups V2] Campaign ${campaignId} failed`);
        }
      }
    }
  };
  const show = (
    campaignId: number | string,
    variantId: number | string,
    { css, html, js }: Variant
  ) => {
    const popup = createScope();
    const release = scope.add(popup.dispose);
    const host = document.createElement("div");
    host.id = `wisepops-popup-${campaignId}`;
    const root = host.attachShadow({ mode: "open" });
    const backdrop = document.createElement("div");
    backdrop.className = "wp-backdrop";
    backdrop.append(accountMarkup(html));
    root.append(styleOf(frameStyles), ...(css ? [styleOf(css)] : []), backdrop);
    document.body.append(host);
    popup.add(() => host.remove());
    const steps = createSteps(popup, logger, { backdrop, root });
    if (js && isCallable(onScript)) {
      try {
        onScript({ campaignId, code: js, root, variantId, ...steps });
      } catch {
        logger.log("warn", "[Popups V2] Variant code failed");
      }
    } else if (js) {
      logger.log("info", "[Popups V2] The variant has code, which was not run");
    }
    popup.listen(backdrop, "click", ({ target }) => {
      const closes =
        target instanceof Element && target.closest("[data-wp-close]");
      if (closes || target === backdrop) {
        release();
      }
    });
    popup.listen(document, "keydown", ({ key }) => {
      if (key === "Escape") {
        release();
      }
    });
  };
  return {
    /** Show the first choice that has a variant. */
    async open(choices: PopupChoice[]) {
      const choice = choices.find(({ variantId }) => variantId !== null);
      if (!choice || choice.variantId === null) {
        return;
      }
      const answer = await load(choice.campaignId, choice.variantId);
      if (!answer || !scope.active) {
        return;
      }
      const { css, html, js } = fieldsOf(answer.variant);
      if (!isText(css) || !isText(html) || !isText(js)) {
        logger.log("warn", "[Popups V2] Invalid response");
        return;
      }
      show(choice.campaignId, choice.variantId, { css, html, js });
    },
  };
};
export type Popups = ReturnType<typeof createPopups>;
