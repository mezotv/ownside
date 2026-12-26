import { fieldsOf, isPresent, isText } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Account } from "./config.js";
import type { Http } from "./http.js";

export const languages = [
  "cz",
  "da",
  "de",
  "en-US",
  "en-GB",
  "es",
  "fi",
  "fr-CA",
  "fr-FR",
  "it",
  "ja",
  "nl",
  "no",
  "pt-BR",
  "pt-PT",
  "sv",
] as const;

// The account normally supplies these. The wording here only fills gaps.
const appWording = {
  actionPostbackError: "Something went wrong. Please try again.",
  addToCartButtonLabel: "Add to cart",
  addedButtonLabel: "Added",
  addingToCartButtonLabel: "Adding",
  agent: "Agent",
  aiAgentEmailHandoverConfirmationMessage:
    "Thank you. We will continue by email.",
  aiAgentErrorHandoverMessage:
    "Something went wrong. We are finding someone who can help.",
  aiAgentHandoverFallbackMessage: "I am asking a colleague to help you.",
  aiPoweredChatDisclaimerText: "Some answers in this chat are written by AI.",
  backLabelBackAt: "Back at {time}",
  backLabelBackInAMinute: "Back in a minute",
  backLabelBackInAnHour: "Back in an hour",
  backLabelBackInHours: "Back in {value} hours",
  backLabelBackInMinutes: "Back in {value} minutes",
  backLabelBackOn: "Back on {weekday}",
  backLabelBackTomorrow: "Back tomorrow",
  campaignClickToReply: "Reply",
  cannotUploadMoreFiles:
    "You can add up to {maxFilesPerUpload} files at a time",
  chatWithUs: "Chat with us",
  clickToRetry: "Try again",
  close: "Close",
  contactFormAskAdditionalMessage: "Is there anything to add?",
  contactFormAskEmail: "Which email address can we reply to?",
  contactFormAskMessage: "Tell us more about your question.",
  contactFormAskSubject: "What is this about?",
  contactFormAskSubjectOther: "Describe the topic in a few words.",
  contactFormEndingMessage: "Thank you. We will reply by email.",
  contactFormIntro: "We are away, but you can leave a message.",
  contactFormIntroWithEmail:
    "We are away. Leave a message and we will email you.",
  contactFormSSPUnsuccessfulAskAdditionalMessage:
    "We are away. What else should we know?",
  emailCaptureBeginningIntro: "Please share your email address to start.",
  emailCaptureInputLabel: "Email address",
  emailCapturePlaceholder: "you@example.com",
  emailCaptureThanksText: "Thank you. We will reply here and by email.",
  emailCaptureTriggerBackOnlineAt: "We are back at {time}.",
  emailCaptureTriggerBackOnlineOn: "We are back on {weekday}.",
  emailCaptureTriggerTextBase: "Leave your email address and we will reply.",
  genericErrorButtonLabel: "Could not add",
  getRepliesByEmail: "Get replies by email",
  goToCheckoutButtonLabel: "Go to checkout",
  inputAttachmentLoadingPlaceholder: "Adding file",
  inputInitialPlaceholder: "Write a message",
  inputPlaceholder: "Write a message",
  inputReplyPlaceholder: "Reply",
  leaveAMessage: "Leave a message",
  messageDelivered: "Delivered",
  messageError: "The file could not be sent",
  messageNotDelivered: "Not delivered",
  messageSending: "Sending",
  moreLikeThis: "Similar products",
  noImageAvailable: "No picture",
  outOfStockButtonLabel: "Sold out",
  privacyNoticeAiBody: "Parts of this chat are handled by AI.",
  privacyNoticeAiLabel: "Uses AI",
  privacyNoticeConfirmLabel: "OK",
  privacyNoticePrivacyLabel: "Privacy policy",
  privacyNoticeTitle: "Privacy",
  privacyPolicyDisclaimer:
    "We store this conversation so that we can help you.",
  productQuestionShort: "Product question",
  readLess: "Read less",
  readMore: "Read more",
  reloadPage: "Reload the page",
  requireEmailCaptureIntro:
    "Which email address can we use if we lose contact?",
  requiredEmail: "Enter your email address",
  resetConversation: "Start a new conversation",
  seePreviousMessage: "Previous message",
  send: "Send",
  shopClosed: "{shopName} is closed",
  shopClosingInAMinute: "{shopName} closes in a minute",
  shopClosingInLessThanAMinute: "{shopName} is about to close",
  shopClosingSoon: "{shopName} closes in {minutes} minutes",
  showDetailsButtonLabel: "Show details",
  subscribeAndSaveLabel: "Subscribe and save",
  thanksForReachingOut: "Thank you for your message.",
  thatsAll: "That is all",
  totalPriceLabel: "Total",
  uploadFileSmallerThan: "Files must be smaller than {maxFileSize}",
  usualReplyTimeDay: "Usually replies in a day",
  usualReplyTimeHours: "Usually replies in a few hours",
  usualReplyTimeMinutes: "Usually replies in a few minutes",
  waitForAnAgent: "Wait for someone",
  waitTimeAgentsAreBusy: "Everyone is busy at the moment.",
  waitTimeAgentsAreBusySorryToHearThat:
    "Sorry about that. Everyone is busy at the moment.",
  waitTimeLongEmailCaptured: "We will reply here and by email.",
  waitTimeLongHeader: "Replies take longer than usual",
  waitTimeMediumEmailCaptured:
    "Someone will reply in about {waitTime} minutes.",
  waitTimeMediumHeader: "Replies in a few minutes",
  waitTimeMediumSorryToHearThat:
    "Sorry about that. Someone will reply in about {waitTime} minutes.",
  waitTimeShortEmailCaptured: "Someone will be with you shortly.",
  waitTimeShortHeader: "Replies right away",
  waitTimeShortSorryToHearThat:
    "Sorry about that. Someone will be with you shortly.",
};

const portalWording = {
  aiAgentAlmostThere: "Almost there",
  aiAgentAnalyzing: "Reading your message",
  aiAgentAuthenticationSuccess: "I signed in.",
  aiAgentGatheringDetails: "Looking up details",
  aiAgentReasoningHandover: "Finding a colleague",
  aiAgentReasoningLookingUp: "Looking for an answer",
  aiAgentReasoningOrderDetails: "Looking at your order",
  aiAgentReasoningProductDetails: "Looking at the product",
  aiAgentReasoningProductDetailsWithPreview: "Looking at these products",
  aiAgentReasoningSearchingProducts: "Looking for products",
  aiAgentReasoningSearchingProductsAndDiscounts:
    "Looking for products and offers",
  aiAgentReasoningSearchingProductsAndDiscountsWithPreview: "Comparing offers",
  aiAgentReasoningSearchingProductsWithPreview: "Comparing products",
  aiAgentThinking: "Thinking",
  aiConfusingResponse: "The answer was confusing",
  aiDidntSolveIssue: "It did not solve my problem",
  aiInaccurateInfo: "The answer was wrong",
  aiUnsatisfactoryOutcome: "I did not like the outcome",
  alreadySignedIn: "Signed in",
  articleRecommendationInputPlaceholder: "Ask a question",
  articleThatMayHelp: "This article may help:",
  attachUpToFiles: "You can add up to {number} files.",
  attemptedDelivery: "Delivery attempted",
  awaitingFulfillment: "Awaiting fulfillment",
  awaitingPayment: "Awaiting payment",
  backToHome: "Back to start",
  billingInformation: "Billing address",
  cancel: "Cancel",
  cancelFulfillment: "Cancel order",
  cancelMessageDescription: "I would like to cancel this order.",
  cancelOrder: "Cancel order",
  cancelOrderShort: "Cancel an order",
  cancelled: "Canceled",
  change: "Change",
  checkEmail: "Check your email",
  checkSpamFolder: "Check your spam folder if you cannot find the code.",
  checkpointAttemptFail: "Delivery attempted",
  checkpointAvailableForPickup: "Ready for pickup",
  checkpointDelayed: "Delayed",
  checkpointDelivered: "Delivered",
  checkpointException: "Delivery problem",
  checkpointExpired: "No recent updates",
  checkpointInTransit: "In transit",
  checkpointInfoReceived: "Carrier informed",
  checkpointOrderPlaced: "Order placed",
  checkpointOutForDelivery: "Out for delivery",
  checkpointPending: "Pending",
  checkpointPickedUp: "Picked up",
  codeSentTo: "We sent a code to",
  codeWillExpire: "The code is valid for 10 minutes.",
  completeReturnDeepLink: "Complete your return in the window that opened.",
  confirmed: "Confirmed",
  continue: "Continue",
  continueToSignIn: "Continue to sign in",
  createdAt: "Ordered",
  customerHasNoOrdersEmail: "There are no orders for this email address.",
  customerHasNoOrdersPhone: "There are no orders for this phone number.",
  delivered: "Delivered",
  deliveredOn: "Delivered on",
  discountCodeCtaCopied: "Copied",
  email: "Email",
  enterCode: "Enter the code",
  errorFetchingOrders: "Your orders could not be loaded.",
  errorGeneratingReturnPortalLink: "The return page could not be opened.",
  estimatedDelivery: "Expected delivery",
  expectToBeDeliveredBy: "Expected",
  failedDelivery: "Delivery failed",
  failure: "Delivery failed",
  feedbackSubmitted: "Thank you for the feedback",
  fileExtensionNotSupported: "This type of file is not supported",
  fulfillment: "Shipment",
  goBack: "Go back",
  goToReturnPortal: "Open the return page",
  happyToHelp: "Happy to help!",
  home: "Home",
  howCanIHelp: "How can we help?",
  iWouldLikeToReturnTheFollowingItems: "I would like to return these items.",
  imLookingFor: "What are you looking for?",
  inTransit: "In transit",
  invalidCode: "This code is not valid",
  invalidEmail: "Enter a valid email address",
  invalidPhoneNumber: "Enter a valid phone number",
  itemNames: "Items",
  itemsRequestedForReturn: "Items to return",
  labelPrinted: "Label printed",
  labelPurchased: "Label bought",
  lastUpdated: "Last updated",
  maxVerificationAttemptsReached: "Too many attempts. Ask for a new code.",
  myItems: "My items",
  myOrders: "Orders",
  needHelp: "Do you need help?",
  needMoreHelp: "I need more help",
  noContinueToSignIn: "No, sign in",
  noINeedMoreHelp: "No, I need more help",
  numberOfItemSelectedLabel: "{count} item selected",
  numberOfItemsSelectedLabel: "{count} items selected",
  onHold: "On hold",
  order: "Order",
  orderCreated: "Ordered",
  orderNumber: "Order number",
  orderPlaced: "Order placed",
  other: "Other",
  outForDelivery: "Out for delivery",
  partiallyFulfilled: "Partly fulfilled",
  partiallyRefunded: "Partly refunded",
  payment: "Payment",
  price: "Price",
  processingFulfillment: "In preparation",
  productQuestion: "Product question",
  quantity: "Quantity",
  quickAnswers: "Quick answers",
  readyForPickup: "Ready for pickup",
  receiveByEmail: "Receive by email",
  refunded: "Refunded",
  reportIssue: "Report a problem",
  reportIssueShort: "Report a problem",
  requestCancellation: "Request cancellation",
  requestReturn: "Request return",
  resendCode: "Send a new code",
  retry: "Try again",
  return: "Return",
  returnItems: "Return items",
  returnOrder: "Return an order",
  scheduled: "Scheduled",
  see1MoreOrder: "Show 1 more order",
  seeLastConversation: "See last conversation",
  seeMoreOrders: "Show {nextPageOrderCount} more orders",
  selectAll: "Select all",
  selectItems: "Select items",
  selectedItem: "Selected item",
  selectedItems: "Selected items",
  sendCode: "Send code",
  sendUsAMessage: "Send us a message",
  shipment: "Shipment",
  shipmentBeingDelivered: "This shipment is on its way.",
  shipping: "Shipping",
  shippingAddress: "Shipping address",
  shippingInformation: "Shipping address",
  signIn: "Sign in",
  signInDifferentAccount: "Use another account",
  signInEmail: "Sign in with email",
  signInPhone: "Sign in with phone",
  signInToContinue: "Sign in to continue",
  signOut: "Sign out",
  signedWith: "Signed in with",
  sms: "SMS",
  sorryToHearThatEmailRequired:
    "Sorry about that. Leave your email address so that we can help.",
  sorryToHearThatHandoverToLiveChatFewHours:
    "Sorry about that. We usually reply in a few hours.",
  sorryToHearThatHandoverToLiveChatFewMinutes:
    "Sorry about that. We usually reply in a few minutes.",
  stayInChat: "Stay in the chat",
  subject: "Subject",
  submit: "Submit",
  subtotal: "Subtotal",
  supportAgentAdditionalQuestions: "Is there anything else we should know?",
  supportAgentAdditionalQuestionsChatRedesignMinutes:
    "The wait is about {{minutes}} minutes.",
  supportAgentAdditionalQuestionsChatRedesignMoreThan:
    "The wait is longer than 15 minutes.",
  supportAgentAdditionalQuestionsChatRedesignSoon: "It will not take long.",
  supportAgentJoined: "{{name}} joined",
  supportAgentJoining: "Someone is joining",
  total: "Total",
  track: "Track",
  trackAndManageMyOrders: "Track and manage my orders",
  trackOrder: "Track order",
  trackOrderSentVia: "Sent with {trackingCompany}",
  trackOrderShort: "Track an order",
  trackOrders: "Track orders",
  tracking: "Tracking",
  trackingNumber: "Tracking number",
  trackingUrl: "Tracking page",
  unfulfilled: "Unfulfilled",
  verificationCodeField: "Verification code",
  verifyOrderDetails: "Sign in to see order details",
  wasThatHelpful: "Did that help?",
  wasThisHelpful: "Did this help?",
  wasThisRelevant: "Was this what you were looking for?",
  whatIsWrongWithOrder: "What is wrong with this order?",
  yesCloseMyRequest: "Yes, that helped",
  yesThankYou: "Yes, thank you",
  yesThanks: "Yes, thanks",
  yourEmail: "Your email address",
  yourOrders: "Your orders",
  yourPhoneNumber: "Your phone number",
};
export type AppText = keyof typeof appWording;
export type PortalText = keyof typeof portalWording;

const fill = (text: string, values: Record<string, number | string>) =>
  text.replaceAll(/\{\{?(?<name>\w+)\}\}?/gu, (match, name: string) =>
    String(values[name] ?? match)
  );

const similar = (language: string) =>
  languages.find((known) => known.startsWith(language.slice(0, 2)));

/** Match an account language to the given one, then to the languages of the browser. */
export const chooseLanguage = (account: Account, given?: string) => {
  const offered = new Set([account.primaryLanguage, ...account.languages]);
  const pick = (wanted: string) => {
    if (offered.has(wanted)) {
      return wanted;
    }
    const code = wanted.slice(0, 2).toLowerCase();
    return [...offered].find((language) =>
      // The service names Czech after its country.
      language.toLowerCase().startsWith(code === "cs" ? "cz" : code)
    );
  };
  return (
    [...(given ? [given] : []), ...navigator.languages]
      .map(pick)
      .find(isPresent) ?? account.primaryLanguage
  );
};

const wordsOf = (source: Fields) =>
  Object.fromEntries(
    Object.entries(source).filter(([, value]) => isText(value) && value)
  );

/** All interface texts. The page can replace single ones at any time. */
export const createTexts = (account: Account, language: string) => {
  let app: Fields = { ...appWording, ...wordsOf(account.texts) };
  let showsKeys = false;
  let portal: Fields = { ...portalWording, ...wordsOf(account.portalTexts) };
  const merge = (source: Fields) => {
    app = { ...app, ...wordsOf(fieldsOf(source.texts)) };
    portal = { ...portal, ...wordsOf(fieldsOf(source.sspTexts)) };
  };
  merge(fieldsOf(account.translations[language]));
  const changed = new Set<string>();
  return {
    all: () => ({ sspTexts: { ...portal }, texts: { ...app } }),
    app: (key: AppText, values: Record<string, number | string> = {}) =>
      showsKeys ? key : fill(String(app[key] ?? key), values),
    has: (key: string) => key in app || key in portal,
    /** The page replaced this text. */
    isChanged: (key: AppText) => changed.has(key),
    language,
    /** Other languages than the primary one are not part of the account settings. */
    async load(http: Http) {
      if (language === account.primaryLanguage) {
        return;
      }
      const { ok, value } = await http.send({
        url: `${account.apiUrl}/translations?lang=${encodeURIComponent(similar(language) === undefined ? "en-US" : language)}`,
      });
      if (ok) {
        const source = fieldsOf(value);
        merge(source.texts ? source : { texts: source });
        merge(fieldsOf(account.translations[language]));
      }
    },
    /** Read a portal text by a key that comes from order data. */
    named: (key: string) =>
      showsKeys ? key : String(portal[key] ?? app[key] ?? key),
    portal: (key: PortalText, values: Record<string, number | string> = {}) =>
      showsKeys ? key : fill(String(portal[key] ?? key), values),
    /** Show the names of the texts, so that a developer can find them. */
    showKeys(show: boolean) {
      showsKeys = show;
    },
    updateApp(changes: Fields) {
      const words = wordsOf(changes);
      app = { ...app, ...words };
      for (const key of Object.keys(words)) {
        changed.add(key);
      }
    },
    updatePortal(changes: Fields) {
      portal = { ...portal, ...wordsOf(changes) };
    },
  };
};
export type Texts = ReturnType<typeof createTexts>;
