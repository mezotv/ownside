import { textOf } from "@ownside/core/values";
import type { ChatMessage } from "@ownside/widget/chat";

import type { App } from "./app.js";
import { conversationTime } from "./assistant-state.js";
import { isAutomated } from "./content.js";
import { keys } from "./storage.js";

export const joiningId = "agent-status";
const longWait = 15;

/** What a visitor can do or expect while an agent is on the way. */
const waitText = ({ storage, texts }: App) => {
  const seconds = Number(storage.get(keys.waitTime) ?? 0);
  if (!(seconds > 0)) {
    return texts.portal("supportAgentAdditionalQuestions");
  }
  if (seconds < 60) {
    return texts.portal("supportAgentAdditionalQuestionsChatRedesignSoon");
  }
  const minutes = Math.ceil(seconds / 60);
  return minutes <= longWait
    ? texts.portal("supportAgentAdditionalQuestionsChatRedesignMinutes", {
        minutes,
      })
    : texts.portal("supportAgentAdditionalQuestionsChatRedesignMoreThan");
};

/** The line below the last automated answer: someone is coming, or has joined. */
export const describeJoining = (app: App): ChatMessage | undefined => {
  const { account, assistant, availability, conversation, texts } = app;
  if (
    !assistant.isHandedOver ||
    !availability.online ||
    account.flag("linear.project_standalone-handover-capabilities")
  ) {
    return undefined;
  }
  const recent = conversation.list.filter(
    ({ created }) => Date.now() - Date.parse(created) <= conversationTime
  );
  const automated = recent.findLastIndex(
    (message) => message.fromAgent && isAutomated(message)
  );
  if (automated === -1) {
    return undefined;
  }
  const next = recent.findIndex(
    ({ fromAgent }, index) => index > automated && fromAgent
  );
  const before = recent[next === -1 ? automated : next - 1];
  const person = recent.findLast(
    (message) => message.fromAgent && !isAutomated(message)
  );
  const name = textOf(person?.sender.name);
  if (!before || (person && !name)) {
    return undefined;
  }
  return {
    author: "system",
    content: {
      type: "text",
      value: person
        ? texts.portal("supportAgentJoined", { name: name ?? "" })
        : `${texts.portal("supportAgentJoining")}\n${waitText(app)}`,
    },
    id: joiningId,
    // Between this message and the next one, whose times differ by a whole number.
    time: Date.parse(before.created) + 0.5,
  };
};
