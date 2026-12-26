import { exposeGlobal } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";

import type { AnalyticsEntry } from "./analytics-queue.js";
import { node } from "./dom.js";
import type { RunningEmbed } from "./embed-form.js";
import { mountEmbed } from "./embed-mount.js";
import { htmlOf } from "./embed-shell.js";
import type { publicValues } from "./embed-values.js";
import type { CaptchaHook } from "./forms-form.js";
import type { FormVisitor } from "./forms-visitor.js";

/** A form of the newer editor, as the page uses it. */
export interface HubSpotEmbed {
  getConversionId: () => string;
  /** The answer to one question, by a name such as `0-1/email`. */
  getFieldValue: (name: string) => Promise<Value>;
  getFormFieldValues: () => Promise<ReturnType<typeof publicValues>>;
  getFormId: () => string;
  getInstanceId: () => string;
  getRedirectUrl: () => string;
  setExtraSubmissionMetadata: (metadata: Fields) => void;
  setFieldValue: (name: string, value: Value) => void;
}
export interface HubSpotEmbeds {
  getFormFromEvent: (event: Event) => HubSpotEmbed | undefined;
  getForms: () => HubSpotEmbed[];
}
/** The page globals of HubSpot's newer form embed. */
export interface HubSpotEmbedPage {
  HubSpotFormsV4?: HubSpotEmbeds;
  HubspotFormsV4?: HubSpotEmbeds;
}
export interface EmbedsHost {
  captcha: CaptchaHook | undefined;
  hsVars: () => Fields;
  region: string | undefined;
  visitor: FormVisitor;
}
const selector = ".hs-form-frame";
/** Elements for HTML from HubSpot's server, whose scripts this package does not run. */
const htmlSelector = ".hs-form-html";
/** Put a frame in such an element, as HubSpot does when its server has no HTML. */
const adopt = (container: Element, signal: AbortSignal) => {
  const { formId, portalId, region } = htmlOf(container).dataset;
  if (!formId || !portalId || container.querySelector(selector)) {
    return;
  }
  const place = node("div", { class: "hs-form-frame" });
  Object.assign(place.dataset, { formId, portalId, ...(region && { region }) });
  container.replaceChildren(place);
  signal.addEventListener("abort", () => place.remove(), { once: true });
};
const uuid = /^\{?[\da-f]{8}-?(?:[\da-f]{4}-?){3}[\da-f]{12}\}?$/iu;
const createHandle = (
  formId: string,
  instanceId: string,
  running: () => RunningEmbed | undefined
): HubSpotEmbed => {
  const values = () => running()?.values() ?? [];
  return {
    getConversionId: () => running()?.conversionId ?? "",
    getFieldValue: (name) =>
      Promise.resolve(values().find((item) => item.name === name)?.value || ""),
    getFormFieldValues: () => Promise.resolve(values()),
    getFormId: () => formId,
    getInstanceId: () => instanceId,
    getRedirectUrl: () => running()?.redirectUrl ?? "",
    setExtraSubmissionMetadata: (metadata) => running()?.addMetadata(metadata),
    setFieldValue: (name, value) => running()?.set(name, value),
  };
};

/** The forms of the newer editor, in the elements of the page that name them. */
export const createEmbeds = ({
  captcha,
  hsVars,
  region,
  visitor,
}: EmbedsHost) => {
  const forms = new Map<string, HubSpotEmbed>();
  const methods: HubSpotEmbeds = {
    getFormFromEvent(event) {
      // SAFETY: Only events with these details name a form. Others find none.
      const { detail } = event as CustomEvent<Fields | undefined>;
      return forms.get(String(detail?.instanceId));
    },
    getForms: () => [...forms.values()],
  };
  /** What the tracker hears about a form, once the visitor has seen it. */
  const viewed = new Set<string>();
  const waiting = new Map<string, AnalyticsEntry[]>();
  const watched = new Map<Element, () => void>();
  const sight = new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries) {
        if (isIntersecting) {
          sight.unobserve(target);
          watched.get(target)?.();
          watched.delete(target);
        }
      }
    },
    { threshold: 0.5 }
  );
  const whenSeen = (container: Element, task: () => void) => {
    const { bottom, top } = container.getBoundingClientRect();
    if (bottom >= 0 && top < innerHeight) {
      task();
    } else {
      watched.set(container, task);
      sight.observe(container);
    }
  };
  const known = new Set<Element>();
  const show = (container: HTMLElement, permission: AbortSignal) => {
    const { formId = "", portalId = "" } = container.dataset;
    if (known.has(container)) {
      return;
    }
    known.add(container);
    if (!uuid.test(formId) || Number(portalId) < 1) {
      console.error(
        "A HubSpot form container has missing or invalid data attributes."
      );
      return;
    }
    const instanceId = container.dataset.instanceId || crypto.randomUUID();
    let running: RunningEmbed | undefined;
    mountEmbed(
      {
        container,
        formId,
        instanceId,
        portalId: String(Number(portalId)),
        region: container.dataset.region || region || "na1",
      },
      {
        captcha,
        hsVars,
        ready(form) {
          running = form;
          forms.set(
            instanceId,
            createHandle(formId, instanceId, () => running)
          );
        },
        signal: permission,
        track(command) {
          if (viewed.has(formId)) {
            visitor.track(command);
          } else {
            waiting.set(formId, [...(waiting.get(formId) ?? []), command]);
          }
        },
        visitor,
      }
    );
    whenSeen(container, () => {
      viewed.add(formId);
      for (const command of waiting.get(formId) ?? []) {
        visitor.track(command);
      }
      waiting.delete(formId);
    });
  };
  const showWithin = (root: Document | Element, permission: AbortSignal) => {
    for (const container of root.querySelectorAll(htmlSelector)) {
      adopt(container, permission);
    }
    for (const container of root.querySelectorAll<HTMLElement>(selector)) {
      show(container, permission);
    }
  };
  return {
    expose(host: HubSpotEmbedPage, signal: AbortSignal) {
      for (const name of ["HubSpotFormsV4", "HubspotFormsV4"] as const) {
        signal.addEventListener("abort", exposeGlobal(host, name, methods), {
          once: true,
        });
      }
    },
    methods,
    /** Show the forms of the page, now and later, while the signal permits it. */
    permit(signal: AbortSignal) {
      const observer = new MutationObserver((changes) => {
        for (const added of changes.flatMap((change) => [
          ...change.addedNodes,
        ])) {
          if (added instanceof HTMLElement) {
            if (added.matches(selector)) {
              show(added, signal);
            }
            if (added.matches(htmlSelector)) {
              adopt(added, signal);
            }
            showWithin(added, signal);
          }
        }
      });
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
      });
      signal.addEventListener(
        "abort",
        () => {
          observer.disconnect();
          sight.disconnect();
          watched.clear();
          waiting.clear();
          forms.clear();
          // With a new permission, the same elements show their forms again.
          known.clear();
        },
        { once: true }
      );
      showWithin(document, signal);
    },
  };
};
export type Embeds = ReturnType<typeof createEmbeds>;
