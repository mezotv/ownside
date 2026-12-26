import type { MessageListLabels } from "./message-list.js";

export interface ChatLabels extends MessageListLabels {
  attach: string;
  back: string;
  close: string;
  /** Name of the button in the panel, when the launcher has another name. */
  closePanel?: string;
  conversations: string;
  formError: string;
  message: string;
  newConversation: string;
  open: string;
  placeholder: string;
  send: string;
  submit: string;
  unread: (count: number) => string;
}

export const englishLabels: ChatLabels = {
  attach: "Attach a file",
  back: "Back to conversations",
  close: "Close chat",
  conversations: "Conversations",
  formError: "This could not be sent. Try again.",
  log: "Conversation",
  message: "Message",
  newConversation: "New conversation",
  open: "Open chat",
  placeholder: "Write a message",
  send: "Send",
  status: {
    failed: "Not sent",
    read: "Read",
    sending: "Sending",
    sent: "Sent",
  },
  submit: "Submit",
  typing: (name) => (name ? `${name} is typing` : "Typing"),
  unread: (count) =>
    count === 1 ? "1 unread message" : `${count} unread messages`,
};
