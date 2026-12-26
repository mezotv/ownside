import { pause, quietly } from "@ownside/core/async";

import type { Decision } from "./catalog-decision.js";
import type { ConsentKeeper } from "./consent.js";
import type { Diagnostics } from "./diagnostics.js";
import { directForm, isElement, isIgnored } from "./form-dom.js";
import { asRecords, fieldsOfForm, legacyFields } from "./form-fields.js";
import type { CatalogField } from "./form-fields.js";
import { printOf } from "./form-hash.js";
import type { FormKnowledge } from "./known-forms.js";
import { canReadBack, failureName, pictureOf } from "./picture-canvas.js";
import { refusalOf, valueControls } from "./picture-refusals.js";
import { build, formRoutes } from "./protocol.js";
import { pruneLasting, readLasting, writeLasting } from "./store.js";
import { isTranslated } from "./translation.js";
import type { Wire } from "./wire.js";
import { isGood } from "./wire.js";

const start = "_dflt_form_picture:";
const week = 604_800_000;
const attemptLimit = 900_000;
const largest = 204_800;
const sampleRate = 0.1;
const retryDelays = [0, 15_000, 45_000, 120_000];
const touches = [
  "change",
  "focusin",
  "input",
  "keydown",
  "mousedown",
  "pointerdown",
];
/** Reasons that no later attempt can change. */
const lasting = new Set([
  "canvas_or_video",
  "design_mode",
  "editable_region",
  "oversized",
  "scripted_choice",
  "shadow_root",
  "tainted_canvas",
  "unsupported_canvas",
]);
export const forgetPictures = () => {
  pruneLasting(start);
  writeLasting("_dflt_form_capture_failed", null);
};

const isUsed = ({ defaultView }: Document) =>
  defaultView?.navigator.userActivation?.hasBeenActive ?? true;
/** Notice visitors who use a form. Their pages are never drawn. */
const touchTracker = (signal: AbortSignal) => {
  const touched = new WeakSet<Document>();
  const watched = new WeakSet<Document>();
  return {
    isTouched({ ownerDocument }: HTMLFormElement) {
      return [ownerDocument, document].some(
        (page) => touched.has(page) || !watched.has(page) || isUsed(page)
      );
    },
    watch(tree: Document | ShadowRoot) {
      const page = "host" in tree ? tree.ownerDocument : tree;
      watched.add(page);
      for (const type of touches) {
        tree.addEventListener(
          type,
          ({ target }) => {
            if (isElement(target) && directForm(target)) {
              touched.add(page);
            }
          },
          { capture: true, passive: true, signal }
        );
      }
    },
  };
};

interface Task {
  fields: CatalogField[];
  form: HTMLFormElement;
  frameContext: string;
  isLegacy: boolean;
}
type Delivery =
  | { attempts: number; kind: "answered"; status: number }
  | { attempts: number; kind: "cancelled" | "catalog_missing" | "unreachable" };
interface PictureOptions {
  consent: ConsentKeeper;
  diagnostics: Diagnostics;
  knowledge: FormKnowledge;
  signal: AbortSignal;
  wire: Wire;
}
/** Send pictures of empty forms, so that accounts recognize them in Default. */
export const formPictures = ({
  consent,
  diagnostics,
  knowledge,
  signal,
  wire,
}: PictureOptions) => {
  const tracker = touchTracker(signal);
  const active = new Set<string>();
  const times = new Map<string, number>();
  const failed = new Set<string>();
  let queue: Promise<void> | undefined;
  let isSampled: boolean | undefined;

  const isRecent = (key: string, limit: number) => {
    const saved = consent.state.analytics ? Number(readLasting(key)) : 0;
    const time = Math.max(times.get(key) ?? 0, saved || 0);
    return time > 0 && Date.now() - time < limit;
  };
  const stamp = (key: string) => {
    times.set(key, Date.now());
    if (consent.state.analytics) {
      pruneLasting(start, week);
      writeLasting(key, String(Date.now()));
    }
  };
  const isCurrent = ({ fields, form, isLegacy }: Task) => {
    if (
      signal.aborted ||
      !form.isConnected ||
      !wire.isCapturing ||
      isIgnored(form) ||
      isTranslated(form)
    ) {
      return false;
    }
    const now = isLegacy ? legacyFields(form) : fieldsOfForm(form);
    return (
      now !== undefined &&
      printOf(now).structureHash === printOf(fields).structureHash
    );
  };
  /** Default answers 404 until it has filed the form itself. */
  const deliver = async (
    task: Task,
    path: Parameters<Wire["upload"]>[0],
    payload: Parameters<Wire["upload"]>[1]
  ): Promise<Delivery> => {
    let attempts = 0;
    for (const delay of retryDelays) {
      if (delay > 0) {
        // Each attempt depends on the previous answer.
        // oxlint-disable-next-line no-await-in-loop -- attempts follow each other
        await quietly(pause(signal, delay));
      }
      if (!isCurrent(task)) {
        return { attempts, kind: "cancelled" };
      }
      attempts += 1;
      // oxlint-disable-next-line no-await-in-loop -- attempts follow each other
      const status = await wire.upload(path, payload);
      if (status === 0) {
        return { attempts, kind: "unreachable" };
      }
      if (status !== 404) {
        return { attempts, kind: "answered", status };
      }
    }
    return { attempts, kind: "catalog_missing" };
  };
  const upload = async (task: Task, imageDataUrl: string, masked: number) => {
    const result = await deliver(task, formRoutes.picture, {
      build,
      fields: asRecords(task.fields),
      frameContext: task.frameContext,
      imageDataUrl,
      maskedControlCount: masked,
    });
    const { attempts, kind } = result;
    if (kind === "answered") {
      const isUploaded = isGood(result.status);
      diagnostics.picture(isUploaded ? "uploaded" : "upload_failed", {
        attempts,
      });
      return isUploaded;
    }
    diagnostics.picture(kind === "unreachable" ? "upload_failed" : kind, {
      attempts,
    });
    return false;
  };
  const reportFailure = async (task: Task, reason: string) => {
    const { structureHash } = printOf(task.fields);
    if (!lasting.has(reason) || failed.has(structureHash)) {
      return;
    }
    const result = await deliver(task, formRoutes.pictureFailure, {
      build,
      fields: asRecords(task.fields),
      frameContext: task.frameContext,
      reason,
    });
    if (result.kind !== "answered") {
      diagnostics.picture(`failure_report_${result.kind}`);
      return;
    }
    const { status } = result;
    if (isGood(status)) {
      failed.add(structureHash);
      diagnostics.picture("failure_reported");
    } else if (status === 429) {
      diagnostics.picture("failure_report_rate_limited");
    } else {
      diagnostics.picture(
        status >= 500 ? "failure_report_unavailable" : "failure_report_failed"
      );
    }
  };

  /** Draw a form. Returns whether Default has the picture. */
  const draw = async (task: Task) => {
    const { form, frameContext } = task;
    if (!isCurrent(task)) {
      diagnostics.picture("cancelled");
      return false;
    }
    const { height, width } = form.getBoundingClientRect();
    if (width < 1 || height < 1) {
      diagnostics.picture("no_size");
      return false;
    }
    const isTouched = () => tracker.isTouched(form);
    const refusal = refusalOf(form, isTouched());
    if (refusal) {
      diagnostics.picture("unmaskable", { refusal });
      await reportFailure(task, refusal);
      return false;
    }
    if (!canReadBack()) {
      diagnostics.picture("capture_unavailable");
      return false;
    }
    const eligibleControls = valueControls(form).length;
    let reason = "";
    const picture = await quietly(pictureOf(form, isTouched), (error) => {
      reason = failureName(error);
    });
    if (!picture) {
      diagnostics.picture("draw_failed", { drawFailure: reason });
      await reportFailure(task, reason);
      return false;
    }
    const { bytes, imageDataUrl, masked } = picture;
    if (bytes > largest) {
      diagnostics.picture("oversized");
      await reportFailure(task, "oversized");
      return false;
    }
    diagnostics.picture("captured", {
      eligibleControls,
      frameContext,
      imageBytes: bytes,
      maskedControls: masked,
    });
    return await upload(task, imageDataUrl, masked);
  };
  /** Work on one form at a time, while the browser has nothing else to do. */
  const enqueue = async (task: Task, key: string) => {
    const previous = queue;
    const run = async () => {
      if (previous) {
        await quietly(previous);
      }
      const { promise, resolve } = Promise.withResolvers<null>();
      const go = () => resolve(null);
      if ("requestIdleCallback" in window) {
        requestIdleCallback(go);
      } else {
        setTimeout(go, 0);
      }
      await promise;
      if (!signal.aborted && (await draw(task))) {
        stamp(key);
      }
    };
    const work = run();
    queue = work;
    await quietly(work, () => {
      diagnostics.picture("draw_failed", { drawFailure: "render_failed" });
    });
    active.delete(key);
  };

  const take = (
    form: HTMLFormElement,
    { catalog, isLegacy }: Pick<Decision, "catalog" | "isLegacy">
  ) => {
    const { fields } = catalog;
    if (isTranslated(form)) {
      diagnostics.picture("translated");
      return;
    }
    const { height, width } = form.getBoundingClientRect();
    if (width < 1 || height < 1) {
      diagnostics.picture("no_size");
      return;
    }
    const { contentHash, structureHash } = printOf(fields);
    const key = `${start}${structureHash}:${contentHash}`;
    const attemptKey = `${start}${structureHash}:attempt`;
    if (
      active.has(key) ||
      isRecent(key, week) ||
      isRecent(attemptKey, attemptLimit)
    ) {
      diagnostics.picture("throttled");
      return;
    }
    active.add(key);
    stamp(attemptKey);
    const frameContext =
      form.ownerDocument === document ? "top" : "same_origin";
    void enqueue({ fields, form, frameContext, isLegacy }, key);
  };
  /** Pictures of forms that Default knows are taken for some page views only. */
  const known = (form: HTMLFormElement, decision: Decision) => {
    const pictured = knowledge.current?.pictured;
    const { structureHash } = printOf(decision.catalog.fields);
    if (!pictured || pictured.includes(structureHash)) {
      return;
    }
    isSampled ??= Math.random() < sampleRate;
    if (isSampled) {
      take(form, decision);
    }
  };
  return {
    known,
    sent(form: HTMLFormElement, decision: Decision) {
      if (decision.reason === "shape_drift") {
        known(form, decision);
      } else {
        take(form, decision);
      }
    },
    watch: tracker.watch,
  };
};
export type Pictures = ReturnType<typeof formPictures>;
