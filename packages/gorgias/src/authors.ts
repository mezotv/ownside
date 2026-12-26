import type { Fields } from "@ownside/core/values";
import { isText, textOf } from "@ownside/core/values";

import type { App } from "./app.js";

/** The name of an agent, as much of it as the account wants to show. */
export const agentName = (app: App, sender: Fields) => {
  const name = isText(sender.name) ? sender.name : "";
  if (!name || sender.isBot === true) {
    return name || app.account.name;
  }
  const [first = "", ...rest] = name.split(" ");
  switch (app.account.decoration.avatarName) {
    case "agent-fullname": {
      return name;
    }
    case "agent-first-last-name-initial": {
      const initial = rest.at(-1)?.charAt(0);
      return initial ? `${first} ${initial}.` : first;
    }
    case "chat-title": {
      return app.account.name;
    }
    default: {
      return first;
    }
  }
};

export interface Author {
  avatar?: string;
  initials?: string;
  name?: string;
}
/** The person above a message. Automated answers have nobody. */
export const describeAuthor = (app: App, sender: Fields): Author => {
  if (sender.isBot === true) {
    return {};
  }
  const { avatarPictures, logo } = app.account.decoration;
  const own =
    avatarPictures === "agent-picture" ? textOf(sender.avatarURL) : undefined;
  const avatar = avatarPictures === "company-logo" ? logo : own;
  const name = isText(sender.name)
    ? agentName(app, sender)
    : app.texts.app("agent");
  return {
    ...(avatar && { avatar }),
    initials: name.charAt(0).toUpperCase(),
    name,
  };
};
