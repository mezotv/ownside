import { every } from "@ownside/core/client";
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

import type { Answer } from "./api.js";
import {
  contactOf,
  isCurrent,
  labelsOf,
  saveActivity,
  settleThen,
} from "./context.js";
import type { Context } from "./context.js";
import {
  clearPush,
  deliver,
  loadThread,
  noteLatest,
  sendMessage,
  setUnread,
  showPush,
} from "./conversation.js";
import {
  answerWords,
  contactFields,
  emailInForms,
  emptyProgress,
  isAnswer,
  isSearch,
  isSilent,
  isTreeActive,
  joinSearch,
  readNode,
  snakeCase,
  templateText,
  transcriptOf,
  typedAnswers,
  typeOf,
} from "./nodes.js";
import type { Choice, FormField, Progress, TreeNode } from "./nodes.js";
import { botName } from "./state.js";
import type { Phase } from "./state.js";
import { showToast } from "./uploads.js";
import { second } from "./wire.js";

/** A chatbot of its own, or one that opens with a message to the visitor. */
export type Part = "chatbot" | "engage";
const parts = {
  chatbot: "chatbotInterpreter",
  engage: "engageInterpreter",
} as const;
const wordTime = 50;

const saveBot = ({ record, state }: Context, part: Part) => {
  const progress = state[part];
  record.saveProgress(
    parts[part],
    compact({
      chatbotContextJwt: progress.context,
      currentNode: progress.node && {
        data: progress.node.data,
        id: progress.node.id,
      },
      decisionTreeMetadata: progress.tree,
      decisionTreeResponses: [...progress.responses],
      inputResponses: [...progress.inputs],
      lastPromptResponse: progress.lastPrompt,
      pendingResponse: progress.pending,
    })
  );
};
/** Continue where the visitor left the chatbot on an earlier page. */
export const readBot = ({ record }: Context, part: Part): Progress => {
  const kept = record.progress(parts[part]);
  const context = textOf(kept.chatbotContextJwt);
  const lastPrompt = textOf(kept.lastPromptResponse);
  const node = readNode(kept.currentNode);
  const responses = listOf(kept.decisionTreeResponses).filter(isFields);
  return {
    ...emptyProgress(),
    ...(context && { context }),
    inputs: listOf(kept.inputResponses).filter(isFields),
    ...(lastPrompt && { lastPrompt }),
    ...(node && { node }),
    responses,
    shown: responses.length + 1,
    ...(isFields(kept.decisionTreeMetadata) && {
      tree: kept.decisionTreeMetadata,
    }),
  };
};
export const changeBot = (
  context: Context,
  part: Part,
  change: Partial<Progress>
) => {
  const { state } = context;
  state[part] = { ...state[part], ...change };
  saveBot(context, part);
  context.render();
};
const without = <Name extends keyof Progress>(
  progress: Progress,
  ...names: Name[]
) => {
  const rest = { ...progress };
  for (const name of names) {
    Reflect.deleteProperty(rest, name);
  }
  return rest;
};

/** Everything that the visitor answered, for listeners of the page. */
export const formsOf = ({ state }: Context): Fields => {
  const { chatbot, engage, identity } = state;
  const responses = [...engage.responses, ...chatbot.responses];
  const contact = fieldsOf(identity.contact);
  const custom = {
    ...identity.customFields,
    ...fieldsOf(contact.customFields),
  };
  return {
    bot_contact_form_responses: typedAnswers(responses).map(snakeCase),
    contact_form_responses: compact({
      custom_fields: custom,
      email: identity.email,
      name: identity.name,
      phone: contact.phone,
    }),
    decision_tree_responses: responses.map(snakeCase),
  };
};

export const setPhase = (context: Context, phase: Phase) => {
  const { record, state } = context;
  if (state.phase === phase) {
    return;
  }
  state.phase = phase;
  state.typing = false;
  if (phase === "ended") {
    record.set("ended", "1");
  }
  context.render();
};

const sendTranscript = async (context: Context, part: Part) => {
  const progress = context.state[part];
  const transcript = transcriptOf(progress);
  const email = textOf(emailInForms(progress.responses));
  const { state } = context;
  await sendMessage(context, {
    auto: true,
    ...(email && !state.identity.email && { email }),
    transcript,
  });
  if (isCurrent(context, state)) {
    saveActivity(context, { transcript: Date.now() });
  }
};

const finish = (context: Context, part: Part, node: TreeNode) => {
  const over = node.data.shouldEndConversation === true;
  const leave = (phase: Phase, transcript = true) => {
    if (transcript) {
      void sendTranscript(context, part);
    }
    setPhase(context, phase);
  };
  if (part === "chatbot") {
    leave(over ? "ended" : "chat");
    return;
  }
  switch (node.data.label) {
    case "continue_to_botflow": {
      // oxlint-disable-next-line no-use-before-define -- A proactive message can hand over to the chatbot.
      void continueToBot(context);
      break;
    }
    case "create_chat_conversation": {
      leave("chat");
      break;
    }
    case "follow_up_email": {
      leave(over ? "ended" : "chat");
      break;
    }
    default: {
      leave("chat", false);
    }
  }
};

/** Draw a generated answer word by word. */
const revealWords = (context: Context, part: Part, done: () => void) => {
  const total = answerWords(context.state[part].responses.at(-1));
  if (!total) {
    done();
    return;
  }
  const { signal } = context.session;
  const { state } = context;
  state[part] = { ...state[part], words: 0 };
  const cancel = every(signal, wordTime, () => {
    const words = (state[part].words ?? 0) + 1;
    if (words >= total) {
      cancel();
      state[part] = without(state[part], "words");
      context.render();
      done();
      return;
    }
    state[part] = { ...state[part], words };
    context.render();
  });
};

/** Draw finished steps one second apart. The current one follows at once. */
const reveal = (context: Context, part: Part, from: number) => {
  const { state } = context;
  const progress = state[part];
  const total = progress.responses.length + 1;
  const { node } = progress;
  const settle = () => {
    if (node && typeOf(node) === "end") {
      finish(context, part, node);
    }
  };
  if (progress.shown >= total) {
    revealWords(context, part, settle);
    return;
  }
  const next = progress.responses[progress.shown];
  const first = progress.shown === from;
  const quick =
    first ||
    isSilent(next) ||
    (part === "chatbot" &&
      progress.shown === from + 1 &&
      isAnswer(progress.responses[from])) ||
    progress.shown === total - 1;
  const show = () => {
    state.typing = false;
    state[part] = { ...state[part], shown: state[part].shown + 1 };
    context.render();
    reveal(context, part, from);
  };
  if (quick) {
    show();
  } else {
    settleThen(context, "reveal", second, show);
  }
};

/** Take the reply of the interpreter, which can hold several finished steps. */
export const applyStep = (context: Context, part: Part, data: Fields) => {
  const { state } = context;
  const node = readNode(data.nextNode ?? data.next_node);
  const results = listOf(
    data.previousNodeResults ?? data.previous_node_results
  ).filter(isFields);
  const jwt = textOf(data.chatbotContextJwt ?? data.chatbot_context_jwt);
  const known = [...state[part].responses];
  const before = known.length;
  let joined = false;
  for (const result of results) {
    const last = known.at(-1);
    if (isSearch(result) && last && last.nodeId === result.nodeId) {
      known[known.length - 1] = joinSearch(last, result);
      joined = true;
    } else {
      known.push(isSearch(result) ? joinSearch(undefined, result) : result);
    }
  }
  const from = joined ? before : Math.min(state[part].shown, before);
  state[part] = {
    ...without(state[part], "node", "pending", "words"),
    ...(jwt && { context: jwt }),
    inputs: [],
    ...(node && { node }),
    nodeTime: Date.now(),
    responses: known,
    shown: from,
    status: "idle",
  };
  state.typing = false;
  saveBot(context, part);
  const text = node ? templateText(node.data.message) : "";
  noteLatest(context, {
    inbound: true,
    sender: labelsOf(context).bot,
    text,
    time: Date.now(),
  });
  const consented = results.some(
    ({ responseData }) => fieldsOf(responseData).consentMessage
  );
  if (consented) {
    context.record.set("aiConsent", "true");
  }
  context.render();
  const continues = node?.data.label === "continue_to_botflow";
  if (typeOf(node) === "end" && (part === "chatbot" || !continues)) {
    context.events.emit("form", formsOf(context));
  }
  reveal(context, part, from);
};

const fail = (context: Context, part: Part) => {
  const { state } = context;
  state.typing = false;
  state[part] = without(state[part], "pending");
  changeBot(context, part, { status: "failed" });
  showToast(context, labelsOf(context).failure);
};

/** Headers that tell the chatbot where the visitor is. */
export const botHeaders = ({ activity, record }: Context) => ({
  "x-chat-environment-language": navigator.language,
  "x-chat-environment-url": location.href,
  "x-chat-visitor-type":
    activity.visits > 1 ? "returning_visitors" : "first_time_visitors",
  ...(record.get("aiConsent") === "true" && {
    "x-chat-ai-answers-consent-granted": "true",
  }),
});

const incoming = ({ state }: Context) =>
  state.flags["chatbot-incomings-messages"] === true;

/** Ask the interpreter for the next step. Without an answer it starts the chatbot. */
export const interpret = async (
  context: Context,
  part: Part,
  answer?: Fields,
  words = ""
) => {
  const { api, state } = context;
  const progress = state[part];
  if (progress.status === "loading") {
    return;
  }
  state[part] = {
    ...progress,
    ...(words && { pending: words }),
    status: "loading",
  };
  settleThen(context, "thinking", second, () => {
    if (context.state[part].status === "loading") {
      context.state.typing = true;
      context.render();
    }
  });
  saveBot(context, part);
  context.render();
  const step: Fields = {
    chatbot_context: compact({
      contactFields: contactOf(context),
      isAiAnswersPreview: false,
      lastPromptResponse: progress.lastPrompt,
    }),
    ...(progress.context && { chatbot_context_jwt: progress.context }),
    ...(answer && {
      current_node_id: progress.node?.id,
      current_node_response: answer,
    }),
    decision_tree_metadata: progress.tree,
    ...(part === "chatbot" && {
      previous_node_responses: [...progress.responses],
    }),
  };
  if (answer && part === "chatbot" && incoming(context)) {
    // The answer is a step of the chatbot. It does not join the messages.
    const { ok } = await deliver(context, crypto.randomUUID(), {
      bot: step,
      ...(words && { text: words }),
    });
    if (!ok && isCurrent(context, state)) {
      fail(context, part);
    }
    return;
  }
  if (part === "engage") {
    const { promise, resolve } = Promise.withResolvers<boolean>();
    settleThen(context, "engage", second, () => resolve(true));
    await promise;
  }
  const reply: Answer = await api.post(
    "/interpret",
    { ...step, front_chat_conversation_id: state.conversation },
    { bot: true }
  );
  if (!isCurrent(context, state)) {
    return;
  }
  if (reply.ok) {
    applyStep(context, part, reply.data);
  } else {
    fail(context, part);
  }
};

const currentPart = ({ state }: Context): Part =>
  state.phase === "engage" ? "engage" : "chatbot";

/** Answer with one of the choices of the current step. */
export const choose = (context: Context, choice: Choice) => {
  const part = currentPart(context);
  const { node } = context.state[part];
  const type = typeOf(node);
  clearPush(context);
  if (type === "collect_input") {
    // oxlint-disable-next-line no-use-before-define -- A question can offer choices or take text.
    return write(context, choice.label);
  }
  return interpret(
    context,
    part,
    type === "semantic_search"
      ? { nodeType: type, sourceHandle: choice.handle }
      : {
          nodeType: "multi_choice",
          response: choice.label,
          responseLabel: choice.label,
          sourceHandle: choice.handle,
        },
    choice.label
  );
};

/** Answer the current step with text. */
export const write = async (context: Context, text: string) => {
  const part = currentPart(context);
  const progress = context.state[part];
  const { node } = progress;
  if (!node) {
    return;
  }
  // An agent may have written while the chatbot takes its time to reply.
  settleThen(context, "answered", second / 2, () => {
    if (context.state[part].status === "loading" && context.atTop()) {
      void loadThread(context);
    }
  });
  if (typeOf(node) === "collect_input") {
    const questions = listOf(node.data.inputs).map(fieldsOf);
    const question = questions[progress.inputs.length];
    const inputs = [...progress.inputs, { [String(question?.id ?? "")]: text }];
    changeBot(context, part, { inputs });
    if (inputs.length >= questions.length) {
      const words = inputs.flatMap((input) => Object.values(input)).join(" ");
      await interpret(
        context,
        part,
        { inputResponses: inputs, nodeType: "collect_input" },
        incoming(context) ? words : ""
      );
    }
    return;
  }
  const type =
    typeOf(node) === "semantic_search" ? "semantic_search" : "prompt";
  await interpret(context, part, { nodeType: type, response: text }, text);
};

const standard = new Set<number>(Object.values(contactFields));
/** Answer the current step with a form. Contact details update the visitor. */
export const submitForm = (
  context: Context,
  answers: readonly { field: FormField; known: boolean; value: Value }[]
) => {
  const { state } = context;
  const identity = { ...state.identity };
  const contact = fieldsOf(identity.contact);
  const custom: Fields = { ...fieldsOf(contact.customFields) };
  for (const { field, value } of answers) {
    if (field.id === contactFields.name && isText(value) && value) {
      identity.name = value;
    } else if (field.id === contactFields.email && isText(value) && value) {
      identity.email = value;
      state.captured = true;
    } else if (
      !standard.has(field.id) &&
      (isText(value) || isFlag(value) || isNumber(value))
    ) {
      custom[field.name] = value;
    }
  }
  const phone = answers.find(({ field }) => field.id === contactFields.phone);
  identity.contact = {
    ...contact,
    customFields: custom,
    ...(isText(phone?.value) && phone.value && { phone: phone.value }),
  };
  state.identity = identity;
  return interpret(context, currentPart(context), {
    customFieldResponses: answers.map(({ field, known, value }) =>
      compact({
        ...field.definition,
        isResponseFromIdentity: known,
        response: value,
        ...(known && { responseLabel: value }),
      })
    ),
    nodeType: "custom_fields",
  });
};

/** Show the first message of the account next to the launcher. */
export const greet = (
  context: Context,
  text: string,
  delay: number,
  choices: readonly Choice[] = []
) => {
  const { record, state } = context;
  const { settings } = state;
  if (
    !text ||
    settings?.welcome === "hidden" ||
    (record.greeted && settings?.welcome !== "always")
  ) {
    return;
  }
  settleThen(context, "welcome", delay, () => {
    if (state.open) {
      return;
    }
    record.greet();
    showPush(context, {
      body: text,
      ...(choices.length > 0 && { choices }),
      id: "welcome",
      name: botName(state, labelsOf(context).bot, state.engage),
    });
  });
};

/** Start with the state that the service prepared. */
export const beginBot = (context: Context, part: Part, given: Fields) => {
  const { state } = context;
  const jwt = textOf(given.signedJwt);
  const node = readNode(given.currentNode);
  const responses = listOf(
    given.decisionTreeResponses ?? given.initialDecisionTreeResponses
  ).filter(isFields);
  const tree = isFields(given.decisionTreeMetadata)
    ? given.decisionTreeMetadata
    : state[part].tree;
  state[part] = {
    ...emptyProgress(),
    // The service checks this only for a chatbot, not for a proactive message.
    ...(jwt && part === "chatbot" && { context: jwt }),
    ...(node && { node }),
    nodeTime: Date.now(),
    responses,
    shown: responses.length + 1,
    ...(tree && { tree }),
  };
  saveBot(context, part);
  context.render();
};

/** Ask the service how a flagged account starts. */
export const readInit = async (
  { api, state }: Context,
  type?: string
): Promise<Fields | undefined> => {
  const { data, ok } = await api.post(
    "/chatbot/init",
    {
      front_chat_conversation_id: state.conversation,
      ...(type && { init_type: type }),
    },
    { bot: true }
  );
  return ok && isFields(data.chatbotInit) ? data.chatbotInit : undefined;
};
const continueToBot = async (context: Context) => {
  const { state } = context;
  if (!incoming(context)) {
    setPhase(context, isTreeActive(state.chatbot.tree) ? "chatbot" : "chat");
    return;
  }
  const init = await readInit(context, "chatbot");
  if (!isCurrent(context, state)) {
    return;
  }
  if (init) {
    beginBot(context, "chatbot", init);
  }
  setPhase(context, init ? "chatbot" : "chat");
};
export const isFlagged = incoming;

/** The chatbot starts talking when the visitor first sees it. */
export const openBot = (context: Context) => {
  const { chatbot, phase } = context.state;
  if (
    phase === "chatbot" &&
    !incoming(context) &&
    chatbot.tree &&
    !chatbot.node &&
    chatbot.status === "idle"
  ) {
    void interpret(context, "chatbot");
  }
};
export const delayOf = (given: Fields) =>
  (numberOf(given.delaySeconds) ?? 0) * second;
export const clearNote = (context: Context) => {
  clearPush(context);
  setUnread(context, 0);
};
