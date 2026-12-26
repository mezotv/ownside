import {
  compact,
  fieldsOf,
  isFields,
  isFlag,
  isNumber,
  isText,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { safeLink, safeMedia } from "@ownside/widget/urls";

import type {
  Agent,
  Card,
  Content,
  ContentOf,
  Message,
  Option,
  QuickReply,
  Sender,
  UploadRequest,
} from "./messages.js";

const cursorPattern = /^[\da-f]{24}$/iu;
const cursorIn = (...sources: Fields[]) => {
  for (const source of sources) {
    const cursor = [
      source.message_cursor,
      source.cursor,
      source._id,
      source.id,
    ].find((value) => isText(value) && cursorPattern.test(value));
    if (isText(cursor)) {
      return cursor;
    }
  }
};
const filled = (value: Value) =>
  isText(value) && value.trim() !== "" ? value : undefined;
const senders = new Map<Value, Sender>([
  ["agent", "agent"],
  ["bot", "bot"],
  ["user", "user"],
]);

export const readAgent = (value: Value): Agent | undefined => {
  if (!isFields(value)) {
    return;
  }
  const id = value.internal_id ?? value.id;
  if (!isText(id) && !isNumber(id)) {
    return;
  }
  return {
    defaultImage: value.default_image === true,
    id: String(id),
    imageUrl: safeMedia(
      filled(value.image_url) ?? filled(value.avatar_path) ?? ""
    ),
    name: filled(value.name) ?? filled(value.display_name) ?? "Agent",
  };
};

const secure = (value: Value) => {
  const url = filled(value);
  return url?.toLowerCase().startsWith("https://") ? url : undefined;
};
const readCard = (value: Value): Card | undefined => {
  const source = fieldsOf(value);
  const title = filled(source.title);
  if (!title) {
    return;
  }
  const image = fieldsOf(source.image);
  const link = fieldsOf(source.link);
  const imageUrl = secure(image.url);
  const linkUrl = secure(link.url);
  const linkLabel = filled(link.label);
  return {
    buttonLabel: filled(source.button_label),
    description: filled(source.description),
    image: imageUrl
      ? { alt: filled(image.alt) ?? "", url: imageUrl }
      : undefined,
    link: linkUrl && linkLabel ? { label: linkLabel, url: linkUrl } : undefined,
    title,
  };
};

const readReply = (source: Fields): QuickReply => {
  const accepted = source.button_type === "accepted_value";
  const label = textOf(source.label) ?? textOf(source.text) ?? "";
  const value = textOf(source.value);
  const base = {
    label: label || (accepted ? (value ?? "") : ""),
    target: textOf(source.target) ?? "",
    value,
  };
  if (!accepted) {
    const buttonType =
      source.button_type === "switch" ? "switch" : "suggestion";
    return { ...base, buttonType };
  }
  const control =
    source.control === "skip" || source.control === "cancel"
      ? source.control
      : undefined;
  return {
    ...base,
    buttonType: "accepted_value",
    card: readCard(source.card),
    control,
  };
};

const uploadLimit = 10;
const readUpload = (value: Value): UploadRequest | undefined => {
  const source = fieldsOf(value);
  const types = listOf(source.accepted_types)
    .filter((type) => isText(type))
    .filter((type) => type.startsWith("."));
  const limit = numberOf(source.max_file_size_mb) ?? 0;
  return types.length > 0
    ? {
        label: textOf(source.button_label) ?? "",
        limit: limit > 0 ? limit : uploadLimit,
        types,
      }
    : undefined;
};

const readReplies = (source: Fields): Content => {
  const layout =
    source.button_layout === "stacked" || source.button_layout === "carousel"
      ? source.button_layout
      : undefined;
  return {
    forced: source.is_forced === true,
    layout,
    multiple: source.multiple_select === true,
    replies: listOf(source.quick_replies)
      .filter((reply) => isFields(reply))
      .map((reply) => readReply(reply)),
    showAll: isFlag(source.show_all) ? source.show_all : undefined,
    type: "quick_replies",
    upload: readUpload(source.upload_request),
  };
};

const windowSize = { height: 568, width: 320 };
const positive = (value: Value, fallback: number) =>
  isNumber(value) && value > 0 ? value : fallback;

const readLink = (source: Fields, inWindow: boolean): Content => {
  const event = fieldsOf(source.success_business_event);
  const key = filled(event.event_key);
  const { value } = event;
  const link: ContentOf<"link"> = {
    altText: textOf(source.alt_text) ?? "",
    articleId: textOf(source.article_id),
    description: textOf(source.link_description) ?? "",
    event: key
      ? {
          key,
          value: isText(value) || isNumber(value) ? value : undefined,
          variable: event.is_variable === true,
        }
      : undefined,
    handoff: source.is_handoff === true,
    icon: textOf(source.link_icon) ?? "",
    linkText:
      textOf(source.window_button_label) ?? textOf(source.link_text) ?? "",
    newWindow: source.new_window !== false,
    preview: source.generate_link_preview === true,
    title: textOf(source.window_title) ?? textOf(source.title) ?? "",
    type: "link",
    url: textOf(source.window_url) ?? textOf(source.url) ?? "",
    window: inWindow
      ? {
          height: positive(source.window_height, windowSize.height),
          width: positive(source.window_width, windowSize.width),
        }
      : undefined,
  };
  return link;
};

const readOptions = (source: Fields): Content | undefined => {
  const options = listOf(source.options).flatMap((item): Option[] => {
    const option = fieldsOf(item);
    const label = filled(option.label);
    return label
      ? [
          {
            datetime: textOf(option.datetime),
            description: textOf(option.description),
            id: textOf(option.id) ?? "",
            label,
          },
        ]
      : [];
  });
  return options.length > 0 ? { options, type: "options_message" } : undefined;
};

const readWidget = (source: Fields, inline: boolean): Content => ({
  inline,
  label:
    textOf(source.aria_label) ?? (inline ? (textOf(source.title) ?? "") : ""),
  linkText: textOf(source.link_text) ?? "",
  name: textOf(source.widget_name) ?? "",
  subtext: textOf(source.link_subtext) ?? "",
  type: "widget",
  url: textOf(source.widget_url) ?? textOf(source.url) ?? "",
});

const scales = new Set(["thumbs", "emoji", "1-5", "1-7", "0-10", "1-10"]);
const readRating = (source: Fields): Content => {
  const scale =
    textOf(source.style) ??
    textOf(source.scale_type) ??
    textOf(source.satisfaction_style) ??
    "";
  return {
    answers: {
      comment: textOf(source.comment) ?? "",
      effort: numberOf(source.customer_effort_score),
      reasons: listOf(source.feedback).filter((item) => isText(item)),
      recommendation: numberOf(source.net_promoter_score),
      resolved: isFlag(source.resolved) ? source.resolved : undefined,
    },
    scale: scales.has(scale) ? scale : "1-5",
    score: numberOf(source.score),
    surveyType: textOf(source.survey_type) ?? "answer_flow",
    type: "csat",
  };
};

type Reader = (source: Fields) => Content | undefined;
/** These are not for the visitor. */
const silent = new Set(["greeting", "incoming_app_data", "meta", "status"]);
const plain: Reader = () => ({ type: "text" });
const readers = new Map<string, Reader>([
  ["csat", readRating],
  [
    "downloadable",
    (source) => ({
      caption: filled(source.caption),
      group: textOf(source.attachment_group_id),
      mimeType: textOf(source.mime_type) ?? textOf(source.mimeType),
      name: textOf(source.name) ?? "",
      type: "downloadable",
      url: textOf(source.url) ?? "",
    }),
  ],
  ["iframe", (source) => readWidget(source, true)],
  ["link", (source) => readLink(source, false)],
  [
    "local_notification_permission",
    () => ({ type: "local_notification_permission" }),
  ],
  ["options_message", readOptions],
  [
    "picture",
    (source) => ({
      altText: textOf(source.alt_text) ?? "",
      type: "picture",
      url: textOf(source.pic_url) ?? "",
    }),
  ],
  [
    "presence",
    (source) => ({
      event: textOf(source.event) ?? "generic",
      type: "presence",
    }),
  ],
  [
    "queue_bot_block",
    (source) => ({
      message: textOf(source.wait_message),
      platform: textOf(source.platform),
      position: numberOf(source.queue_position),
      type: "queue_bot_block",
    }),
  ],
  ["quick_replies", readReplies],
  ["quick_replies_block", readReplies],
  ["shuffle", plain],
  [
    "sign_in",
    (source) => ({
      expired: source.auth_link_expired === true,
      label: textOf(source.auth_button_label) ?? "",
      lead: textOf(source.message_lead) ?? "",
      provider: textOf(source.auth_provider) ?? "",
      type: "sign_in",
      url: textOf(source.auth_link) ?? "",
    }),
  ],
  [
    "surfaceable_list_selection",
    (source) => ({
      items: listOf(source.selectables)
        .filter((item) => isText(item))
        .filter((item) => item.trim() !== ""),
      multiple: source.multiple === true,
      prompt: textOf(source.prompt) ?? "",
      type: "surfaceable_list_selection",
      variable: textOf(source.variable_id) ?? "",
    }),
  ],
  ["text", plain],
  [
    "video",
    (source) => ({
      altText: textOf(source.alt_text) ?? "",
      type: "video",
      url: textOf(source.vid_url) ?? "",
    }),
  ],
  ["web_window", (source) => readLink(source, true)],
  ["widget", (source) => readWidget(source, source.inline_in_chat === true)],
]);

// Times above this are already in milliseconds.
const millisecondsFrom = 1e12;
const timeOf = (value: Value) => {
  if (!isNumber(value) || value <= 0) {
    return Date.now();
  }
  return Math.round(value > millisecondsFrom ? value : value * 1000);
};

const readMessage = (
  source: Fields,
  outer: Fields,
  final: boolean
): Message | undefined => {
  const id = textOf(source.id) ?? textOf(source._id);
  if (!id) {
    return;
  }
  const type = textOf(source._type) ?? textOf(source.type) ?? "text";
  const body = textOf(source.body) ?? "";
  const reader = readers.get(type);
  const read = reader ?? (body ? plain : undefined);
  const content = silent.has(type) ? undefined : read?.(source);
  if (!content) {
    return;
  }
  const stream =
    filled(source.stream_id) ??
    filled(source.generative_actions_event_id) ??
    filled(source.generation_event_id);
  return {
    agent: readAgent(source.agent_info),
    body,
    content,
    conversation:
      textOf(source.conversation_id) ?? textOf(outer.conversation_id),
    cursor: cursorIn(source, outer) ?? "",
    id,
    key: stream ?? id,
    reviewable: source.reviewable_message === true,
    sender: senders.get(source.source) ?? senders.get(outer.source) ?? "bot",
    spoken: fieldsOf(source.metadata).modality === "voice" ? true : undefined,
    status: final ? undefined : "partial",
    stream,
    temporaryId: textOf(source.temp_message_uuid),
    time: timeOf(source.created),
    turn: numberOf(source.turn_id),
  };
};

/** Log entries keep the message inside, and other details around it. */
const unpack = (entry: Fields): Fields => {
  const inner = entry.message;
  return isFields(inner)
    ? { ...entry, ...inner, ...compact({ created: entry.created }) }
    : entry;
};

const entriesIn = (data: Fields) => {
  const { log } = data;
  const entries =
    [data.messages, log].find((value) => Array.isArray(value)) ??
    (isFields(log) ? [log] : [data]);
  return listOf(entries).map((entry) => (isFields(entry) ? unpack(entry) : {}));
};

/** Read the messages in an event or in a page of the history. */
export const readMessages = (data: Fields): Message[] => {
  const final = data.is_final !== false;
  const { log } = data;
  const outer = Array.isArray(log) ? {} : { ...data, ...fieldsOf(log) };
  return entriesIn(data).flatMap(
    (source) => readMessage(source, outer, final) ?? []
  );
};

const isQuestion = ({ content }: Message) =>
  content.type === "quick_replies" || content.type === "options_message";

/** The questions that got their answer. The service marks them with an entry of its own. */
export const readAnswered = (data: Fields, known: readonly Message[]) => {
  const answered: string[] = [];
  let question = known.findLast((message) => isQuestion(message))?.key;
  for (const source of entriesIn(data)) {
    const type = textOf(source._type) ?? textOf(source.type);
    if (type === "incoming_app_data") {
      if (question) {
        answered.push(question);
      }
      question = undefined;
    } else {
      const message = readMessage(source, {}, true);
      question = message && isQuestion(message) ? message.key : question;
    }
  }
  return answered;
};

/** Links that an account allows besides the usual kinds. */
export const linkFor = (url: string, protocols: readonly string[]) => {
  const safe = safeLink(url);
  if (safe || !URL.canParse(url)) {
    return safe;
  }
  const { protocol } = new URL(url);
  const known = protocols.some(
    (name) => `${name.replace(/:?(?:\/\/)?$/u, "")}:` === protocol
  );
  // Allowing these would let a message run code on the page.
  const unsafe = /^(?:blob|data|javascript|vbscript):$/u.test(protocol);
  return known && !unsafe ? url : undefined;
};
