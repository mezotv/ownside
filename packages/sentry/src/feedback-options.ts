import type { Primitive, Attachment } from "./events.js";
import { feedbackMessages } from "./feedback-api.js";

export type ColorScheme = "dark" | "light" | "system";
/** Colors of the widget. Each one becomes a CSS variable, such as `--accent-background`. */
export interface FeedbackTheme {
  accentBackground: string;
  accentForeground: string;
  background: string;
  border: string;
  boxShadow: string;
  errorColor: string;
  foreground: string;
  interactiveFilter: string;
  outline: string;
  successColor: string;
}
/** What a visitor sent with the form. */
export interface FeedbackFormData {
  attachments?: Attachment[] | undefined;
  email: string;
  message: string;
  name: string;
}
export interface FeedbackCallbacks {
  onFormClose?: (() => void) | undefined;
  onFormOpen?: (() => void) | undefined;
  /** The visitor has closed the confirmation, or it has timed out. */
  onFormSubmitted?: (() => void) | undefined;
  onSubmitError?: ((error: Error) => void) | undefined;
  onSubmitSuccess?:
    | ((data: FeedbackFormData, eventId: string) => void)
    | undefined;
}

const defaultText = {
  addScreenshotButtonLabel: "Add a screenshot",
  cancelButtonLabel: "Cancel",
  confirmButtonLabel: "Confirm",
  emailLabel: "Email",
  emailPlaceholder: "your.email@example.org",
  errorEmptyMessageText: feedbackMessages.ERROR_EMPTY_MESSAGE,
  errorForbiddenText: feedbackMessages.ERROR_FORBIDDEN,
  errorGenericText: feedbackMessages.ERROR_GENERIC,
  errorNoClientText: feedbackMessages.ERROR_NO_CLIENT,
  errorTimeoutText: feedbackMessages.ERROR_TIMEOUT,
  formTitle: "Report a Bug",
  hideToolText: "Hide",
  highlightToolText: "Highlight",
  isRequiredLabel: "(required)",
  messageLabel: "Description",
  messagePlaceholder: "What's the bug? What did you expect?",
  nameLabel: "Name",
  namePlaceholder: "Your Name",
  removeHighlightText: "Remove",
  removeScreenshotButtonLabel: "Remove screenshot",
  submitButtonLabel: "Send Bug Report",
  successMessageText: "Thank you for your report!",
  triggerAriaLabel: "",
  triggerLabel: "Report a Bug",
};
const defaultSettings = {
  /** Show the button as soon as the page is ready. */
  autoInject: true,
  /** Offer a screenshot where the browser can take one. */
  enableScreenshot: true,
  /** The id of the element that holds the widget. */
  id: "sentry-feedback",
  isEmailRequired: false,
  isNameRequired: false,
  showBranding: true,
  showEmail: true,
  showName: true,
};

export interface FeedbackSettings
  extends FeedbackCallbacks, Record<keyof typeof defaultText, string> {
  autoInject: boolean;
  colorScheme: ColorScheme;
  enableScreenshot: boolean;
  id: string;
  isEmailRequired: boolean;
  isNameRequired: boolean;
  /** Accepted for existing code. No script is loaded, so nothing needs it. */
  scriptNonce?: string | undefined;
  showBranding: boolean;
  showEmail: boolean;
  showName: boolean;
  styleNonce?: string | undefined;
  tags: Record<string, Primitive>;
  themeDark: Partial<FeedbackTheme>;
  themeLight: Partial<FeedbackTheme>;
  /** Fields of the Sentry user that fill in the form. */
  useSentryUser: { email: string; name: string };
}
export type FeedbackOptions = {
  [Name in keyof FeedbackSettings]?: FeedbackSettings[Name] | undefined;
};

const defaults: FeedbackSettings = {
  ...defaultSettings,
  ...defaultText,
  colorScheme: "system",
  tags: {},
  themeDark: {},
  themeLight: {},
  useSentryUser: { email: "email", name: "username" },
};

/** Options that a page leaves undefined keep their earlier value. */
const present = (options: FeedbackOptions): Partial<FeedbackSettings> =>
  Object.fromEntries(
    Object.entries(options).filter(([, value]) => value !== undefined)
  );

/** Run the callback of one form first, then the one of the integration. */
const both =
  <Values extends unknown[]>(
    first: ((...values: Values) => void) | undefined,
    second: ((...values: Values) => void) | undefined
  ) =>
  (...values: Values) => {
    first?.(...values);
    second?.(...values);
  };

export const mergeOptions = (
  base: FeedbackSettings,
  options: FeedbackOptions
): FeedbackSettings => ({
  ...base,
  ...present(options),
  onFormClose: both(options.onFormClose, base.onFormClose),
  onFormOpen: both(options.onFormOpen, base.onFormOpen),
  onFormSubmitted: both(options.onFormSubmitted, base.onFormSubmitted),
  onSubmitError: both(options.onSubmitError, base.onSubmitError),
  onSubmitSuccess: both(options.onSubmitSuccess, base.onSubmitSuccess),
  tags: { ...base.tags, ...options.tags },
  themeDark: { ...base.themeDark, ...options.themeDark },
  themeLight: { ...base.themeLight, ...options.themeLight },
});

export const readFeedbackOptions = (options: FeedbackOptions) =>
  mergeOptions(defaults, options);
