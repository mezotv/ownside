import { isCallable } from "@ownside/core/callable";
import {
  compact,
  fieldsOf,
  isFlag,
  isNumber,
  listOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { ChatController } from "./chat.js";
import {
  checkAttachments,
  checkCompany,
  checkContent,
  cleanVariables,
  convertData,
  isAvatar,
  isData,
  isEmail,
  isEventList,
  isPhone,
  isProof,
  isSegmentList,
} from "./checks.js";
import { eventNames } from "./events.js";
import type { CrispEvent, CrispHandler, Events } from "./events.js";
import type { CrispOptions } from "./options.js";
import type { Website } from "./settings.js";
import type { Triggers } from "./triggers.js";
import { isFullView } from "./visibility.js";
import type { Visitor } from "./visitor.js";

export interface CommandHost {
  available: () => boolean;
  chat: ChatController;
  events: Events;
  identifier: () => string | undefined;
  mute: (muted: boolean) => void;
  options: CrispOptions;
  /** Resolves when connected. It does not connect a chat that starts offline. */
  connection: () => Promise<void>;
  reset: (reload: boolean) => void;
  runPlugin: (urn: string, data: Fields, session?: string) => void;
  setLocale: (locale: string) => void;
  triggers: Triggers;
  visitor: Visitor;
  website: Website;
}

const bots = ["urn:crisp.im:bot:0", "urn:crisp.im:hugo:0"];
const expect = (valid: boolean, message: string) => {
  if (!valid) {
    throw new Error(message);
  }
};
const isListOfLists = (value: Value) => Array.isArray(listOf(value)[0]);

const run = async (ready: () => Promise<void>, task: () => void) => {
  await ready();
  task();
};

const visitorCommands = (host: CommandHost) => {
  const { chat, connection, events, triggers, visitor } = host;
  const change = (name: CrispEvent, value: Value) => events.emit(name, value);
  return {
    "session:data"(data: Value, value?: Value) {
      return run(connection, () => {
        const pairs = isListOfLists(data) ? listOf(data) : [[data, value]];
        const converted = Object.fromEntries(
          pairs.map((pair) => {
            const [name, item] = listOf(pair);
            return [String(name), convertData(item)];
          })
        );
        expect(isData(converted), "Invalid data");
        visitor.setData(converted);
        for (const [name, item] of Object.entries(converted)) {
          triggers.userData(name, item);
        }
      });
    },
    "session:event"(event: Value, data?: Value, color?: Value) {
      return run(connection, () => {
        const items = isListOfLists(event)
          ? listOf(event)
          : [[event, data, color]];
        expect(isEventList(items), "Invalid event text or data");
        const parsed = items.map((item) => {
          const [text, details, tint] = listOf(item);
          return compact({
            color: tint ?? undefined,
            data: details ?? undefined,
            text,
          });
        });
        visitor.event(parsed);
        for (const { text } of parsed) {
          triggers.userEvent(textOf(text) ?? "");
        }
      });
    },
    "session:segments"(segments: Value, overwrite?: Value) {
      return run(connection, () => {
        expect(isSegmentList(segments), "Invalid segments value");
        visitor.setSegments(listOf(segments), overwrite === true);
      });
    },
    "user:avatar"(avatar: Value) {
      expect(isAvatar(avatar), "Invalid avatar");
      visitor.set("avatar", avatar);
      change("user:avatar:changed", avatar);
    },
    "user:company"(name: Value, details?: Value) {
      visitor.set("company", checkCompany(name, fieldsOf(details)));
    },
    "user:email"(email: Value, proof?: Value) {
      expect(isEmail(email), "Invalid email");
      const signed = proof !== undefined && proof !== null;
      expect(
        !signed || isProof(proof),
        "Invalid verify signature (should be lowercase HMAC-SHA256)"
      );
      visitor.set("email", email, signed ? { verify: proof } : {});
      chat.contactKnown();
      change("user:email:changed", email);
    },
    "user:nickname"(nickname: Value) {
      expect(Boolean(textOf(nickname)), "Invalid nickname");
      visitor.set("nickname", nickname);
      change("user:nickname:changed", nickname);
    },
    "user:phone"(value: Value) {
      const phone = isNumber(value) ? String(value) : value;
      expect(Boolean(phone) && isPhone(phone), "Invalid phone");
      visitor.set("phone", phone);
      chat.contactKnown();
      change("user:phone:changed", phone);
    },
  };
};

const chatCommands = (host: CommandHost) => {
  const { chat, connection } = host;
  const open = (then?: () => void) =>
    run(
      async () => {
        await connection();
        await chat.start("open");
      },
      then ?? (() => chat.view.setTip(false))
    );
  const show = () => {
    if (!chat.isVisible()) {
      chat.setHidden(false);
    }
  };
  const helpdeskUrl = () => textOf(host.website.channels.helpdesk);
  const thread = (type: "end" | "start", text: string) => {
    expect(
      chat.initialized,
      `Chat must be active for message thread to ${type}`
    );
    return run(connection, () =>
      chat.messages.thread(chat.current() ?? chat.sessionId, type, text)
    );
  };
  return {
    "bot:scenario:run"(scenario: Value, variables?: Value) {
      expect(Boolean(textOf(scenario)), "Invalid bot scenario identifier");
      const cleaned = cleanVariables(variables);
      return run(connection, () => {
        for (const urn of bots) {
          host.runPlugin(urn, {
            action: "run",
            scenario,
            ...(cleaned && { variables: cleaned }),
          });
        }
      });
    },
    "chat:close"() {
      chat.close();
    },
    "chat:hide"() {
      if (chat.isVisible()) {
        chat.setHidden(true);
      }
    },
    "chat:open": () => open(),
    "chat:show": show,
    "chat:toggle"() {
      if (chat.isOpen()) {
        chat.close();
      } else {
        open();
      }
    },
    "helpdesk:article:open"(locale: Value, slug: Value, title?: Value) {
      const language = textOf(locale);
      const name = textOf(slug);
      if (!language) {
        throw new Error("Invalid article locale");
      }
      if (!name) {
        throw new Error("Invalid article slug");
      }
      expect(Boolean(helpdeskUrl()), "Helpdesk article is unavailable");
      show();
      return open(() =>
        chat.showArticle({
          locale: language,
          slug: name,
          title: textOf(title) ?? "",
        })
      );
    },
    async "helpdesk:query"(query: Value = "") {
      await connection();
      await chat.query(textOf(query) ?? "");
    },
    "helpdesk:search"() {
      expect(Boolean(helpdeskUrl()), "Helpdesk search is unavailable");
      show();
      return open(chat.openHelpdesk);
    },
    "message:read"() {
      if (chat.initialized) {
        chat.markAllRead();
      }
    },
    async "message:send"(type: Value, content: Value, attachments?: Value) {
      await connection();
      const kind = textOf(type) ?? "";
      const checked = checkContent(kind, content);
      if (checked === undefined) {
        return;
      }
      const files = kind === "text" ? checkAttachments(attachments) : [];
      await chat.start("large");
      chat.send(kind, checked, files);
    },
    async "message:show"(type: Value, content: Value) {
      await connection();
      const kind = textOf(type) ?? "";
      const checked = checkContent(kind, content);
      if (checked !== undefined) {
        await chat.showLocal(kind, checked);
      }
    },
    "message:thread:end"(text: Value = "") {
      return thread("end", textOf(text) ?? "");
    },
    "message:thread:start"(text: Value) {
      expect(Boolean(textOf(text)), "Invalid message thread start text");
      return thread("start", textOf(text) ?? "");
    },
    "overlay:close"() {
      if (chat.answersOpen) {
        chat.close();
      }
    },
    "overlay:open"() {
      expect(
        host.website.flag.overlay_search,
        "Overlay is unavailable (was it disabled?)"
      );
      show();
      return open(chat.openAnswers);
    },
    "session:reset"(reload?: Value) {
      host.reset(reload === true);
    },
    "trigger:run"(identifier: Value) {
      expect(
        host.triggers.run(textOf(identifier) ?? ""),
        "Trigger does not exist"
      );
    },
  };
};

const configCommands = (host: CommandHost) => {
  const { chat, website } = host;
  const { flag, text } = website;
  const setFlag = (name: keyof typeof flag) => (value: Value) => {
    flag[name] = value === true;
    chat.refresh();
  };
  const setText =
    (name: keyof typeof text, pattern: RegExp, error: string) =>
    (value: Value = "default") => {
      const next = textOf(value) ?? "";
      expect(pattern.test(next), error);
      text[name] = next;
      chat.refresh();
    };
  return {
    "availability:tooltip"(value: Value) {
      flag.availability_tooltip = value === true;
      chat.view.setTip(value === true && !isFullView(host.options));
    },
    "color:mode": setText(
      "color_mode",
      /^(?:auto|dark|light)$/u,
      "Invalid color mode"
    ),
    "color:theme"(value: Value) {
      text.color_theme = textOf(value) ?? "default";
      chat.refresh();
    },
    "container:index"(value: Value) {
      const layer = Number(value);
      if (value !== null && Number.isInteger(layer)) {
        chat.view.setLayer(layer);
      }
    },
    "flash:position": setText(
      "flash_position",
      /^(?:center|left|right)$/u,
      "Invalid Flash position"
    ),
    "hide:on:away": setFlag("hide_on_away"),
    "hide:on:mobile": setFlag("hide_on_mobile"),
    "hide:vacation": setFlag("hide_vacation"),
    "layout:theme": setText(
      "layout_theme",
      /^(?:colorized|default)$/u,
      "Invalid layout theme"
    ),
    locale(value: Value) {
      host.setLocale(textOf(value) ?? "");
    },
    "position:reverse": setFlag("position_reverse"),
    presentation: setText(
      "presentation",
      /^(?:default|flash)$/u,
      "Invalid presentation"
    ),
    "show:operator:count": setFlag("show_count"),
    "sound:mute"(value: Value) {
      host.mute(value === true);
    },
    tile: setText("tile", /^[\da-z-]+$/u, "Invalid tile"),
  };
};

const companyOf = (value: Value) => {
  const { employment, geolocation, ...company } = fieldsOf(value);
  const job = fieldsOf(employment);
  const place = fieldsOf(geolocation);
  return {
    ...company,
    ...(job.title && { employment: [job.title, job.role] }),
    ...(place.country && {
      geolocation: [place.country, place.city || null],
    }),
  };
};
const readCommands = (host: CommandHost) => {
  const { chat, visitor } = host;
  const company = () => {
    const value = visitor.get("company");
    return value ? companyOf(value) : null;
  };
  return {
    get: {
      "chat:unread:count": () => chat.messages.unread,
      "message:text": () => (chat.initialized ? chat.chat.composer.value : ""),
      "session:data"(name?: Value) {
        return visitor.getData(textOf(name)) || null;
      },
      "session:identifier": () => host.identifier() ?? null,
      "user:avatar": () => visitor.get("avatar") ?? null,
      "user:company": company,
      "user:email": () => visitor.get("email") ?? null,
      "user:nickname": () => visitor.get("nickname") ?? null,
      "user:phone": () => visitor.get("phone") ?? null,
    },
    is: {
      "chat:closed": () => !chat.isOpen(),
      "chat:hidden": () => !chat.isVisible(),
      "chat:large": () => isFullView(host.options),
      "chat:opened": chat.isOpen,
      "chat:small": () => !isFullView(host.options),
      "chat:visible": chat.isVisible,
      "overlay:closed": () => !chat.answersOpen,
      "overlay:opened": () => chat.answersOpen,
      "session:ongoing": chat.isOngoing,
      "website:available": host.available,
    },
  };
};

export type CommandGroup = "config" | "do" | "get" | "is" | "set";
export type CommandValue = Value | undefined | Promise<void>;
type Command =
  | ((...values: Value[]) => CommandValue)
  | ((...values: Value[]) => void);

/** Commands by group and name, as the public API spells them. */
export const createCommands = (
  host: CommandHost
): Record<CommandGroup, Record<string, Command>> => ({
  config: configCommands(host),
  do: chatCommands(host),
  ...readCommands(host),
  set: {
    ...visitorCommands(host),
    "message:text": (text: Value) => host.chat.setText(textOf(text) ?? ""),
  },
});
export type Commands = ReturnType<typeof createCommands>;

const names: Record<CommandGroup, string[]> = {
  config:
    "availability:tooltip hide:vacation hide:on:away hide:on:mobile position:reverse flash:position sound:mute color:theme color:mode layout:theme presentation tile container:index show:operator:count locale".split(
      " "
    ),
  do: "chat:open chat:close chat:toggle chat:show chat:hide helpdesk:search helpdesk:article:open helpdesk:query overlay:open overlay:close message:send message:show message:read message:thread:start message:thread:end session:reset trigger:run bot:scenario:run".split(
    " "
  ),
  get: "chat:unread:count message:text session:identifier session:data user:email user:phone user:nickname user:avatar user:company".split(
    " "
  ),
  is: "chat:opened chat:closed chat:visible chat:hidden chat:small chat:large session:ongoing website:available overlay:opened overlay:closed".split(
    " "
  ),
  set: "message:text session:data session:segments session:event user:email user:phone user:nickname user:avatar user:company".split(
    " "
  ),
};
const toolPrefix = "hugo:tool:";
const isEventName = (name: Value) =>
  eventNames.some((known) => known === name) ||
  Boolean(textOf(name)?.startsWith(toolPrefix));
const unknown = (name: Value) =>
  new Error(
    `No such namespace: ${String(name)} - Call $crisp.help() for a list of available actions.`
  );

export type CrispArgument = CrispHandler | Value;
export type CrispCommand =
  | readonly [string, ...CrispArgument[]]
  | readonly [string, string, readonly CrispArgument[]];

interface LateExecute {
  execute?: (command: CrispCommand) => void;
}

/** The object the page uses. It waits for commands until the session is there. */
export const createApi = (
  events: Events,
  current: () => Commands | undefined,
  safeByDefault: boolean
) => {
  let safe = safeByDefault;
  const waiting: CrispCommand[] = [];
  const guard = <Result>(task: () => Result) => {
    try {
      return task();
    } catch (error) {
      if (!safe) {
        throw error;
      }
      return null;
    }
  };
  const settle = async (work: Promise<void>) => {
    try {
      await work;
    } catch (error) {
      if (!safe) {
        throw error;
      }
    }
  };
  const call = (group: CommandGroup, name: Value, values: Value = []) =>
    guard(() => {
      const commands = current();
      const text = textOf(name) ?? "";
      if (!names[group].includes(text)) {
        throw unknown(name);
      }
      if (!commands) {
        return group === "is" ? false : null;
      }
      const list = Array.isArray(values) || !values ? listOf(values) : [values];
      const result = commands[group][text]?.(...list);
      if (result instanceof Promise) {
        settle(result);
        return null;
      }
      return result ?? null;
    });
  const change =
    (group: "config" | "do" | "set") => (name: string, values?: Value) => {
      if (current()) {
        return call(group, name, values);
      }
      waiting.push([group, name, values]);
      return null;
    };

  const late: LateExecute = {};
  const api = {
    config: change("config"),
    do: change("do"),
    get: (name: string, values?: Value) => call("get", name, values),
    help: () => [
      ...Object.entries(names).flatMap(([group, list]) =>
        list.map((name) => `$crisp.${group}('${name}')`)
      ),
      ...["on", "off"].flatMap((group) =>
        eventNames.map((name) => `$crisp.${group}('${name}')`)
      ),
    ],
    is: (name: string) => call("is", name),
    off: (name: string) =>
      guard(() => {
        if (!isEventName(name)) {
          throw unknown(name);
        }
        events.off(name);
        return null;
      }),
    on: (name: string, handler: CrispHandler) =>
      guard(() => {
        if (!isEventName(name)) {
          throw unknown(name);
        }
        events.on(name, handler);
        return null;
      }),
    push(command: CrispCommand) {
      if (current()) {
        late.execute?.(command);
      } else {
        waiting.push(command);
      }
    },
    safe(value = true) {
      if (!isFlag(value)) {
        throw new Error("Safe mode value must be 'true' or 'false'.");
      }
      safe = value;
    },
    set: change("set"),
  };
  const execute = (command: CrispCommand) => {
    const [group, name, values] = command;
    if (!group || name === undefined) {
      return;
    }
    if (group === "on" || group === "off") {
      const handler = Array.isArray(values) ? values[0] : values;
      const key = isCallable(name) ? "" : (textOf(name) ?? "");
      if (group === "off") {
        api.off(key);
      } else {
        // SAFETY: The registry rejects a handler that is not a function.
        api.on(key, handler as CrispHandler);
      }
      return;
    }
    if (isCallable(name) || isCallable(values)) {
      return;
    }
    if (group === "safe") {
      // SAFETY: The method rejects anything but a flag.
      api.safe(name as boolean);
    } else if (
      group === "config" ||
      group === "do" ||
      group === "get" ||
      group === "is" ||
      group === "set"
    ) {
      // SAFETY: Handlers were excluded, so only data is left.
      call(group, name, values as Value);
    }
  };
  late.execute = execute;
  return {
    api,
    /** Run what the page queued. One invalid command does not stop the next. */
    drain() {
      for (const command of waiting.splice(0)) {
        try {
          execute(command);
        } catch {
          // The original also skips invalid queued commands.
        }
      }
    },
  };
};

export type CrispApi = ReturnType<typeof createApi>["api"];
