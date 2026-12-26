import { isRightToLeft } from "./embed-shell.js";
import type { Attributes } from "./embed-shell.js";
import type { View, ViewChild } from "./forms-view.js";

interface FormFrame {
  action: string;
  formId: string;
  htmlId: string;
  instanceId: string;
  locale: string;
  portalId: string;
  region: string;
}
/** The name of the frame that receives what HubSpot says about the answers. */
export const answerNameOf = (htmlId: string) => `submission_handler_${htmlId}`;
const languageIn = (locale: string): Attributes => ({
  dir: isRightToLeft(locale) ? "rtl" : undefined,
  lang: locale,
});
export const rendererView = (
  instanceId: string,
  children: readonly ViewChild[]
): View => ({
  attributes: {
    class: "hsfc-Renderer",
    "data-hsfc-id": "Renderer",
    id: `${instanceId}-r`,
  },
  children: [
    {
      attributes: {
        class: "hsfc-FormWrapper",
        "data-hsfc-id": "FormWrapper",
      },
      children,
      tag: "div",
    },
  ],
  key: "renderer",
  tag: "div",
});
/** What the visitor sees after the answers have arrived. */
export const thanksView = (
  locale: string,
  children: readonly ViewChild[]
): View => ({
  attributes: {
    class: "hsfc-PostSubmit",
    "data-hsfc-id": "PostSubmit",
    tabindex: 0,
    ...languageIn(locale),
  },
  children,
  key: "after",
  mounted: (element) => queueMicrotask(() => element.focus()),
  tag: "div",
});
/** The element that sends the answers into a frame, as visitors of HubSpot do. */
export const formView = (
  { action, formId, htmlId, instanceId, locale, portalId, region }: FormFrame,
  submit: () => void,
  children: readonly ViewChild[]
): View => ({
  attributes: {
    // oxlint-disable-next-line unicorn/text-encoding-identifier-case -- HubSpot writes the name this way.
    "accept-charset": "UTF-8",
    action,
    "aria-label": "HubSpot Form",
    class: "hsfc-Form",
    "data-form-id": formId,
    "data-hsfc-id": "Form",
    "data-hublet": region,
    "data-instance-id": instanceId,
    "data-portal-id": portalId,
    "data-render-version": "0",
    enctype: "multipart/form-data",
    id: htmlId,
    method: "POST",
    novalidate: true,
    target: answerNameOf(htmlId),
    ...languageIn(locale),
  },
  children,
  key: "form",
  on: {
    submit(event) {
      event.preventDefault();
      submit();
    },
  },
  tag: "form",
});
/** The end of every form: the context, the place for the answer, and news. */
export const formEnd = (
  htmlId: string,
  context: string,
  announcement: string
): ViewChild[] => [
  {
    attributes: { name: "hs_context", type: "hidden" },
    key: "context",
    tag: "input",
    value: context,
  },
  {
    attributes: {
      name: answerNameOf(htmlId),
      style: "display: none;",
      title: "submission frame",
    },
    isForeign: true,
    key: "answer",
    tag: "iframe",
  },
  {
    attributes: {
      "aria-live": "polite",
      class: "hsfc-LiveRegionContent",
      "data-hsfc-id": "LiveRegionContent",
      id: `${htmlId}-live-region-content`,
    },
    children: [announcement],
    key: "live",
    tag: "div",
  },
];
