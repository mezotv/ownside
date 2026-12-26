import type { Fields } from "@ownside/analytics-js/values";

export type DisplayType = "inline" | "modal" | "overlay" | "tooltip";
export type Side = "bottom" | "left" | "right" | "top";
/** Follow the page, stay light, or leave the choice to the browser. */
export type ColorScheme = "auto" | "default" | "system";

/** Where and how one step of a message shows. The renderer sends it. */
export interface DisplaySettings extends Fields {
  dismissOutsideClick?: boolean;
  displayType?: DisplayType;
  elementSelector?: string;
  maxWidth?: number;
  modalPosition?: string;
  overlayColor?: string;
  overlayPosition?: string;
  /** Page that the step belongs to. */
  pageUrl?: string;
  tooltipArrowColor?: string;
  tooltipArrowColorDark?: string;
  tooltipPosition?: Side;
  tooltipShadow?: string;
}
export interface StepDisplay extends Fields {
  displaySettings?: DisplaySettings;
  stepName: string;
}
export interface Broadcast extends Fields {
  broadcastId?: number | string;
  broadcastIdInt?: number;
  frequency: {
    /** How often the message can show. Zero means without a limit. */
    count: number;
    /** Seconds between two times. */
    delay: number;
    ignoreDismiss?: boolean;
  };
  templateId?: number | string;
}
/** What Customer.io adds to the properties of a message. */
export interface GistProperties extends Fields {
  broadcast?: Broadcast;
  campaignId?: string | null;
  contentId?: number | string;
  elementId?: string | null;
  embed?: EmbedDisplay;
  encodedMessageHtml?: string;
  exitClick?: boolean;
  livePreview?: boolean;
  messageWidth?: number;
  overlayColor?: string;
  persistent?: boolean;
  position?: string | null;
  routeRuleWeb?: string;
  scale?: boolean;
  templateId?: number | string;
  tooltipArrowColor?: string;
  tooltipPosition?: Side;
}
export interface EmbedDisplay extends Fields {
  frequency?: string;
  logView?: boolean;
}
export interface MessageProperties extends Fields {
  gist?: GistProperties;
}
/** A message, with what the client adds while it shows. */
export interface InAppMessage {
  currentRoute?: string;
  displaySettings?: DisplaySettings | StepDisplay[];
  elementId?: string | null;
  embedId?: string;
  /** The message has not shown yet. */
  firstLoad?: boolean;
  instanceId?: string;
  /** The message loads again in another place. */
  isDisplayChange?: boolean;
  messageId: string;
  /** Show the message over the page. */
  overlay?: boolean;
  position?: string | null;
  priority?: number;
  properties?: MessageProperties;
  queueId?: string;
  renderStartTime?: number;
  savedStepName?: string | null;
  shouldResizeHeight?: boolean;
  shouldScale?: boolean;
  tooltipPosition?: Side;
}
/** A message that has a frame on the page. */
export type ShownMessage = InAppMessage & { instanceId: string };
export interface InboxMessage {
  deliveryId?: string;
  expiry?: string;
  opened?: boolean;
  priority?: number;
  properties?: Fields;
  queueId: string;
  sentAt: string;
  topics?: string[];
  type?: string;
}
/** What a button in an inbox message does. */
export interface InboxAction {
  action?: string | undefined;
  behavior: string;
  dismiss?: boolean | undefined;
  name?: string | undefined;
  newTab?: boolean | undefined;
}
/** Why a message left the page. */
export type DismissReason = "dismissed" | "displaced" | "snoozed";

export interface InAppEvents {
  colorSchemeChanged: "dark" | "light" | undefined;
  eventDispatched: { name?: string; payload?: Fields };
  inboxMessageAction: {
    action: "clicked" | "dismissed" | "opened" | "unopened";
    actionConfig?: InboxAction;
    message: InboxMessage;
  };
  messageAction: { action: string; message: InAppMessage; name: string };
  messageDismissed: InAppMessage & { dismissReason: DismissReason };
  messageError: InAppMessage;
  messageInboxUpdated: InboxMessage[];
  messageShown: ShownMessage;
  routeChanged: string;
  userJwtRejected: { reason?: string };
}

export interface Endpoints {
  /** Serves the messages that wait for a visitor. */
  queue?: string;
  /** Streams new messages. */
  realtime?: string;
  /** Serves the page that draws a message inside a frame. */
  renderer?: string;
}
export type Environment = "dev" | "local" | "prod";
export interface MessagingConfig {
  colorScheme?: ColorScheme | undefined;
  /** Only show messages that the page itself holds. */
  embedOnly?: boolean | undefined;
  endpoints?: Endpoints | undefined;
  env?: Environment | undefined;
  logging?: boolean | undefined;
  siteId: string;
  /** Show messages to visitors that are not identified yet. */
  useAnonymousSession?: boolean | undefined;
}
