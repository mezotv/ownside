import type { Fields } from "@ownside/core/values";

export interface DefaultComConsent {
  /** Permission for visitor and session IDs, page views and attribution. */
  analytics?: boolean;
  /** Permission for Website Intent and its partner. */
  marketing?: boolean;
}
export type ConsentSource = "api" | "default" | "queued" | "stored";

/** Where a scheduler opens. `false` shows none, and `true` opens it over the page. */
export type DisplayMode =
  | boolean
  | { loader?: boolean; target?: Element | string };

export interface RoutedForm {
  nucleusFormId: string;
  pixelFormId: string;
}

/** Values that identify the forms this page may report. */
export interface FormFilter {
  /** Report only these forms. */
  captureFormIds?: string[];
  excludeFormIds?: string[];
  /** Report every form of the page as this one. */
  pixelFormId?: string;
  /** Default forms that HubSpot serves under another ID. */
  routedForms?: RoutedForm[];
}

/** The object `window.__defaultPixel__` of an installation snippet. */
export interface DefaultComSnippet extends FormFilter {
  autoDisplayScheduler?: DisplayMode;
  consent?: DefaultComConsent;
  consentSetterInstalled?: boolean;
  consentSource?: ConsentSource;
  endpoint?: string;
  formsEndpoint?: string;
  key?: string;
  q?: ["setConsent", DefaultComConsent][];
  schedulerHandoffVerifyKey?: string;
  schedulerOrigins?: string[];
  setConsent?: (consent: DefaultComConsent) => void;
}

/** What Default answers for a visitor and a page. */
export interface IntentVisitor {
  anonymousId: string;
  publicKey: string;
}
/**
 * Identify a visitor with Vector. Default asks for this on pages where the account
 * uses Website Intent. Rejecting the promise reports a failure to Default.
 */
export type IdentifyVisitor = (
  visitor: IntentVisitor,
  signal: AbortSignal
) => Promise<void> | void;

export interface HandoffConfig {
  hideClose?: boolean;
  /** Text to show when the visitor closes the scheduler without a meeting. */
  messageOnNotBooked?: string;
  redirectOnBooked?: string;
  redirectOnBookedDelaySeconds?: number;
  redirectOnNotBooked?: string;
}

export interface SchedulerLook {
  background?: "default" | "transparent";
  theme?: "auto" | "dark" | "light";
}

/** What a visitor entered into a field that the page does not keep in a form. */
export interface InteractionOptions {
  /** Defaults to `focusout`. */
  eventType?: string;
  fieldName: string;
  /** Defaults to `email`. */
  fieldType?: string;
  fieldValue: string;
  formId?: string;
  formName?: string;
  /** Defaults to `html`. */
  formType?: string;
  pixelFormId?: string;
  /** Other answers that the visitor has given so far. */
  responses?: Fields;
}

export interface SubmitFormOptions extends SchedulerLook {
  /** Overrides the client's setting for this form. */
  autoDisplayScheduler?: DisplayMode;
  /** The `id` of the form on the page. */
  formId?: string;
  metadata?: Fields;
  /** The ID of the form in Default. */
  pixelFormId?: string;
  responses: Fields;
}
export interface SubmitFormResult {
  error?: string;
  outcome?: string;
  redirect?: { url: string };
  scheduler?: { url: string };
  status: number;
  submission?: { outcome: string; reason?: string };
  submissionId?: string;
  success: boolean;
  workflow?: Fields;
  workflowOutcome?: { outcome: string; reason?: string };
}

export type SchedulerTheme = NonNullable<SchedulerLook["theme"]>;
