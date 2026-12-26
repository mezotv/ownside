import { isFields, listOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { beginBot, setPhase } from "./bot.js";
import type { Context } from "./context.js";
import { isCurrent, labelsOf, settleThen } from "./context.js";
import type { Assistant } from "./state.js";
import { showToast } from "./uploads.js";
import { second } from "./wire.js";

/** Exits after which the chatbot takes over, in the same conversation. */
const handsOver = new Set(["CONNECT_TO_AGENT", "END_CONVERSATION"]);

const change = (context: Context, next: Partial<Assistant>) => {
  const { state } = context;
  state.assistant = { ...state.assistant, ...next };
  context.render();
};

/** Load what the assistant said before. */
export const loadAssistant = async (context: Context) => {
  const { api, state } = context;
  const { data, ok } = await api.get(
    `/dispatcher/${encodeURIComponent(state.conversation ?? "")}/messages`
  );
  if (!isCurrent(context, state) || !ok) {
    return;
  }
  change(context, {
    answers: state.assistant.answers.length
      ? state.assistant.answers
      : listOf(data.messages).filter(isFields),
    done: data.state === "END",
    name: textOf(data.name) ?? "",
    ready: true,
  });
};

const isSystem = ({ type }: Fields) => type === "SYSTEM";
/** The state belongs to the whole reply. A system message has the details. */
const endOf = (data: Fields, responses: readonly Fields[]) =>
  data.state === "END" ? responses.find(isSystem) : undefined;

const finish = (context: Context, end: Fields) => {
  change(context, { done: true });
  const { decisionTreeMetadata } = end;
  if (
    handsOver.has(textOf(end.exitState) ?? "") &&
    isFields(decisionTreeMetadata)
  ) {
    beginBot(context, "chatbot", { decisionTreeMetadata });
    setPhase(context, "chatbot");
  }
};

/** Send one message and keep the answers. A failed call has no reply. */
const dispatch = async (context: Context, text: string) => {
  const { api, state } = context;
  change(context, { busy: true });
  settleThen(context, "thinking", second, () => {
    if (state.assistant.busy) {
      state.typing = true;
      context.render();
    }
  });
  const { data, ok } = await api.post(
    "/dispatcher",
    {
      data: text,
      front_chat_conversation_id: state.conversation,
      type: "AGENT",
    },
    { bot: true }
  );
  if (!isCurrent(context, state)) {
    return;
  }
  state.typing = false;
  const { tool: _over, ...assistant } = state.assistant;
  state.assistant = assistant;
  if (!ok) {
    change(context, { busy: false });
    showToast(context, labelsOf(context).failure);
    return;
  }
  const responses = listOf(data.responses).filter(isFields);
  change(context, {
    answers: [...state.assistant.answers, ...responses],
    busy: false,
  });
  return { data, responses };
};

/** Pass a message to the assistant. An empty one makes it introduce itself. */
export const askAssistant = async (context: Context, text: string) => {
  const { state } = context;
  if (state.assistant.busy || state.assistant.done) {
    return;
  }
  if (!text) {
    await dispatch(context, text);
    return;
  }
  change(context, {
    answers: [
      ...state.assistant.answers,
      {
        content: text,
        id: crypto.randomUUID(),
        timestamp: Date.now(),
        type: "USER",
      },
    ],
  });
  let reply = await dispatch(context, text);
  const last = reply?.responses.at(-1);
  if (reply?.data.state === "EXECUTE_TOOL" && last && isSystem(last)) {
    // The assistant looks something up. An empty message asks for the result.
    state.typing = true;
    change(context, { tool: textOf(last.tool) ?? "" });
    reply = await dispatch(context, "");
  }
  const end = reply && endOf(reply.data, reply.responses);
  if (end) {
    finish(context, end);
  }
};

export const openAssistant = async (context: Context) => {
  const { state } = context;
  await loadAssistant(context);
  if (
    isCurrent(context, state) &&
    state.phase === "assistant" &&
    !state.assistant.answers.length
  ) {
    await askAssistant(context, "");
  }
};
