import type { PageRecorder } from "./browsing.js";
import type { CrispLabels } from "./labels.js";

/** Identifies the client build that the Crisp relay accepts. */
export interface CrispPlatform {
  name: string;
  signatureKey: string;
}

export interface CrispOptions {
  websiteId: string;
  /** Start only when this is not false. */
  consent?: boolean;
  /** Signs session, message and upload requests. Unsigned when omitted. */
  platform?: CrispPlatform;
  locale?: string;
  cookieDomain?: string;
  /** Lifetime of the session cookie in seconds. */
  cookieExpiry?: number;
  /** Keep one conversation for a signed-in visitor across devices. */
  tokenId?: string;
  /** Move an anonymous conversation into the token session. */
  sessionMerge?: boolean;
  /** Allow the session cookie in an embedded cross-origin page. */
  crossOriginCookies?: boolean;
  /** Ignore invalid commands instead of throwing. */
  safeMode?: boolean;
  /** Keep the chat open and hide the launcher. */
  lockMaximized?: boolean;
  /** Always use the whole window. */
  lockFullView?: boolean;
  disableFullView?: boolean;
  hideBranding?: boolean;
  /** Resume this session instead of the one in the cookie. */
  sessionId?: string;
  sessionToken?: string;
  /**
   * Let a `crisp_sid` parameter or a resume link of Crisp choose the session.
   * Anyone can write such a link, and it moves the visitor into the
   * conversation it names, so this is off unless you turn it on.
   */
  linkedSessions?: boolean;
  /** Mark the session as a test in the Crisp inbox. */
  tester?: boolean;
  /** STUN and TURN servers for calls. Defaults to the public STUN servers of Crisp. */
  iceServers?: RTCIceServer[];
  /**
   * Replaces the recorder for co-browsing, which records the page only after the
   * visitor accepts a request. Pass false to decline every request.
   */
  recorder?: PageRecorder | false;
  labels?: Partial<CrispLabels>;
  /** Runs before queued commands on every start. */
  onReady?: () => void;
}

const identifier = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu;

export const checkOptions = (options: CrispOptions) => {
  if (!identifier.test(options.websiteId)) {
    throw new TypeError("Crisp needs the website ID, which is a UUID");
  }
  return options;
};
