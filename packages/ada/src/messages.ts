import { compact } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { SurveyAnswers } from "./survey.js";

export type Sender = "agent" | "bot" | "user";
export interface Agent {
  defaultImage: boolean;
  id: string;
  imageUrl?: string | undefined;
  name: string;
}
export interface Card {
  buttonLabel?: string | undefined;
  description?: string | undefined;
  image?: { alt: string; url: string } | undefined;
  link?: { label: string; url: string } | undefined;
  title: string;
}
export interface QuickReply {
  buttonType: "accepted_value" | "suggestion" | "switch";
  card?: Card | undefined;
  control?: "cancel" | "skip" | undefined;
  label: string;
  target: string;
  value?: string | undefined;
}
export interface Option {
  datetime?: string | undefined;
  description?: string | undefined;
  id: string;
  label: string;
}
export interface UploadRequest {
  label: string;
  limit: number;
  types: string[];
}

export type Content =
  | { type: "local_notification_permission" }
  | { type: "text"; buttonType?: "suggestion" | "switch" | undefined }
  | {
      type: "csat";
      /** What the visitor answered to the other questions. */
      answers: SurveyAnswers;
      scale: string;
      score?: number | undefined;
      /** The visitor finished it on this page. */
      submitted?: boolean | undefined;
      surveyType: string;
    }
  | {
      type: "downloadable";
      caption?: string | undefined;
      group?: string | undefined;
      mimeType?: string | undefined;
      name: string;
      url: string;
    }
  | {
      type: "link";
      altText: string;
      articleId?: string | undefined;
      description: string;
      event?:
        | {
            key: string;
            value?: number | string | undefined;
            variable: boolean;
          }
        | undefined;
      handoff: boolean;
      icon: string;
      linkText: string;
      newWindow: boolean;
      preview: boolean;
      title: string;
      url: string;
      /** The size of a window that the page opens. */
      window?: { height: number; width: number } | undefined;
    }
  | { type: "options_message"; options: Option[] }
  | { type: "picture"; altText: string; url: string }
  | { type: "presence"; event: string }
  | {
      type: "queue_bot_block";
      message?: string | undefined;
      platform?: string | undefined;
      position?: number | undefined;
    }
  | {
      type: "quick_replies";
      forced: boolean;
      layout?: "carousel" | "stacked" | undefined;
      multiple: boolean;
      replies: QuickReply[];
      showAll?: boolean | undefined;
      upload?: UploadRequest | undefined;
    }
  | {
      type: "sign_in";
      expired: boolean;
      label: string;
      lead: string;
      provider: string;
      url: string;
    }
  | {
      type: "surfaceable_list_selection";
      items: string[];
      multiple: boolean;
      prompt: string;
      variable: string;
    }
  | { type: "video"; altText: string; url: string }
  | {
      type: "widget";
      inline: boolean;
      label: string;
      linkText: string;
      name: string;
      subtext: string;
      url: string;
    };
export type ContentType = Content["type"];
export type ContentOf<Type extends ContentType> = Extract<
  Content,
  { type: Type }
>;

export interface Message {
  agent?: Agent | undefined;
  body: string;
  content: Content;
  conversation?: string | undefined;
  /** Sortable position in the conversation. */
  cursor: string;
  id: string;
  /** Identifies the message on the screen, also after its ID changes. */
  key: string;
  origin?: "programmatic" | undefined;
  reviewable: boolean;
  sender: Sender;
  /** The visitor said it in a voice call. */
  spoken?: boolean | undefined;
  status?: "failed" | "partial" | "sending" | undefined;
  stream?: string | undefined;
  temporaryId?: string | undefined;
  /** Milliseconds. */
  time: number;
  /** The part of a voice call that it belongs to. */
  turn?: number | undefined;
}

const cardData = (card: Card | undefined) =>
  card &&
  compact({
    buttonLabel: card.buttonLabel,
    description: card.description,
    image: card.image && { ...card.image },
    link: card.link && { ...card.link },
    title: card.title,
  });

export const isRated = ({ score, submitted }: ContentOf<"csat">) =>
  submitted === true || score !== undefined;

const publicData = (content: Content): Fields | undefined => {
  switch (content.type) {
    case "csat": {
      return {
        scaleType: content.scale,
        score: content.score ?? null,
        submitted: isRated(content),
        surveyType: content.surveyType,
      };
    }
    case "downloadable": {
      return compact({
        attachmentGroupId: content.group,
        caption: content.caption,
        mimeType: content.mimeType ?? null,
        name: content.name,
        url: content.url,
      });
    }
    case "link": {
      return {
        altText: content.altText,
        articleId: content.articleId ?? null,
        linkDescription: content.description,
        linkIcon: content.icon,
        linkText: content.linkText,
        newWindow: content.newWindow,
        title: content.title,
        url: content.url,
      };
    }
    case "options_message": {
      return {
        options: content.options.map((option) => compact({ ...option })),
      };
    }
    case "picture": {
      return { altText: content.altText, picUrl: content.url };
    }
    case "queue_bot_block": {
      return compact({
        platform: content.platform,
        queuePosition: content.position ?? null,
        waitMessage: content.message,
      });
    }
    case "quick_replies": {
      return {
        isForced: content.forced,
        quickReplies: content.replies.map((reply) =>
          compact({
            buttonType: reply.buttonType,
            card: cardData(reply.card),
            label: reply.label,
            target: reply.target,
            value: reply.value,
          })
        ),
      };
    }
    case "sign_in": {
      return {
        authButtonLabel: content.label,
        authLinkExpired: content.expired,
        authProvider: content.provider,
        messageLead: content.lead,
      };
    }
    case "surfaceable_list_selection": {
      return {
        multiple: content.multiple,
        prompt: content.prompt,
        selectables: content.items.map((text, index) => ({
          id: text,
          index,
          key: `${index}-${text}`,
          text,
        })),
        variableId: content.variable,
      };
    }
    case "text": {
      return content.buttonType && { buttonType: content.buttonType };
    }
    case "video": {
      return { altText: content.altText, vidUrl: content.url };
    }
    case "widget": {
      return {
        ariaLabel: content.label,
        inlineInChat: content.inline,
        linkSubtext: content.subtext,
        linkText: content.linkText,
        widgetName: content.name,
        widgetUrl: content.url,
      };
    }
    default: {
      return undefined;
    }
  }
};

/** The documented shape of a message. */
export const publicMessage = (message: Message): Fields => {
  const { agent } = message;
  // oxlint-disable-next-line sort-keys -- The page receives the fields in this order.
  return compact({
    id: message.id,
    role: message.sender,
    type: message.content.type,
    body: message.body || undefined,
    data: publicData(message.content),
    createdAt: message.time / 1000,
    agent:
      message.sender === "agent" && agent
        ? // oxlint-disable-next-line sort-keys -- The page receives the fields in this order.
          compact({
            id: agent.id,
            name: agent.name,
            avatarUrl: agent.imageUrl,
          })
        : undefined,
    origin: message.origin,
  });
};
