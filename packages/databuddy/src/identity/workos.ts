import { textOf } from "@ownside/core/values";

import { isPaused, unavailable, whenVisible } from "./source.js";
import type {
  ApplyUser,
  IdentifiedUser,
  IdentityHost,
  IdentitySource,
} from "./source.js";

export interface WorkOSUser {
  email?: string | null;
  firstName?: string | null;
  id?: string;
  lastName?: string | null;
}
/** Return null when nobody is signed in, and undefined while that is not known. */
export type GetWorkOSUser = () => WorkOSUser | null | undefined;

const clean = (text: string | null | undefined) =>
  textOf(text)?.trim() || undefined;
const readUser = (
  user: WorkOSUser | null | undefined
): IdentifiedUser | null | undefined => {
  if (user === undefined) {
    return undefined;
  }
  const id = clean(user?.id);
  return id
    ? {
        email: clean(user?.email),
        id,
        name:
          [clean(user?.firstName), clean(user?.lastName)]
            .filter(Boolean)
            .join(" ") || undefined,
      }
    : null;
};

export const workosIdentity = (
  signal: AbortSignal,
  host: IdentityHost,
  apply: ApplyUser,
  getUser: GetWorkOSUser | undefined
): IdentitySource => {
  if (!getUser) {
    host.warn(
      "To identify WorkOS users, pass getWorkOSUser: () => authkit.getUser()."
    );
    return unavailable;
  }
  let hasFailed = false;
  const check = () => {
    if (isPaused(host)) {
      return;
    }
    let user: IdentifiedUser | null | undefined;
    try {
      user = readUser(getUser());
      hasFailed = false;
    } catch {
      if (!hasFailed) {
        hasFailed = true;
        host.warn("Could not read the WorkOS user. Check getWorkOSUser.");
      }
    }
    apply(user);
  };
  whenVisible(signal, check);
  return { check };
};
