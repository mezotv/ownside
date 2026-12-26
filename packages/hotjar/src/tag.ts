import { every } from "@ownside/core/client";
import { request } from "@ownside/core/request";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { isFields, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Tracker } from "./analytics.js";
import { createAttributes } from "./attributes.js";
import { cookiesWork, createIdList, siteDomain } from "./cookies.js";
import { watchErrors } from "./errors.js";
import { createClock } from "./events.js";
import { checkInstallation } from "./installation.js";
import { createIntegrations } from "./integrations.js";
import { names } from "./names.js";
import { showNotice } from "./notification.js";
import { createPrivacy } from "./privacy.js";
import { createRecorder } from "./recorder.js";
import { watchRetaker } from "./retaker.js";
import { createSessions, createViewport, createVisitor } from "./session.js";
import type { Site } from "./settings.js";
import { createSignals } from "./signals.js";
import { createStream } from "./stream.js";
import type { SurveyContext } from "./surveys/context.js";
import { createLabels } from "./surveys/labels.js";
import type { LabelOptions } from "./surveys/labels.js";
import { createResponses } from "./surveys/responses.js";
import { createSurveys } from "./surveys/runner.js";
import { joinsTest } from "./surveys/test-state.js";
import { createUserTest } from "./surveys/user-test.js";
import { matchUrl } from "./targeting.js";

const pollInterval = 199;
const countedShare = 0.25;

export interface HotjarHosts {
  /** Survey answers. */
  answers: string;
  /** Requests about the installation and about consent in surveys. */
  api: string;
  content: string;
  events: string;
  /** Pictures in surveys. */
  images: string;
  /** Counts how often surveys appear. */
  impressions: string;
  /** Page scripts receive addresses of survey results on this host. */
  insights: string;
  socket: string;
  /** Surveys that run on a page of their own. */
  surveys: string;
  viewCounter: string;
}
export const defaultHosts: HotjarHosts = {
  answers: "ask.hotjar.io",
  api: "in.hotjar.com",
  content: "content.hotjar.io",
  events: "events.hotjar.io",
  images: "survey-images.hotjar.com",
  impressions: "surveystats.hotjar.io",
  insights: "insights.hotjar.com",
  socket: "ws.hotjar.com",
  surveys: "surveys.hotjar.com",
  viewCounter: "vc.hotjar.io",
};

export type HotjarCommand =
  | [name: "event" | "trigger", event: string]
  | [name: "gaSetTracker", tracker: Tracker]
  | [name: "identify", user: string | number | null, attributes: Fields]
  | [name: "identify", attributes: Fields]
  | [name: "ready", ...tasks: (() => void)[]]
  | [name: "session_event", event?: Value]
  | [name: "stateChange", url?: string | undefined]
  | [name: "tagRecording", tags: string[]]
  | [name: "vpv", url?: string];
/** Visitors who send Do Not Track can still see surveys. */
const allowedAfterOptOut = new Set<HotjarCommand[0]>([
  "ready",
  "session_event",
  "stateChange",
  "trigger",
]);

const optsOut = () => {
  const host: Window & { doNotTrack?: string | null } = window;
  return navigator.doNotTrack === "1" || host.doNotTrack === "1";
};
const storageWorks = (area: "localStorage" | "sessionStorage") => {
  const key = "_hjStorageTest";
  const works = writeStorage(area, key, "1") && readStorage(area, key) === "1";
  writeStorage(area, key, null);
  return works;
};
const canRun = () =>
  !navigator.userAgent.includes("Hotjar") &&
  cookiesWork() &&
  storageWorks("localStorage") &&
  storageWorks("sessionStorage");

const absoluteUrl = (path: string) =>
  path.startsWith("http")
    ? path
    : `${location.origin}${path.startsWith("/") ? "" : "/"}${path}`;
const readUser = (user: Value) =>
  user === null ||
  user === undefined ||
  user === "" ||
  user === false ||
  user === "null" ||
  user === "undefined"
    ? null
    : String(user);

export interface TagOptions {
  hosts: HotjarHosts;
  /** Replacements for the texts of surveys, by language. */
  labels?: LabelOptions | undefined;
  /** Site IDs of other Hotjar tags that ran on this page. */
  others: readonly number[];
  /** Queue a command like the page does. */
  perform: (command: HotjarCommand) => void;
  site: Site;
  version: number;
}

/** Run Hotjar on a page that has finished parsing. */
export const startTag = (
  signal: AbortSignal,
  { hosts, labels, others, perform: queue, site, version }: TagOptions
) => {
  const installation = {
    api: `https://${hosts.api}/api/v1`,
    others,
    site,
    version,
  };
  if (!canRun()) {
    checkInstallation(signal, installation);
    return;
  }
  const parameters = new URLSearchParams(location.search);
  const optOut = optsOut();
  const domain = siteDomain(location.hostname);
  const now = createClock();
  const signals = createSignals();
  const sessions = createSessions(site, domain, signal);
  const visitor = createVisitor(site.siteId, domain);
  const viewportId = createViewport(signal);
  const attributes = createAttributes(site, signals);
  let currentUrl = "";
  const privacy = createPrivacy(site, () =>
    matchUrl(site.suppressPages, currentUrl)
  );
  const stream = createStream(signal, {
    endSession: parameters.get("hjEndSignal") === "1",
    hosts: { events: `https://${hosts.events}`, socket: hosts.socket },
    onReturn: () => signals.signal("session-return"),
    sessions,
    site,
    viewportId,
    visitorId: () => visitor.id,
  });
  const recorder = createRecorder(signal, {
    attributes,
    contentHost: hosts.content,
    now,
    privacy,
    sessions,
    signals,
    site,
    stream,
    visitorId: visitor.id,
  });

  let sessionEvent: Value;
  const responses = createResponses(
    signal,
    `https://${hosts.api}/api/v1/sites/${site.siteId}`,
    visitor.id
  );
  const surveyContext: SurveyContext = {
    attributes,
    done: createIdList(names.done, domain),
    hosts,
    labels: createLabels(labels),
    minimized: createIdList(names.minimized, domain),
    privacy,
    responses,
    sessionEvent: () => sessionEvent,
    sessions,
    signal,
    signals,
    site,
    takeAttributes: recorder.takeAttributes,
    visitorId: visitor.id,
  };
  const surveys = createSurveys(surveyContext);
  const userTest = createUserTest(surveyContext);

  const tag = (tags: readonly Value[]) => recorder.tag(privacy.safeTags(tags));
  const event = (name: string) => {
    if (!optOut) {
      if (name) {
        signals.signal(`trigger:${name}`);
      }
      tag([name]);
    }
  };
  const identify = (user: string | null, values: Fields) => {
    if (!optOut) {
      attributes.set(user, values);
      recorder.sendAttributes();
    }
  };
  const integrations = createIntegrations(signal, site, {
    event: (name) => queue(["event", name]),
    identify: (values) => queue(["identify", null, values]),
    signals,
    visitorId: visitor.id,
  });

  /** Hotjar bills a sample of the sessions. */
  const countSession = () => {
    if (sessions.current?.counted !== undefined) {
      return;
    }
    const chance = Math.random();
    const counted = chance <= countedShare;
    if (counted) {
      void request({
        method: "GET",
        signal,
        url: `https://${hosts.viewCounter}/sessions/${site.siteId}?s=${countedShare}&r=${chance}`,
      });
    }
    sessions.update({ counted });
  };
  const runPage = (url: string, resumed: boolean) => {
    currentUrl = url;
    if (resumed) {
      attributes.forget();
      recorder.reset();
    }
    sessions.register(resumed);
    if (!optOut) {
      const recorded = sessions.current?.inSample === true;
      if (recorded) {
        recorder.trackPage(url);
      }
      countSession();
      integrations.run();
      if (recorded) {
        recorder.start(url);
      }
    }
    // Participants of a user test only see the test.
    if (joinsTest()) {
      userTest.run();
    } else {
      surveys.run(url);
    }
  };
  const followUrl = () => {
    if (site.listenMode === "manual") {
      return;
    }
    const withFragment = site.listenMode === "automatic_with_fragments";
    every(signal, pollInterval, () => {
      const [address = ""] = location.href.split("#");
      const [known] = currentUrl.split("#");
      if (withFragment ? currentUrl !== location.href : known !== address) {
        runPage(withFragment ? location.href : address, false);
      }
    });
  };

  watchRetaker(signal, hosts.insights, privacy);
  followUrl();
  signals.listen("session-return", () => runPage(location.href, true));
  runPage(location.href, false);
  if (!optOut && site.captureConsole && sessions.current?.inSample) {
    watchErrors(signal, now, privacy, stream);
  }
  if (!visitor.existing) {
    sessions.update({ firstSeen: true });
  }
  stream.accept();
  checkInstallation(signal, installation);

  const actions = {
    event,
    gaSetTracker: (tracker: Tracker) => integrations.setTracker(tracker),
    identify(first: Value, second: Value) {
      if (isFields(second)) {
        identify(readUser(first), second);
      } else if (isFields(first)) {
        identify(null, first);
      }
    },
    stateChange(path: string | undefined) {
      const url = path ? absoluteUrl(path) : location.href;
      if (url !== currentUrl) {
        runPage(url, false);
      }
    },
    tagRecording: (tags: Value) => tag(listOf(tags)),
    trigger(name: string) {
      if (name) {
        signals.signal(`trigger:${name}`);
      }
    },
  };
  const perform = (command: HotjarCommand) => {
    if (optOut && !allowedAfterOptOut.has(command[0])) {
      return;
    }
    switch (command[0]) {
      case "event": {
        actions.event(command[1]);
        break;
      }
      case "gaSetTracker": {
        actions.gaSetTracker(command[1]);
        break;
      }
      case "identify": {
        actions.identify(command[1], command[2]);
        break;
      }
      case "ready": {
        const [, ...tasks] = command;
        for (const task of tasks) {
          task();
        }
        break;
      }
      case "stateChange": {
        actions.stateChange(command[1]);
        break;
      }
      case "tagRecording": {
        actions.tagRecording(command[1]);
        break;
      }
      case "trigger": {
        actions.trigger(command[1]);
        break;
      }
      case "session_event": {
        // Survey answers carry this value. Recordings do not.
        [, sessionEvent] = command;
        break;
      }
      // Hotjar accepts vpv but does nothing with it.
      default:
    }
  };
  return {
    /** Show that recording works, as ?hjIncludeInSample=1 asks. */
    announce() {
      if (parameters.get("hjIncludeInSample") === "1") {
        showNotice(signal, {
          message: "Hotjar tracking is active for your session.",
          status: "good",
          title: "Hotjar tracking active.",
        });
      }
    },
    async flush() {
      stream.flush();
      await Promise.all([stream.settled(), responses.settled()]);
    },
    get inSample() {
      return sessions.current?.inSample;
    },
    perform,
  };
};
export type HotjarTag = NonNullable<ReturnType<typeof startTag>>;
