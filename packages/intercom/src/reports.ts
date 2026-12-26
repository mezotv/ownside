import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { idOf, isOwn, partsOf, rowsOf } from "./data.js";
import type { Metrics } from "./metrics.js";

const place = ["messenger", "in_conversation"] as const;
/** Part types whose reports use another name than the type itself. */
const statusTypes = new Set([
  "ticket_state_updated_by_workflow",
  "ticket_status_update",
]);
const partTypes = new Set([
  "attribute_collector",
  "calendar_card",
  "carousel",
  "composable_search",
  "composite",
  "fin_answer",
  "finThought",
  "generated_plan",
  "generic_handoff",
  "handover_context",
  "handover_cta",
  "inline_answer",
  "merged_primary_conversation",
  "relevant_articles",
]);
const blockTypes = new Map([
  ["conversationRating", "conversationRating"],
  ["link", "link"],
  ["notificationChannelsCard", "notificationChannels"],
  ["ticket", "ticketCard"],
]);
const styles = ["chat", "post", "note", "video", "pointer"];

const camelCase = (text: string) =>
  text.replaceAll(/_(?<letter>[a-z])/gu, (_match, letter: string) =>
    letter.toUpperCase()
  );
/** The kind of a part that has no kind of its own. */
export const plainReply = "adminReply";
/** What kind of content a part holds, in the words of Intercom's reports. */
export const kindOf = (part: Fields) => {
  const type = textOf(part.part_type) ?? "";
  if (statusTypes.has(type)) {
    return "ticketStatusUpdate";
  }
  if (partTypes.has(type)) {
    return camelCase(type);
  }
  const blocks = rowsOf(part.blocks);
  const [block] = blocks;
  if (blocks.length > 1 && blocks.every((item) => item.type === "link")) {
    return "link";
  }
  const single = blocks.length === 1 ? textOf(block?.type) : undefined;
  return (
    blockTypes.get(single ?? "") ??
    styles[Number(part.message_style)] ??
    plainReply
  );
};

const isCustom = (identifier: string) =>
  identifier.startsWith("custom_data.") ||
  identifier.startsWith("company.custom_data.");

const collectionOf = ({ type }: Fields) =>
  type === "upfront_collection"
    ? "upfront_user_collection"
    : "automated_lead_qualification";
const attributeType = ({ identifier, options, type }: Fields) => {
  if (type === "string" && Array.isArray(options)) {
    return "list";
  }
  return identifier === "email" || identifier === "phone" ? identifier : type;
};

/** Reply buttons of a part, in the form that Intercom reports. */
// oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
const suggestionsOf = (part: Fields) => ({
  loading: false,
  isViewed: false,
  isDismissed: false,
  suggestions: part.reply_options,
  prompt: [],
  priority: 0,
  isQuickReplies: true,
});

const newestAnswer = (conversation: Fields) =>
  partsOf(conversation).findLast((item) => !isOwn(item));
/** Report the reply buttons of the newest answer. */
export const reportSuggestions = (metrics: Metrics, conversation: Fields) => {
  const part = newestAnswer(conversation);
  if (Array.isArray(part?.reply_options)) {
    metrics.add(["received", "composer_suggestions"], {
      ...suggestionsOf(part),
      url: metrics.safeUrl(),
    });
  }
};

/** Report the newest answer of the workspace in a conversation. */
export const reportReply = (
  metrics: Metrics,
  id: string | undefined,
  conversation: Fields,
  withSuggestions = true
) => {
  const part = newestAnswer(conversation);
  if (!part) {
    return;
  }
  const facts = {
    conversation_id: id,
    part_id: part.id === undefined ? undefined : idOf(part.id),
  };
  if (withSuggestions) {
    reportSuggestions(metrics, conversation);
  }
  if (fieldsOf(part.author).is_bot !== true) {
    metrics.add(["received", "reply", ...place], {
      ...facts,
      fin_only: metrics.finOnly,
    });
    return;
  }
  // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
  metrics.add(["received", "operator_reply", ...place], {
    ...facts,
    type: kindOf(part),
    fin_only: metrics.finOnly,
  });
  const form = fieldsOf(part.form);
  for (const attribute of rowsOf(form.attributes)) {
    const identifier = idOf(attribute.identifier);
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    metrics.add(["received", "operator_reply", ...place], {
      type: collectionOf(form),
      ...facts,
      attribute_identifier: identifier,
      attribute_type: attributeType(attribute),
      form_type: form.type,
      attribute_is_custom_data: isCustom(identifier),
      fin_only: metrics.finOnly,
    });
  }
};

/** Report a message that the visitor wrote in the composer. */
export const reportTyped = (metrics: Metrics, id?: string) => {
  const spotlight = metrics.finOnly === "true";
  metrics.add(
    ["sent", "message", "messenger", spotlight ? "fin_composer" : ""],
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    {
      submission_source: "enter_key",
      composer_type: "rich_text",
      formats_present: "",
      conversationId: id,
      ...(spotlight && { fin_only: metrics.finOnly }),
    }
  );
  metrics.add([
    "sent",
    "composer_message",
    "composer",
    "rich_text:unformatted",
  ]);
};

interface QuickReply {
  /** Part that the service made of it. */
  answer: Fields;
  option: Fields;
  part: Fields;
}
/** Report that the visitor chose one of the reply buttons. */
export const reportQuickReply = (
  metrics: Metrics,
  id: string,
  { answer, option, part }: QuickReply
) => {
  // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
  metrics.add(["sent", "reply", ...place], {
    conversation_id: id,
    comment_id: idOf(answer.id),
    is_attachment: false,
    is_annotated: false,
    within_office_hours: true,
    from_messenger_suggested_content: false,
    fin_only: metrics.finOnly,
  });
  if (!rowsOf(part.reply_options).length) {
    return;
  }
  // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
  metrics.add(["clicked", "composer_suggestions"], {
    conversation_id: id,
    conversationSuggestions: suggestionsOf(part),
    composerContent: "",
    suggestion: option,
  });
};

interface FormAnswer {
  attribute: Fields;
  part: Fields;
  value: string;
}
/** Report an answer to a question about the visitor. */
export const reportAnswer = (
  metrics: Metrics,
  id: string,
  { attribute, part, value }: FormAnswer
) => {
  const form = fieldsOf(part.form);
  const identifier = idOf(attribute.identifier);
  // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
  metrics.add(["sent", "reply", ...place], {
    type: collectionOf(form),
    conversation_id: id,
    part_id: idOf(part.id),
    attribute_identifier: identifier,
    reply: value,
    attribute_type: attributeType(attribute),
    form_type: form.type,
    attribute_is_custom_data: isCustom(identifier),
  });
};
