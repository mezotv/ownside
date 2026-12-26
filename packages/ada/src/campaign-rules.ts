import { readStorage, writeStorage } from "@ownside/core/storage";
import {
  fieldsOf,
  isText,
  listOf,
  parseFields,
  parseValue,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Campaign } from "./account.js";
import { matchesAudience } from "./audience.js";
import { safeExpression } from "./expressions.js";

type Area = Parameters<typeof readStorage>[0];
const lasting: Area = "localStorage";
const shared = "ada-functional-storage";

const withoutSlash = (url: string) => url.replace(/\/$/u, "");
const address = (url: string) =>
  withoutSlash(url.trim().replace(/^https?:\/\/(?:www\.)?/u, ""));

/** An asterisk stands for any text. */
const matchesPattern = (text: string, pattern: string) => {
  const [first = "", ...rest] = pattern.split("*");
  if (rest.length === 0) {
    return text === pattern;
  }
  const last = rest.pop() ?? "";
  if (!text.startsWith(first)) {
    return false;
  }
  let position = first.length;
  for (const part of rest) {
    const found = text.indexOf(part, position);
    if (found === -1) {
      return false;
    }
    position = found + part.length;
  }
  return text.length - last.length >= position && text.endsWith(last);
};
const isPage = (url: string, wanted: string) => {
  const pattern = address(wanted);
  const page = address(url);
  if (pattern.includes("?")) {
    return false;
  }
  return (
    matchesPattern(page, pattern) ||
    (pattern.endsWith("/*") && matchesPattern(page, pattern.slice(0, -2)))
  );
};

const expressions = new Map<string, RegExp | undefined>();
const expressionOf = (pattern: string) => {
  if (!expressions.has(pattern)) {
    const expression = safeExpression(pattern);
    if (!expression) {
      console.warn("[Ada] A page rule of a campaign cannot be used.");
    }
    expressions.set(pattern, expression);
  }
  return expressions.get(pattern);
};

export const matchesUrl = (
  { type, value }: Campaign["urls"][number],
  url: string
) => {
  const [page = ""] = url.split("?");
  switch (type) {
    case "contains": {
      return url.includes(value);
    }
    case "ends-with": {
      return page.endsWith(value) || withoutSlash(page).endsWith(value);
    }
    case "equals": {
      return isPage(page, value);
    }
    case "regex": {
      return expressionOf(value)?.test(url) ?? false;
    }
    default: {
      return false;
    }
  }
};

export const matchesPath = (paths: readonly string[], path: string) =>
  paths.length === 0 ||
  paths.some((item) =>
    item.endsWith("*") ? path.startsWith(item.slice(0, -1)) : path === item
  );

const isScheduled = ({ end, start }: Campaign) => {
  const now = Date.now();
  return !(start && now < Date.parse(start)) && !(end && now > Date.parse(end));
};

const split = (text: string) =>
  text
    .split(",")
    .map((key) => key.trim())
    .filter(Boolean);
const rank = ({ order }: Campaign) => order ?? Number.MAX_VALUE;

/** Remember campaigns under the names that Ada's own script uses. */
const createMemory = (
  handle: string,
  area: Area,
  prefix: string,
  field: string
) => {
  const name = `${prefix}_${handle}`;
  const read = () => {
    const own = listOf(parseValue(readStorage(area, name))).filter((key) =>
      isText(key)
    );
    const older = fieldsOf(parseFields(readStorage(area, shared))?.[handle]);
    return new Set([...own, ...split(textOf(older[field]) ?? "")]);
  };
  const write = (keys: ReadonlySet<string>) => {
    writeStorage(area, name, JSON.stringify([...keys]));
    const all = parseFields(readStorage(area, shared)) ?? {};
    writeStorage(
      area,
      shared,
      JSON.stringify({
        ...all,
        [handle]: { ...fieldsOf(all[handle]), [field]: [...keys].join(",") },
      })
    );
  };
  return {
    add: (key: string) => write(read().add(key)),
    has: (key: string) => read().has(key),
    remove(keys: readonly string[]) {
      const left = read();
      for (const key of keys) {
        left.delete(key);
      }
      write(left);
    },
  };
};

/** Choose the campaign for a page, and remember what the visitor has seen. */
export const createCampaigns = (
  handle: string,
  campaigns: readonly Campaign[]
) => {
  const field = "proactive_conversations_shown";
  const memory = {
    ranked: createMemory(handle, lasting, "ada_proactive_ranked_seen", field),
    session: createMemory(
      handle,
      "sessionStorage",
      "ada_proactive_seen",
      field
    ),
    user: createMemory(
      handle,
      lasting,
      "ada_proactive_seen_user",
      `${field}_user`
    ),
  };
  const isSeen = ({ frequency, key }: Campaign) =>
    (frequency === "session" && memory.session.has(key)) ||
    (frequency === "user" && memory.user.has(key));

  return {
    find: (key: string) => campaigns.find((campaign) => campaign.key === key),
    match(url: string, attributes: Fields) {
      const found = campaigns.filter(
        (campaign) =>
          !campaign.template &&
          campaign.active &&
          isScheduled(campaign) &&
          campaign.urls.some((condition) => matchesUrl(condition, url)) &&
          (!campaign.audience ||
            matchesAudience(campaign.audience, attributes)) &&
          !isSeen(campaign)
      );
      if (found.every(({ order }) => order === undefined)) {
        const targeted = found.filter(({ audience }) => audience);
        return (targeted.length > 0 ? targeted : found).at(-1);
      }
      let unseen = found.filter(({ key }) => !memory.ranked.has(key));
      if (unseen.length === 0) {
        memory.ranked.remove(found.map(({ key }) => key));
        unseen = found;
      }
      return unseen.toSorted((left, right) => rank(left) - rank(right))[0];
    },
    remember({ frequency, key }: Campaign) {
      if (frequency === "user") {
        memory.user.add(key);
      } else if (frequency === "session") {
        memory.session.add(key);
      }
      memory.ranked.add(key);
    },
  };
};
