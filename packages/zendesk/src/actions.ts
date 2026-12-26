import type { Channel } from "./config.js";
import type { Action, Conversation, Message } from "./records.js";
import type { TicketAnswers, TicketForm } from "./tickets.js";

/** Everything that a visitor can do in the messenger. */
export interface Handlers {
  onAction: (message: Message, action: Action) => void;
  onAnswer: (form: Message, answers: ReadonlyMap<string, string>) => void;
  onArticle: (id: string, locale: string | undefined) => void;
  onBack: () => void;
  onChannel: (channel: Channel) => void;
  onClose: () => void;
  onConclude: () => void;
  onCreate: () => void;
  onDismissOffer: () => void;
  onEarlier: (conversation: Conversation) => void;
  onForm: (form: TicketForm) => void;
  onMoreConversations: () => void;
  onOffer: (id: number) => void;
  onOpen: () => void;
  onPrivacy: () => void;
  onRetry: (message: Message) => void;
  onSelect: (id: string) => void;
  onSend: (text: string, files: readonly File[]) => void;
  onSources: (message: Message) => void;
  onTicket: (form: TicketForm, answers: TicketAnswers) => Promise<void>;
  onTranscript: () => void;
  onTyping: () => void;
  onUnlink: (type: Channel["type"]) => void;
  onUpload: (file: File) => Promise<string>;
}
