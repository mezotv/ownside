import { hexId, seconds } from "./clock.js";
import type { User } from "./events.js";

export type SessionStatus =
  | "ok"
  | "exited"
  | "crashed"
  | "unhandled"
  | "abnormal";
export interface SessionUpdate {
  sid?: string;
  did?: string | number;
  init?: boolean;
  timestamp?: number;
  started?: number;
  duration?: number;
  status?: SessionStatus;
  release?: string;
  environment?: string;
  ipAddress?: string;
  userAgent?: string;
  errors?: number;
  user?: User | null;
  ignoreDuration?: boolean;
  abnormal_mechanism?: string;
}
export interface Session {
  sid: string;
  did?: string | number | undefined;
  init: boolean;
  timestamp: number;
  started: number;
  duration?: number | undefined;
  status: SessionStatus;
  release?: string;
  environment?: string;
  ipAddress?: string;
  userAgent?: string;
  errors: number;
  ignoreDuration: boolean;
  abnormal_mechanism?: string;
  toJSON: () => ReturnType<typeof serializeSession>;
}

const iso = (time: number) => new Date(time * 1000).toISOString();
const serializeSession = (session: Session) => ({
  abnormal_mechanism: session.abnormal_mechanism,
  attrs: {
    environment: session.environment,
    ip_address: session.ipAddress,
    release: session.release,
    user_agent: session.userAgent,
  },
  did: session.did === undefined ? undefined : String(session.did),
  duration: session.duration,
  errors: session.errors,
  init: session.init,
  sid: session.sid,
  started: iso(session.started),
  status: session.status,
  timestamp: iso(session.timestamp),
});

/** Values set once per session: the first known visitor wins. */
const identify = (session: Session, update: SessionUpdate) => {
  const { did, ipAddress, user, userAgent } = update;
  const address = user?.ip_address ?? ipAddress;
  if (!session.ipAddress && address) {
    session.ipAddress = address;
  }
  const visitor = did ?? user?.id ?? user?.email ?? user?.username;
  if (!session.did && visitor) {
    session.did = visitor;
  }
  if (!session.userAgent && userAgent) {
    session.userAgent = userAgent;
  }
};

export const updateSession = (session: Session, update: SessionUpdate = {}) => {
  identify(session, update);
  session.timestamp = update.timestamp ?? seconds();
  session.ignoreDuration ||= update.ignoreDuration ?? false;
  session.init = update.init ?? session.init;
  session.started = update.started ?? session.started;
  session.errors = update.errors ?? session.errors;
  session.status = update.status ?? session.status;
  if (update.sid) {
    session.sid = update.sid.length === 32 ? update.sid : hexId();
  }
  if (update.release) {
    session.release = update.release;
  }
  if (update.environment) {
    session.environment = update.environment;
  }
  if (update.abnormal_mechanism) {
    session.abnormal_mechanism = update.abnormal_mechanism;
  }
  session.duration = session.ignoreDuration
    ? undefined
    : (update.duration ?? Math.max(0, session.timestamp - session.started));
};

export const createSession = (update: SessionUpdate = {}): Session => {
  const now = seconds();
  const session: Session = {
    duration: 0,
    errors: 0,
    ignoreDuration: false,
    init: true,
    sid: hexId(),
    started: now,
    status: "ok",
    timestamp: now,
    toJSON: () => serializeSession(session),
  };
  updateSession(session, update);
  return session;
};

export const closeSession = (session: Session) =>
  updateSession(session, session.status === "ok" ? { status: "exited" } : {});
