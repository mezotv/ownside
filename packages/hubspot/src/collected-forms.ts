import { quietly } from "@ownside/core/async";
import { later } from "@ownside/core/client";
import { isFields, parseFields, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { bindForms } from "./collected-binding.js";
import { scanForm } from "./collected-scan.js";
import {
  createSubmission,
  messageOf,
  waitingSubmission,
} from "./collected-submission.js";
import { request } from "./page-request.js";

export interface CollectedFormsOptions {
  /**
   * The part of the page whose forms HubSpot may read. Answers with an email address
   * become contacts. Pass `document.body` for every form, as HubSpot's script does.
   */
  scope: Element;
}
export interface CollectedFormsHost extends CollectedFormsOptions {
  /** The API that counts what the script does. */
  counters: string;
  endpoint: string;
  pageId: () => Value;
  portalId: string;
  signal: AbortSignal;
  utk: () => string;
}
type Counter =
  | "error-caught"
  | "form-bind"
  | "submit-event"
  | "submit-schedule-event";

const sendAsImage = async (address: string) => {
  const image = new Image();
  image.src = address;
  await image.decode();
};

/** Send the answers of forms that HubSpot does not own, as its non-HubSpot forms tool. */
export const startCollectedForms = (host: CollectedFormsHost) => {
  const { endpoint, signal } = host;
  const seen = new Set<string>();
  let isSending = false;
  let cancel: (() => void) | undefined;

  const count = (name: Counter, value = 1) => {
    const image = new Image();
    image.src = `${host.counters}/embed/v3/counters.gif?key=collected-forms-embed-js-${name}&count=${value}`;
  };
  const send = async (submission: Fields) => {
    const body = JSON.stringify(messageOf(submission));
    const url = `${endpoint}/collected-forms/submit/form`;
    const { status } = await request({
      body,
      headers: { "Content-type": "application/json" },
      signal,
      url,
    });
    const isSettled =
      status >= 200 && status < 500 && !(status >= 300 && status < 400);
    if (!isSettled && !signal.aborted) {
      await sendAsImage(
        `${url}/submit.gif?formSubmission=${encodeURIComponent(body)}`
      );
    }
  };
  const flush = async () => {
    const submission = waitingSubmission.get();
    if (!submission || isSending || signal.aborted) {
      return;
    }
    isSending = true;
    waitingSubmission.countAttempt();
    try {
      await send(submission);
      waitingSubmission.clear();
    } finally {
      isSending = false;
    }
  };
  const start = async () => {
    const query = new URLSearchParams({
      portalId: host.portalId,
      utk: host.utk(),
    });
    const { status, text } = await request({
      headers: { Accept: "application/json, text/plain, */*" },
      method: "GET",
      signal,
      url: `${endpoint}/collected-forms/v1/config/json?${query}`,
    });
    if (signal.aborted) {
      return;
    }
    const config =
      status >= 200 && status < 300 ? parseFields(text) : undefined;
    if (!isFields(config) || !config.formCaptureEnabled) {
      count("error-caught");
      return;
    }
    await quietly(flush());
    if (signal.aborted) {
      return;
    }
    bindForms({
      bound: (forms) => count("form-bind", forms),
      portalId: host.portalId,
      scope: host.scope,
      signal,
      submitted(form) {
        count("submit-event");
        const submission = createSubmission(scanForm(form), {
          pageId: host.pageId(),
          portalId: Number(host.portalId),
          token: textOf(config.token) || undefined,
          utk: host.utk(),
        });
        if (!submission) {
          return;
        }
        count("submit-schedule-event");
        const identity = JSON.stringify(submission);
        if (!seen.has(identity)) {
          seen.add(identity);
          waitingSubmission.save({ ...submission, uuid: crypto.randomUUID() });
          cancel?.();
          cancel = later(signal, 1500, () => {
            void quietly(flush());
          });
        }
      },
    });
  };
  void quietly(start());
};
/** Forget answers that wait to be sent. */
export const forgetCollectedForms = () => waitingSubmission.clear();
