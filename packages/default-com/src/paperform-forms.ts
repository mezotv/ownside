import {
  fieldsOf,
  isFields,
  isText,
  listOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { mergeAnswers } from "./answers.js";
import { isIgnored, isWithin } from "./form-dom.js";
import { isHostOf } from "./form-fields.js";
import { marksOf } from "./form-routes.js";
import type { FilterReason } from "./form-routes.js";
import { parseUrl } from "./protocol.js";
import { hostOf, sourceKind, vendorGate } from "./vendor-forms.js";
import type { VendorFormOptions } from "./vendor-forms.js";

const mark = "paperform:";
const hosts = "paperform,[paperform-id],[data-paperform-id]";
const isPaperform = (host: string | undefined) =>
  host !== undefined && isHostOf(host, ["paperform.co"]);

const addressOf = (frame: HTMLIFrameElement) =>
  parseUrl(frame.getAttribute("src") || frame.src, frame.baseURI);
const dataOf = (element: Element): DOMStringMap =>
  element instanceof HTMLElement ? element.dataset : {};
const slugOf = (element: Element) =>
  (
    dataOf(element).paperformId ||
    element.getAttribute("paperform-id") ||
    ""
  ).trim();
/** The name of a form in an address of Paperform. */
const slugIn = (url: URL | null) => {
  if (!url || !isPaperform(url.hostname)) {
    return "";
  }
  const [first = ""] = url.hostname.toLowerCase().split(".");
  return first && first !== "paperform" && first !== "www"
    ? first
    : (url.pathname.split("/").findLast(Boolean) ?? "").toLowerCase();
};
const hostAddress = (host: Element) =>
  parseUrl(
    (dataOf(host).url || host.getAttribute("url") || "").trim(),
    host.baseURI
  );
const isSamePage = (left: URL | null, right: URL | null) =>
  left !== null &&
  right !== null &&
  left.origin === right.origin &&
  left.pathname.replace(/\/$/u, "") === right.pathname.replace(/\/$/u, "");
const isPopup = (host: Element) =>
  host.matches("[data-popup-button],[popup-button]");
const frameHost = (frame: HTMLIFrameElement) =>
  slugOf(frame) ? frame : frame.closest(hosts);

const embedKind = (frame: HTMLIFrameElement | undefined) => {
  const url = frame ? addressOf(frame) : null;
  if (!url) {
    return;
  }
  return isPaperform(url.hostname) ? "paperform_co" : "custom_domain";
};
const answersOf = (data: Value) =>
  listOf(data)
    .filter(isFields)
    .map(({ customKey, key, label, value }): [string, Value] => [
      textOf(customKey) || textOf(key) || textOf(label) || "",
      value,
    ])
    .filter(([key]) => key);

/** Follow the messages of Paperform's embedded forms. */
export const paperformForms = (options: VendorFormOptions) => {
  const { router, scope, signal, submitter, trees } = options;
  const gate = vendorGate(options);

  const allIn = (document: Document, selector: string) =>
    trees
      .treesOf(document)
      .flatMap((tree) => [...tree.querySelectorAll(selector)]);
  /** Popups open outside the element that describes them. */
  const remoteHost = (frame: HTMLIFrameElement) => {
    const { ownerDocument } = frame;
    const url = addressOf(frame);
    const all = allIn(ownerDocument, hosts);
    const near = all.filter(
      (host) => url && hostAddress(host)?.origin === url.origin
    );
    const slug = slugIn(url);
    const found =
      near.length > 0
        ? near.filter((host) => isSamePage(hostAddress(host), url))
        : all.filter((host) => slug && slugOf(host).toLowerCase() === slug);
    if (found.length < 2) {
      return found[0];
    }
    const popups = found.filter(isPopup);
    const choice = popups.length > 0 ? popups : found;
    if (choice.length === 1) {
      return choice[0];
    }
    const frames = trees
      .frames()
      .filter(
        (other) =>
          other.ownerDocument === ownerDocument &&
          !frameHost(other) &&
          isSamePage(addressOf(other), url)
      );
    return frames.length === choice.length
      ? choice[frames.indexOf(frame)]
      : undefined;
  };
  const isTrusted = (frame: HTMLIFrameElement) => {
    const url = addressOf(frame);
    const own = frameHost(frame);
    if (
      isPaperform(url?.hostname) ||
      (own && isSamePage(hostAddress(own), url))
    ) {
      return true;
    }
    const remote = remoteHost(frame);
    return (
      remote !== undefined &&
      isPopup(remote) &&
      isSamePage(hostAddress(remote), url)
    );
  };
  const describe = (frame: HTMLIFrameElement | undefined) => {
    const host = frame && (frameHost(frame) ?? remoteHost(frame));
    const own = marksOf(frame);
    return {
      host,
      marks: own.length > 0 ? own : marksOf(host ?? frame),
      slug: frame
        ? (host && slugOf(host)) || slugOf(frame) || slugIn(addressOf(frame))
        : "",
    };
  };
  const refusalOf = (
    origin: string,
    frame: HTMLIFrameElement | undefined,
    host: Element | null | undefined
  ): FilterReason | undefined => {
    if (!frame || !isTrusted(frame)) {
      return "untrusted_source";
    }
    if (!isPaperform(hostOf(origin)) && addressOf(frame)?.origin !== origin) {
      return "untrusted_origin";
    }
    return isIgnored(frame) || (host && isIgnored(host))
      ? "ignored"
      : undefined;
  };
  const onMessage = ({ data, origin, source }: MessageEvent<Value>) => {
    if (!submitter.isOpen || !isText(data) || !data.startsWith(mark)) {
      return;
    }
    const message = parseFields(data.slice(mark.length));
    if (message?.action !== "submission") {
      return;
    }
    const frame = trees.frameWith(source);
    const { host, marks, slug } = describe(frame);
    const name = slug || "unnamed";
    const about = {
      embedKind: embedKind(frame),
      kind: "paperform",
      origin: hostOf(origin),
      source: sourceKind(source, frame),
    };
    const refusal = refusalOf(origin, frame, host);
    if (refusal) {
      router.skipped(name, refusal, about);
      return;
    }
    const details = fieldsOf(message.details);
    const form = {
      id: slug || String(details.form_id ?? "").trim() || undefined,
      kind: "paperform",
      marks,
    };
    const isInside = [frame, host].some(
      (element) => element && isWithin(scope, element)
    );
    if (!isInside || !gate.accepts(form, name, about)) {
      return;
    }
    void gate.send({
      ...form,
      metadata: {
        embedId: message.embed_id || 0,
        messageId: message.id || "",
        submissionId: details.submission_id || "",
        total: details.total || 0,
      },
      responses: mergeAnswers(answersOf(details.data)),
    });
  };
  window.addEventListener("message", onMessage, { signal });
};
