import { englishLabels } from "@ownside/widget/labels";
import type { ChatLabels } from "@ownside/widget/labels";

/** Every text that the messenger shows and that the account does not write. */
export interface ZendeskLabels extends ChatLabels {
  aiDisclaimer: string;
  articleMissing: string;
  articleUpdated: (date: string) => string;
  attachmentHint: string;
  cancel: string;
  channels: Record<"instagram" | "messenger" | "whatsapp", string>;
  channelCode: string;
  channelFailed: string;
  channelLoading: string;
  channelOpen: string;
  channelScan: string;
  connected: string;
  contactTitle: string;
  description: string;
  email: string;
  emailInvalid: string;
  endConversation: string;
  endQuestion: string;
  failed: string;
  fieldRequired: string;
  fileTooLarge: string;
  formChoice: string;
  formFailed: string;
  formSent: string;
  /** The text that a visitor sends to continue in WhatsApp. */
  linkCode: (code: string) => string;
  loadEarlier: string;
  menu: string;
  name: string;
  next: string;
  openArticle: string;
  optional: (label: string) => string;
  privacy: string;
  privacyLink: string;
  queueAssigned: string;
  queuePosition: (ahead: number) => string;
  queueTime: (lower: number, upper: number) => string;
  reconnecting: string;
  removeFile: (name: string) => string;
  retry: string;
  soundOff: string;
  soundOn: string;
  sendForm: string;
  sources: string;
  thinking: string;
  transcript: string;
  untitled: string;
  unlink: Record<"instagram" | "messenger" | "whatsapp", string>;
  callConnected: string;
  callConsent: string;
  callAllow: string;
  callDeny: string;
  callEnd: string;
  callFailed: string;
  callMute: string;
  callUnmute: string;
  callStarting: string;
  callBusy: string;
  linkPending: string;
  showOnMap: string;
  view: string;
}

const minutes = (seconds: number) => Math.max(1, Math.round(seconds / 60));

export const zendeskLabels: ZendeskLabels = {
  ...englishLabels,
  aiDisclaimer: "Answers can come from AI and may contain mistakes.",
  articleMissing: "This article could not be loaded.",
  articleUpdated: (date) => `Updated ${date}`,
  attachmentHint: "Add files",
  callAllow: "Allow recording",
  callBusy: "Nobody can answer the phone right now.",
  callConnected: "The call is connected.",
  callConsent: "May this call be recorded?",
  callDeny: "Do not record",
  callEnd: "End call",
  callFailed: "The call did not work. Try again.",
  callMute: "Mute",
  callStarting: "Calling",
  callUnmute: "Unmute",
  cancel: "Cancel",
  channelCode: "QR code that opens this conversation on your phone",
  channelFailed: "This channel could not be opened. Try again.",
  channelLoading: "Getting your link…",
  channelOpen: "Open on this device",
  channelScan: "Scan the code with your phone to continue there.",
  channels: {
    instagram: "Continue on Instagram",
    messenger: "Continue on Messenger",
    whatsapp: "Continue on WhatsApp",
  },
  connected: "You are connected.",
  contactTitle: "Contact us",
  description: "How can we help?",
  email: "Email",
  emailInvalid: "Enter an email address like name@example.com.",
  endConversation: "End conversation",
  endQuestion: "Do you want to end this conversation?",
  failed: "The conversation could not be loaded.",
  fieldRequired: "Fill in this field.",
  fileTooLarge: "Files can have at most 50 MB.",
  formChoice: "Choose a topic",
  formFailed: "The form could not be sent. Try again.",
  formSent: "Thank you. We will answer by email.",
  linkCode: (code) => `Please continue my conversation. My code is ${code}`,
  linkPending: "Finish in the other app to connect this conversation.",
  loadEarlier: "Show earlier messages",
  menu: "Options menu",
  name: "Name",
  next: "Next",
  openArticle: "Open the article in a new tab",
  optional: (label) => `${label} (optional)`,
  privacy: "This conversation may be stored to answer you.",
  privacyLink: "Privacy notice",
  queueAssigned: "Someone has joined the conversation.",
  queuePosition: (ahead) =>
    ahead <= 0 ? "You are next in line." : `${ahead} people are before you.`,
  queueTime: (lower, upper) =>
    minutes(lower) === minutes(upper)
      ? `Expected wait: ${minutes(upper)} min.`
      : `Expected wait: ${minutes(lower)} to ${minutes(upper)} min.`,
  reconnecting: "The connection was lost. Trying again.",
  removeFile: (name) => `Remove ${name}`,
  retry: "Try again",
  send: "Send message",
  sendForm: "Send",
  showOnMap: "Show on a map",
  soundOff: "Turn sound off",
  soundOn: "Turn sound on",
  sources: "Sources",
  thinking: "Working on an answer",
  transcript: "Download transcript",
  unlink: {
    instagram: "Disconnect Instagram",
    messenger: "Disconnect Messenger",
    whatsapp: "Disconnect WhatsApp",
  },
  untitled: "Conversation",
  view: "Open",
};
