export interface IdentifiedUser {
  email?: string | undefined;
  /** When the session ends, in ms since 1970. */
  expiresAt?: number | undefined;
  id: string;
  name?: string | undefined;
}
/** The tracker as seen by an identity source. */
export interface IdentityHost {
  /**
   * Compare a user with the current visitor. Null means signed out, and undefined
   * means not known yet. The result tells whether to identify this user.
   */
  confirm: (id?: string | null) => boolean;
  identify: (
    id: string,
    traits: { email?: string; name?: string }
  ) => Promise<boolean>;
  isPaused: () => boolean;
  profileId: () => string | null;
  warn: (message: string) => void;
}
export interface IdentitySource {
  /** Look for a change just before the identity is used. */
  beforeUse?: () => void;
  /** Read the current user. */
  check: () => void;
  /** Settles after the answer to the latest check has been applied. */
  settled?: () => Promise<void>;
}
export type ApplyUser = (user?: IdentifiedUser | null) => void;

/** Stop using an earlier answer while the visitor may not be tracked. */
export const isPaused = (host: IdentityHost) => {
  const paused = host.isPaused();
  if (paused) {
    host.confirm();
  }
  return paused;
};

/** Identify a user once, and again when their details change. */
export const createApply = (host: IdentityHost): ApplyUser => {
  let applied: string | undefined;
  let round = 0;
  const identify = async (user: IdentifiedUser, details: string) => {
    round += 1;
    const turn = round;
    applied = undefined;
    const isRecorded = await host.identify(user.id, {
      ...(user.email && { email: user.email }),
      ...(user.name && { name: user.name }),
    });
    if (isRecorded && turn === round && host.profileId() === user.id) {
      applied = details;
    }
  };
  return (user) => {
    if (isPaused(host)) {
      return;
    }
    if (!host.confirm(user ? user.id : user) || !user) {
      round += 1;
      if (user !== undefined) {
        applied = undefined;
      }
      return;
    }
    const details = JSON.stringify([user.id, user.email, user.name]);
    if (host.profileId() !== user.id || applied !== details) {
      identify(user, details);
    }
  };
};

/** For a provider that cannot be read. */
export const unavailable: IdentitySource = {
  check() {
    // There is nothing to read.
  },
};

export const whenVisible = (signal: AbortSignal, check: () => void) => {
  document.addEventListener(
    "visibilitychange",
    () => {
      if (document.visibilityState === "visible") {
        check();
      }
    },
    { signal }
  );
};
