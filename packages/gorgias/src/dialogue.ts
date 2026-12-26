import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";
import type { MessageAction, MessageField } from "@ownside/widget/chat";

import type { App } from "./app.js";
import { describeAuthor } from "./authors.js";
import { presentMessage } from "./content.js";
import type { HistoryEntry } from "./conversation.js";

export interface Line extends HistoryEntry {
  id: string;
  /** Leave this line out of the history that agents receive. */
  local?: boolean;
}
interface LineOptions {
  actions?: MessageAction[];
  field?: MessageField;
  id?: string;
  local?: boolean;
}

const contentOf = (content: Fields | string) => {
  const text = textOf(content);
  return text === undefined ? fieldsOf(content) : { text };
};

/** Questions of the page itself carry no name. */
const questioner: Fields = { isBot: true };

/** A scripted exchange that happens in the page before an agent joins. */
export const createDialogue = (
  app: App,
  signal: AbortSignal,
  /** Who asks the questions. The guided flows sign as an agent. */
  sender = questioner
) => {
  const { chat, texts } = app;
  let lines: Line[] = [];
  let count = 0;
  const show = (line: Line, { actions, field }: LineOptions) => {
    if (signal.aborted) {
      return;
    }
    // Lines without a time keep the order in which they were added.
    const {
      status: _status,
      time: _time,
      ...shown
    } = presentMessage(
      {
        content: line.content,
        created: line.created ?? new Date().toISOString(),
        fromAgent: line.fromAgent,
        id: line.id,
        sender: {},
        state: "delivered",
      },
      { author: () => describeAuthor(app, sender), texts }
    );
    chat.messages.upsert({
      ...shown,
      ...(actions?.length && { actions }),
      ...(field && { field }),
    });
  };
  const add = (content: Fields, fromAgent: boolean, options: LineOptions) => {
    count += 1;
    const line: Line = {
      content,
      created: new Date().toISOString(),
      fromAgent,
      id: options.id ?? `line-${count}`,
      ...(options.local && { local: true }),
    };
    lines = [...lines.filter(({ id }) => id !== line.id), line];
    show(line, options);
    return line.id;
  };
  chat.showMessages();
  chat.messages.clear();
  return {
    agent: (content: Fields | string, options: LineOptions = {}) =>
      add(contentOf(content), true, options),
    /** The exchange so far, without controls. */
    get history(): Line[] {
      return lines.filter(({ local }) => !local);
    },
    remove(id: string) {
      lines = lines.filter((line) => line.id !== id);
      chat.messages.remove(id);
    },
    /** Show what was said before this page opened. */
    restore(messages: Fields["messages"]) {
      for (const item of listOf(messages).map(fieldsOf)) {
        add(fieldsOf(item.content), item.fromAgent === true, {});
      }
    },
    shopper: (content: Fields | string, options: LineOptions = {}) =>
      add(contentOf(content), false, options),
    /** Change the controls of a line. */
    update(id: string, options: LineOptions) {
      const line = lines.find((item) => item.id === id);
      if (line) {
        show(line, options);
      }
    },
    /** Let the store appear to type, then continue. */
    wait(delay: number, task: () => void, typing = true) {
      if (typing) {
        chat.messages.setTyping(app.account.name);
      }
      return later(signal, delay, () => {
        chat.messages.setTyping(null);
        task();
      });
    },
  };
};
export type Dialogue = ReturnType<typeof createDialogue>;

/** The exchange in the form in which another page continues it. */
export const plainHistory = (dialogue: Dialogue): Fields[] =>
  dialogue.history.map(({ content, fromAgent }) => ({ content, fromAgent }));
