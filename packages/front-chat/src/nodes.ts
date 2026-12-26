import {
  fieldsOf,
  isFields,
  isText,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { FrontChatLabels } from "./labels.js";
import { readAttachment } from "./messages.js";
import type { FormAnswer, Message, Reference } from "./messages.js";
import type { Identity } from "./options.js";

/** A step of a chatbot that waits for the visitor. */
export interface TreeNode {
  data: Fields;
  id: string;
}
export interface Choice {
  handle: string;
  label: string;
}
export interface FormField {
  choices: readonly { label: string; value: string }[];
  /** The definition as the service sent it. Answers repeat it. */
  definition: Fields;
  id: number;
  name: string;
  required: boolean;
  type: "boolean" | "email" | "enum" | "number" | "phone_number" | "string";
}
/** Where the visitor is in a chatbot. */
export interface Progress {
  /** Signed state that the service wants back with the next answer. */
  context?: string;
  /** Answers to a step that asks several questions. */
  inputs: readonly Fields[];
  lastPrompt?: string;
  node?: TreeNode;
  /** When the current step started. */
  nodeTime?: number;
  /** What the visitor just said, until the service confirms it. */
  pending?: string;
  /** Steps that are done, as the service returns them. */
  responses: readonly Fields[];
  /** Steps that are drawn, with the current one last. The others follow one by one. */
  shown: number;
  status: "failed" | "idle" | "loading";
  tree?: Fields;
  /** Words of the newest generated answer that are drawn. */
  words?: number;
}
export const emptyProgress = (): Progress => ({
  inputs: [],
  responses: [],
  shown: 0,
  status: "idle",
});

const fieldTypes = new Set([
  "boolean",
  "email",
  "enum",
  "number",
  "phone_number",
  "string",
]);
const isFieldType = (value: string): value is FormField["type"] =>
  fieldTypes.has(value);
/** Contact details have fixed negative IDs. */
export const contactFields = { email: -2, name: -1, phone: -3 } as const;

const silent = new Set([
  "app_request",
  "online_hours",
  "parse_expression",
  "parse_text",
  "start",
  "subtree",
  "tag",
  "verified",
]);
export const isSilent = (response: Fields | undefined) =>
  silent.has(textOf(fieldsOf(response?.nodeData).type) ?? "");
const asking = new Set([
  "collect_input",
  "custom_fields",
  "multi_choice",
  "prompt",
  "semantic_search",
]);
/** Whether the visitor gave this response. */
export const isAnswer = (response: Fields | undefined) =>
  asking.has(textOf(fieldsOf(response?.nodeData).type) ?? "");

export const readNode = (value: Value): TreeNode | undefined => {
  const { data, id } = fieldsOf(value);
  return isFields(data) && isText(id) ? { data, id } : undefined;
};
export const typeOf = (node: TreeNode | undefined) => textOf(node?.data.type);
export const asksSomething = (node: TreeNode | undefined) =>
  asking.has(typeOf(node) ?? "");
export const isTreeActive = (tree: Fields | undefined) =>
  tree?.isActive === true;

/** Text of a message that can be a template with marks. */
export const templateText = (message: Value) =>
  isText(message)
    ? message
    : listOf(fieldsOf(message).template)
        .map((part) =>
          isText(part)
            ? part.replaceAll("\n", " ")
            : (textOf(fieldsOf(part).text) ?? "")
        )
        .join("");

const readChoices = (options: Value): Choice[] =>
  listOf(options).flatMap((option) => {
    const { sourceHandle, value } = fieldsOf(option);
    return isText(value)
      ? [{ handle: textOf(sourceHandle) ?? "", label: value }]
      : [];
  });
export const readForm = (node: TreeNode): FormField[] =>
  listOf(node.data.customFields).flatMap((value) => {
    const definition = fieldsOf(value);
    const type = textOf(definition.fieldType) ?? "";
    const id = numberOf(definition.customFieldId);
    return isFieldType(type) && id !== undefined
      ? [
          {
            choices: listOf(definition.enumValues).map((item) => ({
              label: String(fieldsOf(item).label ?? ""),
              value: String(fieldsOf(item).value ?? ""),
            })),
            definition,
            id,
            name: textOf(definition.fieldName) ?? "",
            required: definition.isRequired === true,
            type,
          },
        ]
      : [];
  });
/** Whether the page already told us what this field asks. */
export const isKnownField = (field: FormField, identity: Identity) =>
  (field.id === contactFields.email && Boolean(identity.email)) ||
  (field.id === contactFields.name && Boolean(identity.name));

const resultsOf = (response: Fields | undefined) =>
  listOf(fieldsOf(response?.responseData).aiAnswersResults).map(fieldsOf);
const searchState = (node: TreeNode, responses: readonly Fields[]) => {
  const response = responses.findLast(({ nodeId }) => nodeId === node.id);
  const last = resultsOf(response).at(-1);
  if (last) {
    return last.type === "QUESTION" ? "ask" : "answered";
  }
  const { aiPreprocessResults, semanticSearchResult } = fieldsOf(
    response?.responseData
  );
  const query = fieldsOf(listOf(aiPreprocessResults).at(-1));
  if (isFields(semanticSearchResult) && isText(query.status)) {
    return !semanticSearchResult.answer &&
      (query.status === "GREETING" || query.status === "NEED_INFO")
      ? "ask"
      : "answered";
  }
  return "ask";
};

export type Input =
  | { choices: readonly Choice[]; kind: "choices" }
  | { fields: readonly FormField[]; kind: "form" }
  | { kind: "text"; number: boolean };
/** What the visitor can do at the current step. */
export const inputOf = (progress: Progress): Input | undefined => {
  const { inputs, node, responses } = progress;
  if (!node) {
    return;
  }
  switch (typeOf(node)) {
    case "multi_choice": {
      return { choices: readChoices(node.data.options), kind: "choices" };
    }
    case "prompt": {
      return { kind: "text", number: false };
    }
    case "custom_fields": {
      return { fields: readForm(node), kind: "form" };
    }
    case "semantic_search": {
      return searchState(node, responses) === "ask"
        ? { kind: "text", number: false }
        : { choices: readChoices(node.data.options), kind: "choices" };
    }
    case "collect_input": {
      const asked = fieldsOf(listOf(node.data.inputs)[inputs.length]);
      const choices = listOf(asked.options).filter(isText);
      return choices.length
        ? {
            choices: choices.map((label) => ({ handle: "", label })),
            kind: "choices",
          }
        : { kind: "text", number: asked.type === "number" };
    }
    default: {
      return undefined;
    }
  }
};

/** Join search results of one step, because each reply holds only the new ones. */
export const joinSearch = (known: Fields | undefined, added: Fields) => {
  const before = fieldsOf(known?.responseData);
  const after = fieldsOf(added.responseData);
  const results = [
    ...listOf(before.aiAnswersResults),
    ...listOf(after.aiAnswersResults),
  ];
  const earlier = fieldsOf(before.semanticSearchResult);
  const search = earlier.answer
    ? { ...fieldsOf(after.semanticSearchResult), ...earlier }
    : after.semanticSearchResult;
  const settled = fieldsOf(search).answer || after.sourceHandle;
  const queries = [
    ...listOf(before.aiPreprocessResults),
    ...listOf(after.aiPreprocessResults).map((query) => ({
      ...fieldsOf(query),
      response: settled ? "" : fieldsOf(query).response,
    })),
  ];
  const consent = after.consentMessage ?? before.consentMessage;
  const responseData: Fields = {
    ...after,
    aiPreprocessResults: queries,
    ...(results.length > 0 && { aiAnswersResults: results }),
    ...(isFields(search) && { semanticSearchResult: search }),
    ...(consent !== undefined && { consentMessage: consent }),
  };
  return { ...added, responseData };
};
export const isSearch = (response: Fields | undefined) =>
  fieldsOf(response?.responseData).nodeType === "semantic_search";

/** The number of words of the newest generated answer. */
export const answerWords = (response: Fields | undefined) => {
  const last = resultsOf(response).at(-1);
  const text =
    last?.type === "ANSWER"
      ? textOf(last.answer)
      : textOf(
          fieldsOf(fieldsOf(response?.responseData).semanticSearchResult).answer
        );
  return text ? text.split(" ").length : 0;
};

export const readReferences = (value: Value): Reference[] =>
  listOf(value).flatMap((item) => {
    const reference = fieldsOf(item);
    const title = textOf(reference.title);
    const url = textOf(reference.url);
    return title && url
      ? [
          {
            report: {
              meta: {
                keyword_score: reference._keyword_score,
                neural_score: reference._neural_score,
                score: reference._score,
              },
              referenceId: reference.id,
              type: reference.type,
            },
            title,
            url,
          },
        ]
      : [];
  });

interface Speaker {
  /** How the account names its chatbot. */
  bot: string;
  labels: FrontChatLabels;
}
interface Said {
  extra?: Partial<Message>;
  id: string;
  text: string;
  time?: number | undefined;
}

const from = (
  visitor: boolean,
  name: string,
  { extra, id, text, time }: Said
): Message => ({
  attachments: [],
  author: { id: visitor ? "visitor" : "bot", name },
  body: text,
  ...(!visitor && { bot: true }),
  delivery: "sent",
  id,
  inbound: !visitor,
  time: time ?? Date.now(),
  ...extra,
});
/** Contact details have lower case names in the service. */
export const fieldTitle = (name: string, id: Value) =>
  (numberOf(id) ?? 0) < 0
    ? `${name.slice(0, 1).toUpperCase()}${name.slice(1)}`
    : name;
const formAnswers = (value: Value): FormAnswer[] =>
  listOf(value).flatMap((item) => {
    const {
      customFieldId,
      fieldName,
      isResponseFromIdentity,
      response,
      responseLabel,
    } = fieldsOf(item);
    return isResponseFromIdentity === true || response === ""
      ? []
      : [
          {
            label: fieldTitle(textOf(fieldName) ?? "", customFieldId),
            value: textOf(responseLabel) ?? String(response ?? ""),
          },
        ];
  });

const generated = (
  text: string,
  sources?: Value,
  asks = false
): Pick<Said, "extra" | "text"> => ({
  extra: {
    generated: { asks, references: readReferences(sources) },
    html: text,
  },
  text,
});

/** Collects what both sides said. */
class Talk {
  readonly messages: Message[] = [];
  readonly #bot: string;
  constructor(bot: string) {
    this.#bot = bot;
  }
  say(said: Said) {
    if (said.text || said.extra?.attachments?.length) {
      this.messages.push(from(false, this.#bot, said));
    }
  }
  answer(said: Said) {
    this.messages.push(from(true, "", said));
  }
}

interface Search {
  /** Shortens the newest answer while it is written word by word. */
  cut: (text: string) => string;
  data: Fields;
  id: string;
  time: number | undefined;
}
const searchResults = (
  talk: Talk,
  results: readonly Fields[],
  { cut, data, id, time }: Search
) => {
  for (const [index, result] of results.entries()) {
    const key = `${id}-${index}`;
    const query = textOf(result.query);
    const shorten = index === results.length - 1 ? cut : String;
    if (index > 0 && query) {
      talk.answer({ id: `${key}-query`, text: query, time });
    }
    if (result.type === "QUESTION") {
      const text = shorten(textOf(result.clarifyingQuestion) ?? "");
      talk.say({ ...generated(text), id: key, time });
    } else if (result.type === "ANSWER") {
      const text = shorten(textOf(result.answer) ?? "");
      const whole = text === result.answer;
      const sources = whole ? result.references : undefined;
      talk.say({ ...generated(text, sources, whole), id: key, time });
    }
    if (index === 0) {
      const text = textOf(data.consentMessage) ?? "";
      talk.say({ id: `${id}-consent`, text, time });
    }
  }
};
/** Earlier versions of the service answer in this form. */
const olderResults = (talk: Talk, { cut, data, id, time }: Search) => {
  for (const [index, item] of listOf(data.aiPreprocessResults).entries()) {
    const { query, response } = fieldsOf(item);
    const key = `${id}-query-${index}`;
    if (index > 0 && isText(query)) {
      talk.answer({ id: `${key}-visitor`, text: query, time });
    }
    talk.say({ ...generated(textOf(response) ?? ""), id: key, time });
  }
  const found = fieldsOf(data.semanticSearchResult);
  if (isText(found.answer)) {
    const text = cut(found.answer);
    const whole = text === found.answer;
    const sources = whole ? found.references : undefined;
    talk.say({
      ...generated(text, sources, whole),
      id: `${id}-answer`,
      time,
    });
  }
};
const searchStep = (
  talk: Talk,
  results: readonly Fields[],
  search: Search,
  noAnswer: string
) => {
  const { data, id, time } = search;
  if (results.length) {
    searchResults(talk, results, search);
  } else {
    olderResults(talk, search);
  }
  if (data.response === "Yes" || data.response === "No") {
    talk.answer({ id: `${id}-choice`, text: data.response, time });
  }
  const outcome =
    results.at(-1)?.responseType ??
    fieldsOf(data.semanticSearchResult).responseType;
  if (data.sourceHandle && outcome === "no_results") {
    talk.say({ id: `${id}-none`, text: noAnswer, time });
  }
};

const collectStep = (
  talk: Talk,
  node: TreeNode,
  inputs: readonly Fields[],
  open: boolean,
  time?: number
) => {
  const questions = listOf(node.data.inputs).map(fieldsOf);
  for (const [index, question] of questions.entries()) {
    const given = inputs[index];
    if (!given && (!open || index > inputs.length)) {
      return;
    }
    const id = `${node.id}-${index}`;
    talk.say({ id, text: templateText(question.message), time });
    if (given) {
      const text = Object.values(given).join(" ");
      talk.answer({ id: `${id}-answer`, text, time });
    }
  }
};
const plainStep = (
  talk: Talk,
  node: TreeNode,
  { data, id, time }: Pick<Search, "data" | "id" | "time">
) => {
  const type = typeOf(node);
  const attachments =
    type === "message" ? listOf(node.data.attachments).map(readAttachment) : [];
  talk.say({
    extra: { attachments },
    id,
    text: type === "custom_fields" ? "" : templateText(node.data.message),
    time,
  });
  if (data.nodeType === "custom_fields") {
    const form = formAnswers(data.customFieldResponses);
    talk.answer({ extra: { form }, id: `${id}-answer`, text: "", time });
  } else if (isText(data.response) && data.response) {
    talk.answer({ id: `${id}-answer`, text: data.response, time });
  }
};
/** The step that waits for the visitor. */
const currentStep = (talk: Talk, progress: Progress) => {
  const { inputs, node, nodeTime, responses, shown } = progress;
  if (!node || shown <= responses.length) {
    return;
  }
  const last = responses.at(-1);
  const type = typeOf(node);
  if (type === "collect_input") {
    collectStep(talk, node, inputs, true, nodeTime);
  } else if (
    type !== "end" &&
    type !== "custom_fields" &&
    !(isSearch(last) && last?.nodeId === node.id)
  ) {
    talk.say({
      id: `${node.id}-now`,
      text: templateText(node.data.message),
      time: nodeTime,
    });
  }
};

/** Turn finished steps and the current step into messages. */
export const botMessages = (
  progress: Progress,
  { bot, labels }: Speaker
): Message[] => {
  const talk = new Talk(bot);
  const { pending, responses, shown, words } = progress;
  const newest = responses.length - 1;
  for (const [index, response] of responses.slice(0, shown).entries()) {
    const node = readNode({ data: response.nodeData, id: response.nodeId });
    const type = typeOf(node);
    if (!node || type === "end" || type === "parse_text") {
      continue;
    }
    const data = fieldsOf(response.responseData);
    const step: Search = {
      cut: (text) =>
        index === newest && words !== undefined
          ? text.split(" ").slice(0, words).join(" ")
          : text,
      data,
      id: `${node.id}-${index}`,
      time: numberOf(response.timestamp),
    };
    switch (data.nodeType) {
      case "semantic_search": {
        searchStep(talk, resultsOf(response), step, labels.noAnswer);
        break;
      }
      case "collect_input": {
        const inputs = listOf(data.inputResponses).map(fieldsOf);
        collectStep(talk, node, inputs, false, step.time);
        break;
      }
      case "online_hours":
      case "verified": {
        break;
      }
      default: {
        plainStep(talk, node, step);
      }
    }
  }
  currentStep(talk, progress);
  if (pending) {
    talk.answer({ id: "pending-answer", text: pending });
  }
  return talk.messages;
};

/** The transcript that goes to the agents once the chatbot is done. */
export const transcriptOf = (progress: Progress): Fields[] => {
  const { node, responses } = progress;
  const last = responses.at(-1);
  if (!node || !last) {
    return [...responses];
  }
  return [
    ...responses,
    {
      nodeData: node.data,
      nodeId: node.id,
      responseData: { nodeType: "end" },
      timestamp: (numberOf(last.timestamp) ?? Date.now()) + 1,
    },
  ];
};

/** The email address that the visitor gave in a form of the chatbot. */
export const emailInForms = (responses: readonly Fields[]) =>
  responses
    .flatMap(({ responseData }) =>
      listOf(fieldsOf(responseData).customFieldResponses).map(fieldsOf)
    )
    .findLast(
      ({ customFieldId, response }) =>
        customFieldId === contactFields.email && Boolean(response)
    )?.response;

/** Form answers that the visitor typed, for the form event. */
export const typedAnswers = (responses: readonly Fields[]): Fields[] => {
  const answers = new Map<Value, Fields>();
  for (const { responseData } of responses) {
    for (const item of listOf(fieldsOf(responseData).customFieldResponses)) {
      const {
        customFieldId,
        resourceType: _resource,
        responseLabel: _label,
        ...rest
      } = fieldsOf(item);
      if (rest.isResponseFromIdentity !== true) {
        answers.set(customFieldId, rest);
      }
    }
  }
  return [...answers.values()];
};

/** Rename members to snake case, as the public events do. */
export const snakeCase = (value: Value): Value => {
  if (Array.isArray(value)) {
    return value.map(snakeCase);
  }
  if (isFields(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([name, item]) => [
        name.replaceAll(/[A-Z]/gu, (letter) => `_${letter.toLowerCase()}`),
        snakeCase(item),
      ])
    );
  }
  return value;
};
