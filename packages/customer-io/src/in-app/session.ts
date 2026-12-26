import { MessageEvents } from "./message-events.js";
import { messageStorage } from "./message-storage.js";
import type {
  DismissReason,
  InAppMessage,
  MessagingConfig,
  ShownMessage,
} from "./types.js";

/** What the preview bar does with a message that a marketer edits. */
export interface PreviewHooks {
  ended: () => void;
  /** Save the steps before the browser opens another page. */
  flush: () => Promise<void>;
  loaded: (message: ShownMessage) => void;
  pageAddress: (
    target: string,
    step: string,
    displayType: string | undefined
  ) => string;
  stepChanged: (step: string, message: ShownMessage) => void;
}

const nothing = () => Promise.resolve();

/** State that every part of in-app messaging shares. */
export class Session {
  readonly config: MessagingConfig;
  readonly events = new MessageEvents();
  /** Messages with a frame on the page. */
  messages: ShownMessage[] = [];
  /** The instance that covers the page. */
  overlayInstance: string | null = null;
  preview: PreviewHooks | undefined;
  route: string | null = null;
  routeKnown = false;
  readonly signal: AbortSignal;
  readonly storage: ReturnType<typeof messageStorage>;
  visible = true;
  /** Show what waits in the stored queue. The queue sets this. */
  showWaiting = nothing;

  constructor(config: MessagingConfig, signal: AbortSignal) {
    this.config = config;
    this.signal = signal;
    this.storage = messageStorage(signal);
  }

  log(text: string) {
    if (this.config.logging) {
      console.log(`Gist: ${text}`);
    }
  }

  find(instanceId: string | undefined) {
    return this.messages.find((entry) => entry.instanceId === instanceId);
  }

  isShowing(queueId: string | undefined) {
    return Boolean(
      queueId && this.messages.some((entry) => entry.queueId === queueId)
    );
  }

  add(message: ShownMessage) {
    this.remove(message);
    this.messages.push(message);
  }

  remove({ instanceId }: ShownMessage) {
    this.messages = this.messages.filter(
      (entry) => entry.instanceId !== instanceId
    );
  }

  /** A marketer can move this message to any place in a preview. */
  isPreview(message: InAppMessage) {
    return Boolean(this.preview && message.properties?.gist?.livePreview);
  }

  reportError(message: InAppMessage) {
    this.log(`Message error: ${message.messageId}`);
    this.events.dispatch("messageError", message);
  }

  reportDismissed(message: InAppMessage, dismissReason: DismissReason) {
    this.log(`Message dismissed: ${message.messageId} (${dismissReason})`);
    this.events.dispatch("messageDismissed", { ...message, dismissReason });
  }

  reportAction(message: InAppMessage, action: string, name: string) {
    this.log(`Message action: ${action} with name ${name}`);
    this.events.dispatch("messageAction", { action, message, name });
  }
}
