import { textOf } from "@ownside/core/values";

import { isPaused, whenVisible } from "./source.js";
import type {
  ApplyUser,
  IdentifiedUser,
  IdentityHost,
  IdentitySource,
} from "./source.js";

interface ClerkUser {
  fullName?: string | null;
  id?: string;
  primaryEmailAddress?: { emailAddress?: string } | null;
  username?: string | null;
}
interface ClerkResources {
  session?: {
    actor?: object | null;
    status?: string;
    user?: { id?: string } | null;
  } | null;
  user?: ClerkUser | null;
}
interface Clerk {
  addListener?: (
    listener: (resources: ClerkResources) => void
  ) => (() => void) | undefined;
}
interface ClerkPage extends Window {
  Clerk?: Clerk;
}

const interval = 500;
const attempts = 60;
const clean = (text: string | null | undefined) =>
  textOf(text)?.trim() || undefined;

const readUser = ({
  session,
  user,
}: ClerkResources): IdentifiedUser | null | undefined => {
  if (session?.status === "pending") {
    return undefined;
  }
  const isInactive = session && session.status !== "active";
  if (session === null || session?.actor || isInactive || user === null) {
    return null;
  }
  if (!session?.user || !user) {
    return undefined;
  }
  const id = clean(user.id);
  return id && session.user.id === id
    ? {
        email: clean(user.primaryEmailAddress?.emailAddress),
        id,
        name: clean(user.fullName) ?? clean(user.username),
      }
    : null;
};

/** Follow the user of the Clerk SDK on this page. */
export const clerkIdentity = (
  signal: AbortSignal,
  host: IdentityHost,
  apply: ApplyUser
): IdentitySource => {
  const page: ClerkPage = window;
  let clerk: Clerk | undefined;
  let count = 0;
  let current: IdentifiedUser | null | undefined;
  let stop: (() => void) | undefined;

  const detach = () => {
    const stopCurrent = stop;
    clerk = undefined;
    current = undefined;
    stop = undefined;
    try {
      stopCurrent?.();
    } catch {
      host.warn("Could not remove the Clerk listener.");
    }
  };
  const attach = () => {
    if (signal.aborted || isPaused(host)) {
      return;
    }
    const found = page.Clerk;
    if (stop && found === clerk) {
      apply(current);
      return;
    }
    detach();
    if (!found?.addListener) {
      return;
    }
    clerk = found;
    try {
      const unsubscribe = found.addListener((resources) => {
        if (signal.aborted || clerk !== found) {
          return;
        }
        if (isPaused(host)) {
          detach();
          return;
        }
        current = readUser(resources);
        apply(current);
      });
      stop = () => unsubscribe?.();
      if (signal.aborted || clerk !== found) {
        detach();
      }
    } catch {
      detach();
      host.warn(
        "Could not read the Clerk session. Check that Clerk has loaded."
      );
    }
  };
  const check = () => {
    attach();
    if (!stop) {
      apply();
    }
  };
  const timer = setInterval(() => {
    count += 1;
    if (!stop) {
      attach();
    }
    if (stop || count >= attempts) {
      clearInterval(timer);
    }
  }, interval);
  whenVisible(signal, check);
  signal.addEventListener("abort", () => {
    clearInterval(timer);
    detach();
  });
  return { check };
};
