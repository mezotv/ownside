import { isCallable } from "@ownside/core/callable";
import { fieldsOf, isFields, isText, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { readAnswers, withPlainNames } from "./answers.js";
import { isIgnored, isWithin } from "./form-dom.js";
import { isHostOf } from "./form-fields.js";
import { hubspotId } from "./form-ids.js";
import { marksOf } from "./form-routes.js";
import type { FilterReason } from "./form-routes.js";
import { parseUrl } from "./protocol.js";
import { documentOf } from "./trees.js";
import { hostOf, sourceKind, vendorGate } from "./vendor-forms.js";
import type { VendorFormOptions } from "./vendor-forms.js";

interface HubSpotForm {
  getFormFieldValues: () => Promise<Fields[]> | Fields[];
  getFormId: () => string;
}
declare global {
  interface Window {
    HubSpotFormsV4?: { getFormFromEvent: (event: Event) => HubSpotForm | null };
  }
}
/** A form that HubSpot reported while it was part of the page. */
interface Seen {
  isIgnored: boolean;
  isWithin: boolean;
  marks: string[];
}

const isHubSpotHost = (host: string) =>
  host === "forms.hubspot.com" ||
  isHostOf(host, ["hsforms.com", "hsforms.net"]);
const isTrusted = (origin: string) =>
  origin === location.origin || isHubSpotHost(hostOf(origin) ?? "");
const isEmbed = (element: Element, id: string) =>
  [
    element instanceof HTMLElement ? element.dataset.formId : undefined,
    element.id,
  ].some(
    (name) =>
      name !== undefined &&
      (hubspotId(name) === id ||
        [id, `hsform_${id}`].includes(name.toLowerCase()))
  );

/** The mark of a form's embed, unless several embeds disagree. */
const embedMarks = (embeds: Element[]) => {
  const groups = embeds
    .filter((element) =>
      embeds.every((other) => other === element || !other.contains(element))
    )
    .map((outer) => embeds.filter((element) => outer.contains(element)));
  const chosen = groups.map((group) => {
    const marks = group.map((element) => marksOf(element));
    const names = new Set(
      marks.map(([first]) => first).filter((first) => first !== undefined)
    );
    const [name] = names;
    return names.size > 1
      ? null
      : (marks.find(([first]) => name && first === name) ?? marks[0] ?? []);
  });
  const [first] = chosen;
  const isShared =
    first && chosen.every((marks) => marks?.join("\0") === first.join("\0"));
  return isShared ? first : [];
};

/** Follow the messages and events of HubSpot's embedded forms. */
export const hubspotForms = (options: VendorFormOptions) => {
  const { router, scope, signal, submitter, trees } = options;
  const gate = vendorGate(options);
  const seen = new Map<string, Seen>();

  const embedsOf = (text: string) => {
    const id = hubspotId(text);
    return id
      ? trees
          .documents()
          .flatMap((document) => trees.treesOf(document))
          .flatMap((tree) => [...tree.querySelectorAll("[data-form-id],[id]")])
          .filter((element) => isEmbed(element, id))
      : [];
  };
  const isAllowedFrame = (frame: HTMLIFrameElement, text: string) => {
    const id = hubspotId(text);
    if (!id) {
      return false;
    }
    const inner = documentOf(frame);
    const isInside = embedsOf(text).some(
      (embed) =>
        embed.contains(frame) ||
        (inner !== null && embed.ownerDocument === inner)
    );
    const url = parseUrl(frame.src, frame.baseURI);
    return (
      isInside ||
      (url !== null &&
        isHubSpotHost(url.hostname) &&
        url.pathname.split("/").some((part) => hubspotId(part) === id))
    );
  };
  const isInScope = (elements: Element[]) =>
    elements.some((element) => isWithin(scope, element));
  const remember = (text: string) => {
    const embeds = embedsOf(text);
    const id = hubspotId(text);
    if (id && embeds.length > 0) {
      seen.set(id, {
        isIgnored: embeds.some(isIgnored),
        isWithin: isInScope(embeds),
        marks: embedMarks(embeds),
      });
    }
  };
  const onReady = (id: string, event: MessageEvent<Value>) => {
    const frame = trees.frameWith(event.source);
    if (
      isTrusted(event.origin) &&
      (event.source === window || (frame && isAllowedFrame(frame, id)))
    ) {
      remember(id);
    }
  };
  const refusalOf = (
    id: string,
    { origin, source }: MessageEvent<Value>,
    frame: HTMLIFrameElement | undefined
  ): FilterReason | undefined => {
    if (!isTrusted(origin)) {
      return "untrusted_origin";
    }
    if (source === window) {
      return embedsOf(id).length > 0 || seen.has(hubspotId(id) ?? "")
        ? undefined
        : "missing_embed";
    }
    return frame && isAllowedFrame(frame, id) ? undefined : "untrusted_source";
  };
  /** What the page says about a form now, or said before it was removed. */
  const embedOf = (id: string, frame: HTMLIFrameElement | undefined) => {
    const embeds = embedsOf(id);
    const isCached = embeds.length === 0;
    const known = isCached ? seen.get(hubspotId(id) ?? "") : undefined;
    const elements = frame ? [...embeds, frame] : embeds;
    const own = marksOf(frame);
    const marks = own.length > 0 ? own : embedMarks(embeds);
    return {
      isCached,
      isIgnored: elements.some(isIgnored) || known?.isIgnored === true,
      isWithin: isInScope(elements) || known?.isWithin === true,
      marks: marks.length > 0 ? marks : (known?.marks ?? []),
    };
  };
  const onSubmitted = (
    id: string,
    data: Fields,
    event: MessageEvent<Value>
  ) => {
    const frame = trees.frameWith(event.source);
    const about = {
      kind: "hubspot",
      origin: hostOf(event.origin),
      source: sourceKind(event.source, frame),
    };
    const refusal = refusalOf(id, event, frame);
    if (refusal) {
      router.skipped(id, refusal, about);
      return;
    }
    const embed = embedOf(id, frame);
    if (embed.isIgnored) {
      const embedState = embed.isCached ? "cached" : "live";
      router.skipped(id, "ignored", { ...about, embedState });
      return;
    }
    const form = { id, kind: "hubspot", marks: embed.marks };
    if (embed.isWithin && gate.accepts(form, id, about)) {
      void gate.send({
        ...form,
        metadata: { conversionId: data.conversionId },
        responses: withPlainNames(
          readAnswers(Object.entries(fieldsOf(data.submissionValues)))
        ),
      });
    }
  };
  window.addEventListener(
    "message",
    (event: MessageEvent<Value>) => {
      const { data, eventName, id, type } = fieldsOf(event.data);
      if (type !== "hsFormCallback" || !isText(id) || !id) {
        return;
      }
      if (eventName === "onFormReady" || eventName === "onFormSubmit") {
        onReady(id, event);
      } else if (
        eventName === "onFormSubmitted" &&
        submitter.isOpen &&
        fieldsOf(data).submissionValues
      ) {
        onSubmitted(id, fieldsOf(data), event);
      }
    },
    { signal }
  );

  const onEvent = async (event: Event) => {
    const { HubSpotFormsV4: api } = window;
    const source =
      submitter.isOpen && isCallable(api?.getFormFromEvent)
        ? api.getFormFromEvent(event)
        : null;
    if (!source) {
      return;
    }
    const id = source.getFormId();
    const embeds = embedsOf(id);
    if (embeds.some(isIgnored)) {
      router.skipped(id, "ignored", { embedState: "live" });
      return;
    }
    const { target } = event;
    const isInside =
      isInScope(embeds) ||
      scope === document ||
      (target instanceof Element && isWithin(scope, target));
    const form = { id, kind: "hubspot", marks: embedMarks(embeds) };
    if (!isInside || !gate.accepts(form, id, { kind: "hubspot" })) {
      return;
    }
    const values = await source.getFormFieldValues();
    if (Array.isArray(values) && values.length > 0 && !signal.aborted) {
      const entries = values
        .filter(isFields)
        .map(({ name, value }) => [textOf(name) ?? "", value] as const)
        .filter(([name]) => name);
      await gate.send({
        ...form,
        metadata: { formId: id, version: "v4" },
        responses: withPlainNames(
          readAnswers(entries.map(([name, value]) => [name, value]))
        ),
      });
    }
  };
  window.addEventListener(
    "hs-form-event:on-submission:success",
    async (event) => {
      try {
        await onEvent(event);
      } catch {
        // HubSpot's own functions can fail. Its form works without this report.
      }
    },
    { signal }
  );
};
