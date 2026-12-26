import type { Fields } from "@ownside/core/values";

import type { FormRouter, SkippedForm } from "./form-routes.js";
import type { PageSubmitter } from "./page-submit.js";
import { parseUrl } from "./protocol.js";
import type { TreeTracker } from "./trees.js";

/** What the listeners for forms of other services share. */
export interface VendorFormOptions {
  router: FormRouter;
  scope: ParentNode;
  signal: AbortSignal;
  submitter: PageSubmitter;
  trees: TreeTracker;
}
interface VendorForm {
  id: string | undefined;
  kind: string;
  marks: string[];
}
interface VendorSubmission extends VendorForm {
  metadata: Fields;
  responses: Fields;
}

export const hostOf = (origin: string) =>
  parseUrl(origin)?.hostname || undefined;
export const sourceKind = (
  source: MessageEventSource | null,
  frame: HTMLIFrameElement | undefined
) => {
  if (frame) {
    return "frame";
  }
  return source === window ? "window" : "none";
};
/** Send a form that another service reported, if the page and account allow it. */
export const vendorGate = ({ router, submitter }: VendorFormOptions) => ({
  accepts(form: VendorForm, name: string, about: SkippedForm) {
    if (!submitter.allows(form)) {
      return false;
    }
    const reason = form.marks.length > 0 ? undefined : router.refuse([name]);
    if (reason) {
      router.skipped(name, reason, about);
    }
    return !reason;
  },
  async send({ metadata, ...form }: VendorSubmission) {
    await submitter.submit(
      { ...form, details: {} },
      { isScheduler: true, metadata }
    );
  },
});
