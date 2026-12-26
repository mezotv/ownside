import { randomId } from "@ownside/core/crypto";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { parseFields, textOf } from "@ownside/core/values";

import {
  arrayOf,
  isBoolean,
  isItems,
  isNumeric,
  isString,
  itemsOf,
  member,
  numericOf,
  stringOf,
} from "./items.js";
import type { Item, Items } from "./items.js";
import type { Session } from "./session.js";
import type { Sink } from "./sink.js";

const anonymousKey = "_lr_id_";
const longestValue = 1024;
const longestTrait = 128;
const mostCalls = 10;
const ownFields = new Set(["email", "name", "userID"]);

export interface UserTraits {
  readonly [trait: string]: boolean | number | string | null | undefined;
  readonly email?: string | undefined;
  readonly name?: string | undefined;
}
export interface GuideIdentity {
  appID: string;
  scope: "anonymous" | "identified";
  userKey: string;
}
interface KnownUser {
  email?: string | undefined;
  isAnonymous: boolean;
  isUpdate: boolean;
  name?: string | undefined;
  traits: Record<string, string>;
  unseenUser?: boolean;
  userID: string;
}
interface SeenUser {
  isAnonymous?: boolean | undefined;
  seqID: number;
  userID: string;
}

const readUser = (stored: Item): KnownUser | undefined => {
  const userID = stringOf(member(stored, "userID"));
  if (userID === undefined) {
    return;
  }
  const traits = Object.entries(itemsOf(member(stored, "traits")));
  return {
    email: stringOf(member(stored, "email")),
    isAnonymous: member(stored, "isAnonymous") === true,
    isUpdate: true,
    name: stringOf(member(stored, "name")),
    traits: Object.fromEntries(
      traits.map(([name, value]) => [name, String(value)])
    ),
    unseenUser: true,
    userID,
  };
};
const readSeen = (stored: Item): SeenUser[] =>
  arrayOf(stored).flatMap((entry) => {
    const { isAnonymous, seqID, userID } = itemsOf(entry);
    return isString(userID) && isNumeric(seqID)
      ? [
          {
            isAnonymous: isBoolean(isAnonymous) ? isAnonymous : undefined,
            seqID,
            userID,
          },
        ]
      : [];
  });
const tooLong = (name: string) =>
  `${name} too large (max ${longestValue} characters)`;

interface IdentityOptions {
  appID: string;
  onChange: (identity: GuideIdentity) => void;
  session: Session;
  sink: Sink;
}
/** Remember who uses the page, and which uploads must carry that user. */
export const createIdentity = ({
  appID,
  onChange,
  session,
  sink,
}: IdentityOptions) => {
  const { info, status } = session;
  let calls = 0;
  let known: KnownUser | undefined;
  let seen: SeenUser[] = [];
  const anonymousID = () => {
    if (known?.isAnonymous) {
      return known.userID;
    }
    const stored = textOf(
      parseFields(readStorage("localStorage", anonymousKey))?.userID
    );
    if (stored) {
      return stored;
    }
    const userID = randomId();
    writeStorage("localStorage", anonymousKey, JSON.stringify({ userID }));
    return userID;
  };
  const describe = ({ unseenUser: _unseen, ...user }: KnownUser): Items => ({
    ...user,
  });
  const see = ({ isAnonymous, userID }: KnownUser) => {
    seen.push({ isAnonymous, seqID: info.seqID, userID });
  };
  const readTraits = (traits: Items) => {
    const accepted: Record<string, string> = {};
    for (const [name, value] of Object.entries(traits)) {
      const isUsable = isBoolean(value) || isNumeric(value) || isString(value);
      if (ownFields.has(name) || !isUsable) {
        continue;
      }
      const text = String(value);
      const problems = [
        ...(new TextEncoder().encode(name).length > longestTrait
          ? ["user trait key too large"]
          : []),
        ...(text.length > longestValue ? [tooLong("user trait value")] : []),
      ];
      for (const problem of problems) {
        sink.log("warn", `LogRocket identify(): ignoring ${problem}`);
      }
      if (problems.length === 0) {
        accepted[name] = text;
      }
    }
    return accepted;
  };
  /** The arguments can be an ID with traits, or one object that holds both. */
  const readArguments = (first: Item, second: Item) => {
    const isMerged =
      (second === undefined || second === null) && isItems(first);
    const traits = isMerged ? first : itemsOf(second);
    const given = isMerged ? traits.userID : first;
    if (isMerged && (given === undefined || given === null) && known?.userID) {
      return { ...known, given: known.userID, hasTraits: true, traits };
    }
    const hasTraits = isMerged || isItems(second);
    return { given, hasTraits, isAnonymous: false, traits };
  };
  return {
    /** Fields for the server. A new session repeats the user that is known. */
    announce() {
      const user = known;
      if (!user) {
        return false;
      }
      sink.add("Identify", () => {
        if (user.unseenUser) {
          see(user);
        }
        return describe(user);
      });
      return true;
    },
    get current() {
      return known;
    },
    forgetSeen() {
      seen = [];
    },
    guideIdentity: (): GuideIdentity => ({
      appID,
      scope: known && !known.isAnonymous ? "identified" : "anonymous",
      userKey: known?.userID ?? anonymousID(),
    }),
    identify(first?: Item, second?: Item) {
      calls += 1;
      if (calls > mostCalls) {
        return;
      }
      if (calls === mostCalls) {
        sink.log(
          "warn",
          "LogRocket: identify() ran 10 times on this page. Later calls have no effect."
        );
      }
      const { given, hasTraits, traits, ...found } = readArguments(
        first,
        second
      );
      let { isAnonymous } = found;
      if (!given && hasTraits && (traits.name || traits.email)) {
        const field = traits.name ? "name" : "email";
        sink.log(
          "warn",
          `LogRocket: identify() needs a user ID next to the ${field}.`
        );
        return;
      }
      isAnonymous ||= !given;
      const id = given || anonymousID();
      if (!isString(id) && !isNumeric(id)) {
        throw new Error("LogRocket: must pass a valid user id to identify().");
      }
      const userID = String(id);
      const email = stringOf(traits.email);
      const name = stringOf(traits.name);
      const values = { email, name, userID };
      const problem = (["userID", "name", "email"] as const).find(
        (field) => (values[field]?.length ?? 0) > longestValue
      );
      if (problem) {
        sink.log("error", `LogRocket identify(): ${tooLong(problem)}`);
        return;
      }
      const user: KnownUser = {
        email,
        isAnonymous,
        isUpdate: seen.at(-1)?.userID === userID,
        name,
        traits: readTraits(traits),
        userID,
      };
      sink.add("Identify", () => {
        const isRecorded =
          session.current() || info.lookbackEnabled || !status.didSetupFilters;
        if (isRecorded) {
          see(user);
        } else {
          user.unseenUser = true;
        }
        known = user;
        return describe(user);
      });
      info.userID = userID;
      info.isAnonymous = isAnonymous;
      onChange({
        appID,
        scope: isAnonymous ? "anonymous" : "identified",
        userKey: userID,
      });
    },
    /** Who the events of the next upload belong to. */
    params() {
      const delivered = seen.filter(({ seqID }) => seqID < info.sentSeqID);
      const index = Math.max(0, delivered.length - 1);
      const user = seen[index];
      if (!user) {
        return {};
      }
      const { isAnonymous, userID } = user;
      return {
        // Users before this one are no longer needed.
        settle() {
          seen = seen.slice(index);
        },
        user: {
          ...(isAnonymous !== undefined && { is: isAnonymous ? 1 : 2 }),
          u: userID,
        },
      };
    },
    reset(isForgotten: boolean) {
      calls = 0;
      seen = [];
      if (isForgotten) {
        known = undefined;
      } else if (known) {
        known = { ...known, isUpdate: false, unseenUser: true };
      }
    },
    /** Continue with the user of the previous page. */
    restore(stored: { seenUsers: Item; user: Item }) {
      seen = readSeen(stored.seenUsers).filter(
        ({ seqID }) => seqID < (numericOf(info.seqID) ?? 0)
      );
      known = readUser(stored.user) ?? known;
    },
    get seen(): readonly SeenUser[] {
      return seen;
    },
  };
};
export type Identity = ReturnType<typeof createIdentity>;
