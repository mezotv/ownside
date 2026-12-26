/** Amounts come from the shop with their currency. */
export interface ProductFacts {
  before: string | undefined;
  price: string | undefined;
  rating: string;
  reviews: number;
}
const productFacts = ({ before, price, rating, reviews }: ProductFacts) =>
  [
    price,
    before && `was ${before}`,
    rating && `rated ${rating}${reviews ? ` in ${reviews} reviews` : ""}`,
  ]
    .filter(Boolean)
    .join(", ");

/** Text of the messenger. Content from the workspace is not translated. */
export interface IntercomLabels {
  addToCart: string;
  addToCartMessage: (product: string) => string;
  app: string;
  articleOpen: string;
  bookMeeting: string;
  attach: string;
  back: string;
  cancel: string;
  cart: (count: number, total: string | undefined) => string;
  checkout: string;
  checklistProgress: (done: number, total: number) => string;
  close: string;
  closeWindow: string;
  completeTask: string;
  continueConversation: string;
  conversation: string;
  createTicket: string;
  dismiss: string;
  done: string;
  email: string;
  empty: string;
  formError: string;
  gif: string;
  gifSearch: string;
  gifSend: string;
  help: string;
  helpful: string;
  home: string;
  invalidEmail: string;
  later: string;
  loading: string;
  meeting: string;
  meetingBooked: string;
  meetingConfirm: string;
  meetingNone: string;
  meetingTaken: string;
  meetingUnavailable: string;
  message: string;
  messages: string;
  minutes: (count: number) => string;
  newConversation: string;
  news: string;
  next: string;
  notification: string;
  open: string;
  /** The session ended. */
  outdated: string;
  reload: string;
  openFailed: string;
  other: string;
  placeholder: string;
  poweredBy: string;
  previous: string;
  remark: string;
  required: string;
  resize: string;
  retry: string;
  search: string;
  select: string;
  send: string;
  startTour: string;
  stillWorking: string;
  submit: string;
  survey: string;
  tasks: string;
  thanks: string;
  tickets: string;
  tooltip: string;
  tour: string;
  typing: (name: string) => string;
  unread: (count: number) => string;
  /** The message field while it is folded away during scrolling. */
  askHere: string;
  attachments: string;
  closeSearch: string;
  files: string;
  images: string;
  matchNext: string;
  matchPrevious: string;
  menu: string;
  searchConversation: string;
  transcript: string;
  transcriptFailed: string;
  windowNarrow: string;
  windowWide: string;
  callConnecting: string;
  callEnd: string;
  callFailed: string;
  callListening: string;
  callSpeaking: string;
  callStart: string;
  microphone: string;
  microphoneDenied: string;
  mute: string;
  product: string;
  productFacts: (facts: ProductFacts) => string;
  recordCancel: string;
  recordStart: string;
  recordStop: string;
  recorderAbout: string;
  recorderAccept: string;
  recorderAllow: string;
  recorderAskAgain: string;
  recorderBlocked: string;
  recorderDecline: string;
  recorderDiagnostics: string;
  recorderExpired: string;
  recorderTitle: string;
  recorderWarning: string;
  recordingFailed: string;
  recordingTooLarge: string;
  related: string;
  unmute: string;
  unrelated: string;
  viewInStore: string;
  emailFirst: string;
  /** A bot passes the conversation on. */
  context: string;
  contextOpen: string;
  handover: string;
  handoverDone: string;
  handoverFailed: string;
  viewConversation: string;
  getNotified: string;
  invalidPhone: string;
  notifiedByEmail: string;
  notifiedBySms: string;
  phone: string;
  sms: string;
  plan: string;
  planFailed: string;
  planOld: string;
  planProgress: (done: number, total: number) => string;
  ticketChanged: (status: string, teammate: string) => string;
  /** Names of the states that the service has. */
  ticketStates: Readonly<Record<string, string>>;
  ticketStatus: (status: string) => string;
  viewDetails: string;
}

export const intercomLabels: IntercomLabels = {
  addToCart: "Add to cart",
  addToCartMessage: (product) => `Can you add ${product} to my cart please`,
  app: "App",
  articleOpen: "Read the article in a new tab",
  askHere: "Ask a question",
  attach: "Attach a file",
  attachments: "Files in this conversation",
  back: "Go back",
  bookMeeting: "Book a meeting",
  callConnecting: "Connecting",
  callEnd: "End",
  callFailed: "The call could not go on.",
  callListening: "Listening",
  callSpeaking: "Speaking",
  callStart: "Speak to Fin",
  cancel: "Cancel",
  cart: (count, total) =>
    `${count === 1 ? "1 item" : `${count} items`} in your cart${total ? `, ${total}` : ""}`,
  checklistProgress: (done, total) => `${done} of ${total} done`,
  checkout: "Continue to checkout",
  close: "Close messenger",
  closeSearch: "Close search",
  closeWindow: "Close window",
  completeTask: "Mark as complete",
  context: "Passed on from another conversation",
  contextOpen: "Open that conversation",
  continueConversation: "Continue your conversation",
  conversation: "Conversation",
  createTicket: "Create ticket",
  dismiss: "Dismiss",
  done: "Done",
  email: "Email",
  emailFirst: "Leave your email address so that we can reply to you.",
  empty: "Nothing here yet",
  files: "Files",
  formError: "This could not be sent. Try again.",
  getNotified: "Where can we send you a reply?",
  gif: "GIF",
  gifSearch: "Search GIFs",
  gifSend: "Send gif",
  handover: "Talk to the team",
  handoverDone: "Open the conversation with the team",
  handoverFailed: "The team could not be reached. Try again.",
  help: "Help",
  helpful: "Did this answer your question?",
  home: "Home",
  images: "Images",
  invalidEmail: "Enter a valid email address",
  invalidPhone: "Enter a phone number that starts with + and the country code",
  later: "Remind me later",
  loading: "Loading",
  matchNext: "Next match",
  matchPrevious: "Previous match",
  meeting: "Pick a time to meet",
  meetingBooked: "Your meeting is booked.",
  meetingConfirm: "Book this time",
  meetingNone: "No free times this month.",
  meetingTaken: "Someone just took that time. Pick another one.",
  meetingUnavailable: "Meetings cannot be booked right now.",
  menu: "More options",
  message: "Message",
  messages: "Messages",
  microphone: "Microphone",
  microphoneDenied:
    "The microphone is not available. Check the browser settings.",
  minutes: (count) => (count === 1 ? "1 minute" : `${count} minutes`),
  mute: "Mute",
  newConversation: "Send us a message",
  news: "News",
  next: "Next",
  notification: "New message",
  notifiedByEmail: "Replies appear here and go to",
  notifiedBySms: "Replies appear here and in text messages to",
  open: "Open messenger",
  openFailed: "The messenger could not be loaded.",
  other: "Something else",
  outdated: "Reload the page to see new messages.",
  phone: "Phone number",
  placeholder: "Write a message",
  plan: "Your plan",
  planFailed: "This plan is not available right now.",
  planOld: "A newer version of this plan is further down.",
  planProgress: (done, total) => `${done} of ${total} done`,
  poweredBy: "Runs on Intercom",
  previous: "Previous",
  product: "Product",
  productFacts,
  recordCancel: "Cancel transcription",
  recordStart: "Start recording",
  recordStop: "Stop recording",
  recorderAbout: "The recording shows the support team what goes wrong.",
  recorderAccept: "Share my screen",
  recorderAllow: "Allow pop-up windows for this site and try again.",
  recorderAskAgain: "Ask the support team for a new link.",
  recorderBlocked: "The browser blocked the recording window",
  recorderDecline: "No thanks",
  recorderDiagnostics: "It includes the requests and errors of this messenger.",
  recorderExpired: "This recording link no longer works",
  recorderTitle: "Record your screen for support",
  recorderWarning:
    "Close private windows first, and do not type passwords or card numbers. Everything on the screen is recorded.",
  recordingFailed: "The recording could not be turned into text.",
  recordingTooLarge: "This recording is too large.",
  related: "Are any of these related to your question?",
  reload: "Reload",
  remark: "Tell us more",
  required: "This answer is needed",
  resize: "Resize the messenger",
  retry: "Try again",
  search: "Search for help",
  searchConversation: "Search in this conversation",
  select: "Choose one",
  send: "Send",
  sms: "Text message",
  startTour: "Start",
  stillWorking: "Still working on it",
  submit: "Submit",
  survey: "Survey",
  tasks: "Tasks",
  thanks: "Thank you",
  ticketChanged: (status, teammate) =>
    teammate
      ? `${teammate} set this ticket to "${status}"`
      : `This ticket is now "${status}"`,
  ticketStates: {
    in_progress: "In progress",
    resolved: "Resolved",
    submitted: "Submitted",
    waiting_on_customer: "Waiting for you",
  },
  ticketStatus: (status) => `Status: ${status}`,
  tickets: "Tickets",
  tooltip: "Tip",
  tour: "Product tour",
  transcript: "Download this conversation",
  transcriptFailed: "The conversation could not be downloaded. Try again.",
  typing: (name) => (name ? `${name} is typing` : "Typing"),
  unmute: "Unmute",
  unread: (count) =>
    count === 1 ? "1 unread message" : `${count} unread messages`,
  unrelated: "No related answers",
  viewConversation: "Open the conversation",
  viewDetails: "See the ticket",
  viewInStore: "View in store",
  windowNarrow: "Make the window narrower",
  windowWide: "Make the window wider",
};
