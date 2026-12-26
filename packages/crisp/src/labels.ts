import { englishLabels } from "@ownside/widget/labels";
import type { ChatLabels } from "@ownside/widget/labels";

export interface CrispLabels extends ChatLabels {
  accept: string;
  answerFrom: string;
  article: string;
  articles: string;
  askEmail: string;
  askEmailLabel: string;
  askPhone: string;
  askPhoneLabel: string;
  away: string;
  browsingActive: string;
  browsingRequest: string;
  callActive: string;
  callFailed: string;
  callRequest: string;
  camera: string;
  channels: Record<string, string>;
  code: string;
  codeInvalid: string;
  codePrompt: string;
  connecting: string;
  decline: string;
  emoji: string;
  error: string;
  feedbackComment: string;
  feedbackPrompt: string;
  feedbackThanks: string;
  game: string;
  gameOffer: string;
  gif: string;
  hangUp: string;
  helpdesk: string;
  helpdeskEmpty: string;
  invalid: string;
  locked: string;
  microphone: string;
  offline: string;
  online: string;
  recordStart: string;
  recordStop: string;
  retry: string;
  screen: string;
  search: string;
  skip: string;
  sources: string;
  stop: string;
  start: string;
  tip: string;
  tooLarge: string;
  uploadFailed: string;
  useEmail: string;
  welcome: string;
}

export const crispLabels: CrispLabels = {
  ...englishLabels,
  accept: "Accept",
  answerFrom: "Answer",
  article: "Article",
  articles: "Articles",
  askEmail: "Where can we reach you if you leave?",
  askEmailLabel: "Your email address",
  askPhone: "Which number can we call you on?",
  askPhoneLabel: "Your phone number",
  away: "We are away. Leave a message and we will get back to you.",
  back: "Messages",
  browsingActive: "An agent can see this page.",
  browsingRequest: "An agent asks to see this page. Form contents stay hidden.",
  callActive: "Call in progress",
  callFailed: "The call could not be connected.",
  callRequest: "An agent is calling you.",
  camera: "Camera",
  channels: {
    email: "Email",
    instagram: "Instagram",
    messenger: "Messenger",
    phone: "Phone",
    status: "Service status",
    telegram: "Telegram",
    twitter: "X",
    whatsapp: "WhatsApp",
  },
  code: "Verification code",
  codeInvalid: "That code is not valid.",
  codePrompt: "Enter the code we sent to",
  connecting: "Connecting",
  conversations: "Your conversations",
  decline: "Decline",
  emoji: "Add an emoji",
  error: "The chat is not available on this website.",
  feedbackComment: "Anything to add? (optional)",
  feedbackPrompt: "How was your conversation?",
  feedbackThanks: "Thank you for your feedback.",
  game: "Press the dot",
  gameOffer: "Play a game while you wait",
  gif: "Send a GIF",
  hangUp: "Hang up",
  helpdesk: "Search the help center",
  helpdeskEmpty: "No articles found",
  invalid: "Check this value.",
  locked: "This conversation is closed.",
  microphone: "Microphone",
  newConversation: "Start new conversation",
  offline: "You are offline. Trying to reconnect.",
  online: "Online",
  recordStart: "Record a voice message",
  recordStop: "Send the voice message",
  retry: "Try again",
  screen: "Share your screen",
  search: "Search",
  skip: "Not now",
  sources: "Sources",
  start: "Start",
  stop: "Stop",
  tip: "Questions? Write to us.",
  tooLarge: "This file is too large.",
  uploadFailed: "The file could not be uploaded.",
  useEmail: "Use this as your email address?",
  welcome: "Hello! How can we help?",
};
