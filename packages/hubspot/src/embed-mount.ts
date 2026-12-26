import { quietly } from "@ownside/core/async";
import { fieldsOf, parseFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { AnalyticsEntry } from "./analytics-queue.js";
import { node } from "./dom.js";
import { closedView, errorView } from "./embed-error.js";
import { startEmbed } from "./embed-form.js";
import type { EmbedMoment, RunningEmbed } from "./embed-form.js";
import { loadEmbed } from "./embed-load.js";
import type { EmbedDefinition } from "./embed-load.js";
import { embedStyles } from "./embed-look.js";
import { languageOf } from "./embed-shell.js";
import { applyFonts, applyTheme } from "./embed-theme.js";
import { pageFacts, readQuery } from "./forms-context.js";
import type { CaptchaHook } from "./forms-form.js";
import { update } from "./forms-view.js";
import type { FormVisitor } from "./forms-visitor.js";
import { hostsOf } from "./hosts.js";
import { request } from "./page-request.js";

const ownParameters = new Set([
  "_hsAllowUnpublished",
  "_hsBufferKey",
  "_hsDisableRedirect",
  "_hsDisableScriptloader",
  "_hsDisableSubmit",
  "_hsForceFallback",
  "_hsFormId",
  "_hsHublet",
  "_hsInstanceId",
  "_hsIsPreview",
  "_hsIsQa",
  "_hsPageTitle",
  "_hsPageUrl",
  "_hsPortalId",
  "_hsShareToken",
  "_hsUtk",
]);
/** The parameters of the page, and those with which HubSpot opens its own frame. */
const parametersOf = (
  names: { formId: string; instanceId: string; portalId: string },
  region: string,
  visitor: Value
): Fields => ({
  _hsDisableRedirect: "true",
  _hsDisableScriptloader: "true",
  _hsFormId: names.formId,
  _hsHublet: region,
  _hsInstanceId: names.instanceId,
  _hsIsQa: "false",
  _hsPortalId: names.portalId,
  ...(Boolean(visitor) && { _hsUtk: visitor }),
  ...Object.fromEntries(
    [...new URLSearchParams(location.search)].filter(
      ([name]) => !ownParameters.has(name)
    )
  ),
});
/** What the element of a form says about it. */
export interface EmbedPlace {
  container: HTMLElement;
  formId: string;
  instanceId: string;
  portalId: string;
  region: string;
}
export interface MountHost {
  captcha: CaptchaHook | undefined;
  hsVars: () => Fields;
  /** The page can use the form from now on. */
  ready: (running?: RunningEmbed) => void;
  signal: AbortSignal;
  /** Pass a command to the tracker as soon as the visitor has seen the form. */
  track: (command: AnalyticsEntry) => void;
  visitor: FormVisitor;
}
// Without a document type, browsers lay out forms as they did in the nineties.
const emptyPage = "<!doctype html><html><head></head><body></body></html>";

const report = (error: Error) => console.error("[HubSpot form]", error);
/** Show a form in a frame of the page, which is as high as the form. */
export const mountEmbed = (
  { container, formId, instanceId, portalId, region }: EmbedPlace,
  { captcha, hsVars, ready, signal, track, visitor }: MountHost
) => {
  const count = (key: string, home = region, owner = document) => {
    const image = owner.createElement("img");
    image.src = `https://forms-${home}.hsforms.com/embed/v3/counters.gif?${new URLSearchParams({ count: "1", key })}`;
  };
  const frame = node("iframe", {
    "data-test-id": `embedded-form-${formId}`,
    scrolling: "no",
    srcdoc: emptyPage,
    style: "border: none; height: 100%; width: 100%; visibility: hidden;",
    title: "Form",
  });
  /** Browsers can merge equal pictures of one document, so every form counts in its own. */
  const countForm = (name: string, home?: string) =>
    count(
      `developer-forms-embed-v3-developer-${name}`,
      home,
      frame.contentDocument ?? undefined
    );
  const size = new ResizeObserver(([entry]) => {
    if (entry) {
      container.style.height = `${entry.target.getBoundingClientRect().height}px`;
    }
  });
  const tell = (moment: EmbedMoment) =>
    container.dispatchEvent(
      new CustomEvent(`hs-form-event:${moment}`, {
        bubbles: true,
        cancelable: true,
        detail: { formId, instanceId },
      })
    );
  const page = (): Fields => {
    const {
      contentAnalyticsPageId: _,
      contentPageId: __,
      pageId: ___,
      urlParams: ____,
      ...facts
    } = pageFacts(hsVars());
    const { hutk } = visitor.facts();
    return {
      ...facts,
      hutk,
      isCMSEditor: false,
      urlParams: parametersOf({ formId, instanceId, portalId }, region, hutk),
    };
  };
  const readControls = async () => {
    const { text } = await request({
      method: "GET",
      signal,
      url: `${hostsOf(region).forms}/embed/v4/feature-control/${portalId}`,
    });
    return fieldsOf(parseFields(text)?.featureControls);
  };
  const controls = readControls();
  const draw = (loaded: EmbedDefinition, inside: Document) => {
    const root = inside.documentElement;
    const base = inside.createElement("base");
    base.href = location.href;
    base.target = "_parent";
    const style = inside.createElement("style");
    style.textContent = embedStyles;
    inside.head.append(base, style);
    const target = inside.createElement("div");
    target.id = "form-target";
    inside.body.append(target);
    size.observe(target);
    if ("failure" in loaded) {
      root.lang = "en";
      update(target, [errorView(loaded.failure)]);
      countForm(loaded.failure);
      return;
    }
    const { form, region: home } = loaded;
    frame.style.visibility = "";
    count("form-frame-load-success");
    root.lang = languageOf(form.locale) ?? "en";
    applyTheme(inside, instanceId, form.style);
    applyFonts(inside, formId, form.fonts);
    if (!form.isPublished) {
      update(target, [closedView(instanceId, form.translations)]);
      ready();
      return;
    }
    const running = startEmbed(
      {
        captcha,
        controls,
        count: (name) => countForm(name, home),
        formId,
        hosts: hostsOf(home),
        instanceId,
        page,
        pageRegion: region,
        portalId,
        query: readQuery(location.search),
        region: home,
        signal,
        target,
        tell,
        toTop() {
          if (container.getBoundingClientRect().top < 0) {
            container.scrollIntoView({ behavior: "smooth", block: "start" });
          }
        },
        track,
        visitor,
      },
      form
    );
    ready(running);
    tell("on-ready");
  };
  const { promise: opened, resolve } = Promise.withResolvers<Event>();
  frame.addEventListener("load", resolve, { once: true });
  const start = async () => {
    const [loaded] = await Promise.all([
      loadEmbed({ formId, portalId, region }, signal),
      opened,
    ]);
    if (!signal.aborted && frame.contentDocument) {
      draw(loaded, frame.contentDocument);
    }
  };
  signal.addEventListener(
    "abort",
    () => {
      size.disconnect();
      frame.remove();
      container.style.height = "";
    },
    { once: true }
  );
  container.style.height = "0";
  container.replaceChildren(frame);
  void quietly(start(), report);
};
