import { tryBeacon } from "@ownside/core/transport";
import { fieldsOf, isFlag, parseValue } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { ConsentKeeper } from "./consent.js";
import {
  build,
  cleanEndpoint,
  formRoutes,
  patience,
  scriptOrigin,
  visitRoutes,
} from "./protocol.js";

/** Which of Default's two scripts the requests stand for. */
export type Distribution = "index" | "sdk";
type FormRoute = (typeof formRoutes)[keyof typeof formRoutes];
type Route = FormRoute | (typeof visitRoutes)[keyof typeof visitRoutes];

/** Where requests go, and for which account. */
export interface Account {
  endpoint: string;
  formsEndpoint: string | undefined;
  publicKey: string;
}
interface WireOptions extends Account {
  consent: ConsentKeeper;
  distribution: Distribution;
  /** False if consent forbids all requests. */
  isOpen: () => boolean;
  signal: AbortSignal;
}
interface AskOptions {
  /** Ask even on pages where the account collects nothing. */
  explicit?: boolean;
  keepalive?: boolean;
  signal?: AbortSignal;
}
export interface Answer {
  body: Value;
  /** The HTTP status, or 0 if no answer arrived. */
  status: number;
}
export interface Submitted {
  body: Fields | null;
  elapsedMs: number;
  isRefused: boolean;
  requestId: string | undefined;
  serverTiming: string | undefined;
  status: number;
}
const formPaths: string[] = Object.values(formRoutes);
const plain = "text/plain";
const longestKeepalive = 65_536;
const isGood = (status: number) => status >= 200 && status < 300;

const readBody = async (response: Response): Promise<Value> => {
  try {
    return parseValue(await response.text());
  } catch {
    return undefined;
  }
};

/** A submission's answer always says whether it succeeded. */
const parseAnswer = (body: Value) => {
  const fields = fieldsOf(body);
  return isFlag(fields.success) ? fields : null;
};

const isForm = (path: string) => formPaths.includes(path);
const post = (url: string, body: string) => {
  if (tryBeacon(url, new Blob([body], { type: plain }))) {
    return;
  }
  const deliver = async () => {
    try {
      await fetch(url, {
        body,
        headers: { "Content-Type": plain },
        keepalive: true,
        method: "POST",
      });
    } catch {
      // Nothing waits for these requests.
    }
  };
  void deliver();
};

/** Send requests in the formats of Default's script. */
export const createWire = ({
  consent,
  distribution,
  endpoint,
  formsEndpoint,
  isOpen,
  publicKey: firstKey,
  signal: lifetime,
}: WireOptions) => {
  let main = "";
  let forms = "";
  let publicKey = "";
  const configure = (next: Account) => {
    ({ publicKey } = next);
    main = cleanEndpoint(next.endpoint) ?? next.endpoint;
    forms = cleanEndpoint(next.formsEndpoint) ?? main;
  };
  configure({ endpoint, formsEndpoint, publicKey: firstKey });
  /** Requests while the Forms SDK starts do not name it yet. */
  let hasStarted = distribution === "index";
  let isCapturing = true;
  let waited: number | undefined;
  let hasReportedHost = false;
  let canRepeat = false;
  let reportPath: string | undefined;

  const bearer = () => ({
    Authorization: `Bearer ${publicKey}`,
    "Content-Type": "application/json",
  });
  const address = (path: Route) => `${isForm(path) ? forms : main}${path}`;
  const stamps = (path: Route) => ({
    co_loaded: hasStarted ? [distribution] : undefined,
    form_capture_owner: distribution === "index" ? distribution : undefined,
    key_wait_ms: waited,
    script_origin: scriptOrigin,
    sdk_build_sha: build,
    sdk_distribution: distribution,
    ...(path === formRoutes.submission && {
      ...consent.fields,
      analyticsConsent: consent.state.analytics,
      pixel_build_id: build,
    }),
  });
  /** Tell the main endpoint once that a separate host for forms is unreachable. */
  const hostFailed = (path: Route) => {
    if (
      isForm(path) &&
      forms !== main &&
      !hasReportedHost &&
      isOpen() &&
      document.visibilityState !== "hidden"
    ) {
      hasReportedHost = true;
      post(
        `${main}${visitRoutes.hostFailure}`,
        JSON.stringify({ path, publicKey })
      );
    }
  };
  const beacon = (path: Route, payload: Fields, { explicit = false } = {}) => {
    if (isOpen() && (explicit || isCapturing)) {
      post(
        address(path),
        JSON.stringify({ ...payload, ...stamps(path), pixel_build_id: build })
      );
    }
  };
  const ask = async (
    path: Route,
    payload: Fields,
    { explicit = false, keepalive = false, signal = lifetime }: AskOptions = {}
  ): Promise<Answer | null> => {
    if (!isOpen() || !(explicit || isCapturing)) {
      return null;
    }
    try {
      const response = await fetch(address(path), {
        body: JSON.stringify({ ...payload, ...stamps(path), publicKey }),
        headers: { "Content-Type": plain },
        keepalive,
        method: "POST",
        signal,
      });
      const { status } = response;
      const body = await readBody(response);
      if (path === formRoutes.knownForms && isGood(status)) {
        canRepeat = fieldsOf(body).submissionIdempotency === true;
      }
      return { body, status };
    } catch {
      if (!signal.aborted) {
        hostFailed(path);
      }
      return { body: undefined, status: 0 };
    }
  };

  const attempt = async (body: string, isPlain: boolean, signal: AbortSignal) =>
    await fetch(address(formRoutes.submission), {
      body,
      headers: isPlain
        ? { "Content-Type": "text/plain;charset=UTF-8" }
        : bearer(),
      keepalive: new Blob([body]).size <= longestKeepalive,
      method: "POST",
      signal,
    });
  const submit = async (
    payload: Fields,
    signal = AbortSignal.any([lifetime, AbortSignal.timeout(patience)])
  ): Promise<Submitted | null> => {
    if (!isOpen()) {
      return null;
    }
    const started = Date.now();
    const path = formRoutes.submission;
    const body = JSON.stringify({ ...payload, ...stamps(path), publicKey });
    try {
      let response = await attempt(body, true, signal);
      // Some hosts want the key in a header instead of the body.
      if (response.status === 401 || response.status === 415) {
        response = await attempt(body, false, signal);
      }
      const { headers, status } = response;
      const answer = await readBody(response);
      const isRefused = !isGood(status);
      const fields = parseAnswer(answer);
      return fields || isRefused
        ? {
            body: isRefused ? null : fields,
            elapsedMs: Math.max(0, Date.now() - started),
            isRefused,
            requestId: headers.get("x-vercel-id") || undefined,
            serverTiming: headers.get("server-timing") || undefined,
            status,
          }
        : null;
    } catch {
      if (!signal.aborted) {
        hostFailed(path);
      }
      return null;
    }
  };
  return {
    /** Reports about a form that the account allows on an excluded page. */
    allowReports() {
      reportPath = location.pathname;
    },
    ask,
    beacon,
    /** Whether Default recognizes a submission that it receives twice. */
    get canRepeat() {
      return canRepeat;
    },
    configure,
    get isCapturing() {
      return isCapturing;
    },
    set isCapturing(value) {
      isCapturing = value;
    },
    get publicKey() {
      return publicKey;
    },
    reject(reason: string) {
      beacon(formRoutes.reject, { publicKey, reason }, { explicit: true });
    },
    /** Report what happened after a submission. */
    report(path: Route, payload: Fields) {
      const explicit = reportPath === location.pathname;
      beacon(path, { ...payload, publicKey }, { explicit });
    },
    started() {
      hasStarted = true;
    },
    submit,
    /** Send a picture. Returns the HTTP status, or 0 if no answer arrived. */
    async upload(path: Route, payload: Fields) {
      if (!isOpen() || !isCapturing) {
        return 0;
      }
      try {
        const { status } = await fetch(address(path), {
          body: JSON.stringify({ ...payload, ...stamps(path), publicKey }),
          headers: bearer(),
          method: "POST",
          signal: lifetime,
        });
        return status;
      } catch {
        if (!lifetime.aborted) {
          hostFailed(path);
        }
        return 0;
      }
    },
    /** The page set its key late. Default measures how long that took. */
    get waited() {
      return waited;
    },
    set waited(value) {
      waited = value;
    },
  };
};
export type Wire = ReturnType<typeof createWire>;
export { isGood };
