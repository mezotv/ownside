import type { Fields, Value } from "@ownside/core/values";

import { reportMetrics } from "../api.js";
import type { Tracker } from "../tracker.js";
import { readLinkIdentity } from "../visit.js";
import type { Form } from "./data.js";
import { isMobile } from "./device.js";
import { detectPlatform } from "./product.js";
import { readCampaign } from "./visitor-events.js";

/** Page events, with Klaviyo's name for the metric and for its reports. */
const metrics = {
  clickedRedirectToInbox: ["clickedRedirectToInbox", undefined],
  close: ["closeModal", "closed_form"],
  closeTeaser: ["closeTeaser", "closed_teaser"],
  dynamicButtonBackInStockClicked: [
    "dynamicButtonBackInStockClicked",
    "dynamic_button_back_in_stock_clicked",
  ],
  dynamicButtonBackInStockPlaced: [
    "dynamicButtonBackInStockPlaced",
    "dynamic_button_back_in_stock_placed",
  ],
  embedOpen: ["loadedEmbed", "viewed_form"],
  errorView: ["showErrorView", undefined],
  failedAgeGate: ["failedAgeGate", "failed_age_gate"],
  failedToRedirectToInbox: ["failedToRedirectToInbox", undefined],
  hideRedirectToInbox: ["hideRedirectToInbox", undefined],
  klaviyoBranding: ["clickedKlaviyoBranding", undefined],
  open: ["openModal", "viewed_form"],
  openFormActionFormOpened: ["openFormActionFormOpened", undefined],
  qualify: ["qualifyModal", "qualified_form"],
  receivedOutcomeView: ["receivedOutcomeView", undefined],
  receivedOutcomeViewAndCouponCode: [
    "receivedOutcomeViewAndCouponCode",
    undefined,
  ],
  redirectedToDeepLink: ["redirectedToDeepLink", "engaged_with_form"],
  redirectedToUrl: ["redirectedToUrl", "engaged_with_form"],
  redirectedToUrlFromStep: ["redirectedToUrlFromStep", "submitted_form_step"],
  redirectedToWebUrl: ["redirectedToWebUrl", "engaged_with_form"],
  requestBlockedByWAF: ["requestBlockedByWAF", "bot_protection"],
  resendOptInCode: ["resendOptInCode", undefined],
  stepSubmit: ["stepSubmit", "submitted_form_step"],
  submit: ["submitModal", "engaged_with_form"],
  submitBackInStockForm: [
    "submitBackInStockForm",
    "submitted_back_in_stock_form",
  ],
  submitBackInStockStep: [
    "submitBackInStockStep",
    "submitted_back_in_stock_form_step",
  ],
  submitOptInCode: ["submitOptInCode", "engaged_with_form"],
  submitRateLimit: ["submitRateLimit", undefined],
  submitSpinToWin: ["submitSpinToWin", undefined],
  subscribedViaSMS: ["subscribedViaSMS", "engaged_with_form"],
  subscribedViaWhatsApp: ["subscribedViaWhatsApp", "engaged_with_form"],
  viewedStep: ["viewedStep", "viewed_form_step"],
} as const;
export type FormEvent = keyof typeof metrics;
/** Events that the page does not hear. */
const internal = new Set<FormEvent>([
  "dynamicButtonBackInStockClicked",
  "dynamicButtonBackInStockPlaced",
  "errorView",
  "failedAgeGate",
  "hideRedirectToInbox",
  "klaviyoBranding",
  "qualify",
  "receivedOutcomeView",
  "receivedOutcomeViewAndCouponCode",
  "requestBlockedByWAF",
  "resendOptInCode",
  "submitRateLimit",
  "submitSpinToWin",
]);

const snake = (name: string) =>
  name
    .replaceAll(/(?<end>[\da-z])(?<start>[A-Z])/gu, "$<end>_$<start>")
    .replaceAll(/[\s-]+/gu, "_")
    .toLowerCase();
const snakeKeys = (fields: Fields): Fields =>
  Object.fromEntries(
    Object.entries(fields).map(([name, value]) => [snake(name), value])
  );

export interface Report {
  details?: Fields;
  /** What the visitor entered. */
  fields?: Fields | undefined;
  /** Pass false to tell only the page. */
  isMeasured?: boolean;
}

/** Tells Klaviyo and the page what happens to one open form. */
export class Reporter {
  private readonly form: Form;
  private readonly number: string | undefined;
  private readonly signal: AbortSignal;
  private readonly tracker: Tracker;

  constructor(
    tracker: Tracker,
    signal: AbortSignal,
    form: Form,
    number?: string
  ) {
    this.tracker = tracker;
    this.signal = signal;
    this.form = form;
    this.number = number;
  }

  /** The promise settles when the request ends, so a redirect can wait for it. */
  async report(event: FormEvent, options: Report = {}) {
    const { details, fields, isMeasured = true } = options;
    const [metric, service] = metrics[event];
    if (!internal.has(event)) {
      this.announce(event, fields);
    }
    if (isMeasured && !this.form.isPreview) {
      await this.send(metric, service, {
        ...details,
        ...(fields && { submitted_fields: snakeKeys(fields) }),
      });
    }
  }

  private announce(type: FormEvent, metaData: Value) {
    const { id: formId, versionId: formVersionId } = this.form;
    window.dispatchEvent(
      new CustomEvent("klaviyoForms", {
        detail: {
          companyId: this.tracker.owner,
          formId,
          formVersionId,
          ...(metaData !== undefined && { metaData }),
          type,
        },
      })
    );
  }

  private async send(
    metric: string,
    service: string | undefined,
    details: Fields
  ) {
    const { identity, owner } = this.tracker;
    if (!owner || this.signal.aborted) {
      return;
    }
    const { hostname, href, origin, pathname } = location;
    const link = readLinkIdentity(owner);
    const { isBackInStock } = this.form;
    const group = isBackInStock ? "back-in-stock" : "signup-forms";
    await reportMetrics(this.signal, owner, group, [
      {
        event_details: {
          ...details,
          ...(isBackInStock && { back_in_stock_platform: detectPlatform() }),
          cid: identity.clientId || undefined,
          device_type: isMobile() ? "MOBILE" : "DESKTOP",
          form_id: this.form.id,
          form_type: this.form.type,
          form_version_c_id: this.number,
          form_version_id: this.form.versionId,
          has_exchange_token: Boolean(identity.exchangeId ?? link?._kx),
          hostname,
          href,
          is_client: true,
          page_url: origin + pathname,
          ...readCampaign(),
        },
        log_to_metrics_service: service !== undefined,
        log_to_s3: true,
        log_to_statsd: true,
        metric,
        ...(service && { metric_service_event_name: service }),
      },
    ]);
  }
}
