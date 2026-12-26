import type { Logger } from "./logger.js";
import { fieldsOf, isFlag, isNumber } from "./values.js";
import type { Fields, Value } from "./values.js";

const context = "UserSessionManager::";
const defaultTimeout = 1_800_000;
const defaultCutOff = 43_200_000;
export interface CutOff extends Fields {
  duration?: number | undefined;
  enabled: boolean;
  expiresAt?: number | undefined;
}
export interface SessionInfo extends Fields {
  autoTrack?: boolean | undefined;
  cutOff?: CutOff | undefined;
  expiresAt?: number | undefined;
  id?: number | undefined;
  manualTrack?: boolean | undefined;
  sessionStart?: boolean | undefined;
  timeout?: number | undefined;
}

const isDuration = (value: Value): value is number =>
  isNumber(value) && Number.isInteger(value) && value >= 0;
const numberOf = (value: Value) => (isNumber(value) ? value : undefined);
const flagOf = (value: Value) => (isFlag(value) ? value : undefined);

export const parseSession = (value: Value): SessionInfo => {
  const raw = fieldsOf(value);
  const cutOff = fieldsOf(raw.cutOff);
  const parsed: SessionInfo = {
    autoTrack: flagOf(raw.autoTrack),
    cutOff: isFlag(cutOff.enabled)
      ? {
          duration: numberOf(cutOff.duration),
          enabled: cutOff.enabled,
          expiresAt: numberOf(cutOff.expiresAt),
        }
      : undefined,
    expiresAt: numberOf(raw.expiresAt),
    id: numberOf(raw.id),
    manualTrack: flagOf(raw.manualTrack),
    sessionStart: flagOf(raw.sessionStart),
    timeout: numberOf(raw.timeout),
  };
  return parsed;
};

const isCutOff = ({ cutOff }: SessionInfo) =>
  Boolean(cutOff?.enabled && cutOff.expiresAt && Date.now() > cutOff.expiresAt);
const isExpired = (session: SessionInfo) =>
  !session.expiresAt || Date.now() > session.expiresAt || isCutOff(session);

/** Extend the running session, or start another one after it expired. */
export const renewSession = (session: SessionInfo): SessionInfo => {
  const now = Date.now();
  const { cutOff, timeout = 0 } = session;
  const next: SessionInfo = isExpired(session)
    ? { autoTrack: true, expiresAt: now + timeout, id: now, timeout }
    : { ...session, expiresAt: now + timeout };
  if (cutOff) {
    const { duration, enabled } = cutOff;
    const running = isCutOff(session) ? undefined : cutOff.expiresAt;
    const start = isDuration(duration) ? now + duration : undefined;
    next.cutOff = {
      duration,
      enabled,
      expiresAt: enabled ? (running ?? start) : undefined,
    };
  }
  return next;
};

/** Mark the first event of a session. */
export const countEvent = (session: SessionInfo): SessionInfo => {
  if (!session.autoTrack && !session.manualTrack) {
    return session;
  }
  const current = session.autoTrack ? renewSession(session) : session;
  return current.sessionStart === false
    ? current
    : { ...current, sessionStart: current.sessionStart === undefined };
};

export const manualSession = (id: Value, logger: Logger): SessionInfo => {
  const valid = isDuration(id) && String(id).length >= 10;
  if (id !== undefined && !valid) {
    logger.warn(
      `${context} The provided session ID (${String(id)}) is either invalid, not a positive integer, or not at least "10" digits long. A new session ID will be auto-generated instead.`
    );
  }
  return { id: valid ? id : Date.now(), manualTrack: true };
};

export const currentId = (session: SessionInfo) =>
  (session.autoTrack && !isExpired(session)) || session.manualTrack
    ? (session.id ?? null)
    : null;

/** Continue the settings of the current session after a reset. */
export const restartSession = (session: SessionInfo): SessionInfo => {
  const { autoTrack, cutOff, manualTrack, timeout } = session;
  if (autoTrack) {
    return renewSession({
      timeout,
      ...(cutOff && {
        cutOff: { duration: cutOff.duration, enabled: cutOff.enabled },
      }),
    });
  }
  return manualTrack ? { id: Date.now(), manualTrack: true } : session;
};

const readCutOff = (
  options: Fields,
  timeout: number,
  logger: Logger
): { duration: number; enabled: boolean } | undefined => {
  const { duration, enabled } = fieldsOf(options.cutOff);
  if (enabled !== true) {
    return;
  }
  if (!isDuration(duration)) {
    logger.warn(
      `${context} The session cut off duration value "${String(duration)}" is not a number. The default cut off duration of ${defaultCutOff} ms will be used instead.`
    );
    return { duration: defaultCutOff, enabled };
  }
  if (duration < timeout) {
    logger.warn(
      `${context} The session cut off duration value "${duration}" ms is less than the session timeout value "${timeout}" ms. The cut off functionality will be disabled.`
    );
    return;
  }
  return { duration, enabled };
};

const readTimeout = (given: Value, logger: Logger) => {
  if (!isDuration(given)) {
    logger.warn(
      `${context} The session timeout value "${String(given)}" is not a number. The default timeout of ${defaultTimeout} ms will be used instead.`
    );
    return defaultTimeout;
  }
  if (given === 0) {
    logger.warn(
      `${context} The session timeout value is 0, which disables the automatic session tracking feature. If you want to enable session tracking, please provide a positive integer value for the timeout.`
    );
  } else if (given < 10_000) {
    logger.warn(
      `${context} The session timeout value ${given} ms is less than the recommended minimum of 10000 ms. Please consider increasing the timeout value to ensure optimal performance and reliability.`
    );
  }
  return given;
};

/** Apply the load options to the session that the visitor already has. */
export const resumeSession = (
  stored: SessionInfo,
  options: Fields,
  logger: Logger
): SessionInfo => {
  const { cutOff: running, expiresAt, id, manualTrack, sessionStart } = stored;
  const wanted = options.autoTrack !== false;
  const timeout = wanted ? readTimeout(options.timeout, logger) : undefined;
  const cutOff =
    timeout === undefined ? undefined : readCutOff(options, timeout, logger);
  const autoTrack = wanted && timeout !== 0 && manualTrack !== true;
  if (!autoTrack && manualTrack !== true) {
    return {};
  }
  const session: SessionInfo = {
    autoTrack,
    expiresAt,
    id,
    manualTrack,
    sessionStart,
    timeout,
    ...(cutOff && { cutOff: { ...cutOff, expiresAt: running?.expiresAt } }),
  };
  return autoTrack ? renewSession(session) : session;
};
