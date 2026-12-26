import { isCallable } from "@ownside/core/callable";
import { every, exposeGlobal, later } from "@ownside/core/client";
import { fieldsOf, listOf, numberOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { addStyle, node } from "./dom.js";
import { follow, takeAll } from "./queues.js";
import { openSurveyFrame } from "./survey-frame.js";
import type { SendToSurvey } from "./survey-frame.js";
import { surveyNames, surveyStyle } from "./survey-look.js";

/** HubSpot's `hsFeedback` global. Its methods may be chained. */
export interface Surveys {
  checkIsLanguageValid: (language: string) => boolean;
  expand: () => Surveys;
  getSurveyConfig: () => Fields | null;
  hide: () => Surveys;
  /** Fetch the settings of a survey without showing it. */
  loadConfigOnly: (type: string, id: number | string) => Surveys;
  loadSurvey: (type: string, id: number | string) => Surveys;
  minimize: () => Surveys;
  /** Hears the settings that `loadConfigOnly` asked for. */
  onConfigLoaded: ((config: Fields) => void) | null;
  onSurveyLoad: ((config: Fields) => void) | null;
  /** Show the survey whose settings were loaded. */
  renderSurvey: () => Surveys;
  reset: () => Surveys;
  show: () => Surveys;
  /** Show the survey when the pointer leaves the page. */
  showOnMouseLeave: (isExpanded?: boolean) => Surveys;
  /** Show the survey once the visitor has seen half of the page. */
  showOnScroll: (isExpanded?: boolean) => Surveys;
  showSurvey: (config?: Fields) => Surveys;
}
type SurveyTask = (surveys: Surveys) => void;
export interface SurveyPage {
  disabledHsPopups?: string[];
  hsFeedback?: Surveys;
  hsFeedbackLoaded?: boolean;
  onHsFeedbackReady?: SurveyTask[];
}
export interface SurveyHost {
  /** Where HubSpot hosts the pages of surveys. */
  app: string;
  page: SurveyPage;
  portalId: string;
  region: string;
  track: (activity: { surveyId?: string; surveyType?: string }) => void;
  /** Run a task as soon as the visitor has an ID. */
  whenKnown: (task: (visitor: string) => void) => void;
}

const { expanded, leaving, marker, shown } = surveyNames;
const robots = /bot|python-requests|hubspot|phantomjs|bingpreview/iu;
/** HubSpot opens the page with these parameters to try a survey. */
const readTrial = () => {
  const [, afterHash] = location.hash.split("?");
  const query = new URLSearchParams(afterHash || location.search);
  return {
    id: query.get("hsWebSurveyTestId") ?? undefined,
    isOn: Boolean(query.get("hsWebSurveyPreview")),
  };
};
const widthOfPage = () => {
  try {
    return window.top?.innerWidth ?? window.innerWidth;
  } catch {
    // The page is itself in a frame from another site.
    return window.innerWidth;
  }
};
const facts = () => ({
  pageTitle: document.title,
  pageUrl: location.href,
  windowWidth: widthOfPage(),
});
const isSamePath = (first: string, second: string) =>
  new URL(first).pathname === new URL(second).pathname;
/**
 * Tell a watcher when the page changes its address. HubSpot looks once a second
 * for all watchers together, so each change reaches only the first that joined.
 * The first look only notes the address.
 */
const addressWatch = (signal: AbortSignal) => {
  let last: string | undefined;
  let isWatched = false;
  return (task: (address: string) => void) => {
    if (isWatched) {
      return;
    }
    isWatched = true;
    every(signal, 1000, () => {
      const address = location.href;
      if (last !== undefined && address !== last) {
        task(address);
      }
      last = address;
    });
  };
};
const textOrNumber = (value: Value) =>
  value === undefined || value === null ? undefined : String(value);

/** The part of the page in which the survey appears. */
interface Stage {
  element: HTMLElement;
  send: SendToSurvey;
}

const begin = (host: SurveyHost, signal: AbortSignal) => {
  const { page, portalId, region } = host;
  const trial = readTrial();
  const waiting: (() => void)[] = [];
  const watchAddress = addressWatch(signal);
  let config: Fields | null = null;
  let visitor: string | undefined;
  let fetcher: SendToSurvey | undefined;
  let stage: Stage | undefined;
  let stageTasks: ((ready: Stage) => void)[] | undefined;
  let look = "";
  /** The address at which the survey came up. */
  let shownAt: string | undefined;

  const runWaiting = () => {
    // A task that still has to wait goes back into the queue.
    for (const run of waiting.splice(0)) {
      run();
    }
  };
  const onStage = (task: (ready: Stage) => void) => {
    if (stage) {
      task(stage);
    } else {
      waiting.push(() => onStage(task));
    }
  };
  const ask = (type: string, payload: Value) => {
    if (fetcher) {
      fetcher(type, payload);
    } else {
      waiting.push(() => ask(type, payload));
    }
  };
  const setExpanded = (isExpanded: boolean) =>
    onStage(({ element, send }) => {
      element.classList.toggle(expanded, isExpanded);
      send("change-expand", isExpanded);
    });
  const show = () =>
    onStage(({ element }) => {
      element.classList.remove(leaving);
      element.classList.add(shown);
      if (!element.querySelector(`#${marker}`)) {
        element.append(node("span", { id: marker }));
      }
    });
  const hide = () =>
    onStage(({ element }) => {
      element.classList.add(leaving);
      later(signal, 500, () => {
        element.classList.remove(shown);
        element.querySelector(`#${marker}`)?.remove();
      });
    });
  const reveal = (isExpanded: boolean) => {
    if (isExpanded) {
      setExpanded(true);
    }
    show();
  };
  const showOnScroll = (isExpanded = false) => {
    const { offsetHeight, scrollHeight } = document.body;
    const height = Math.max(offsetHeight, scrollHeight);
    if (height === window.innerHeight) {
      later(signal, 1000, () => reveal(isExpanded));
      return;
    }
    const watching = new AbortController();
    document.addEventListener(
      "scroll",
      () => {
        const seen = window.innerHeight + window.scrollY;
        if (seen > (height - window.innerHeight) / 2) {
          reveal(isExpanded);
          watching.abort();
        }
      },
      { signal: AbortSignal.any([signal, watching.signal]) }
    );
  };

  const appear = (element: HTMLElement, detail: Fields) => {
    if (page.disabledHsPopups?.includes("FEEDBACK")) {
      return;
    }
    const surveyId = textOrNumber(detail.surveyId);
    const surveyType = textOrNumber(detail.surveyType);
    if (!trial.isOn && surveyId !== undefined) {
      host.track({ surveyId, ...(surveyType && { surveyType }) });
    }
    look = listOf(detail.classes).join(" ").toLowerCase();
    element.className = look;
    if (detail.displayOnScroll) {
      showOnScroll();
    } else {
      show();
    }
    shownAt = location.href;
  };
  const hearStage = (element: HTMLElement, type: string, payload: Value) => {
    if (type === "show") {
      appear(element, fieldsOf(payload));
    } else if (type === "expand") {
      element.classList.toggle(expanded, Boolean(payload));
    } else if (type === "hide") {
      hide();
      later(signal, 1000, () => {
        element.className = look;
      });
    } else if (type === "resize-popup") {
      const { newHeight, newWidth } = fieldsOf(payload);
      element.style.width = newWidth ? `${numberOf(newWidth)}px` : "";
      element.style.height = `${numberOf(newHeight)}px`;
    }
  };
  /** Open the page that shows surveys. It stays for later ones. */
  const withStage = (task: (ready: Stage) => void) => {
    if (stage) {
      task(stage);
      return;
    }
    if (stageTasks) {
      stageTasks.push(task);
      return;
    }
    stageTasks = [task];
    const element: HTMLElement = openSurveyFrame({
      address: `${host.app}/feedback-web-ui`,
      channel: "UI",
      hear: (type, payload) => hearStage(element, type, payload),
      id: surveyNames.ui,
      ready(send) {
        stage = { element, send };
        const update = () => send("update", facts());
        watchAddress(update);
        window.addEventListener("resize", update, { signal });
        document.addEventListener("focus", () => send("focus"), { signal });
        runWaiting();
        for (const run of stageTasks ?? []) {
          run(stage);
        }
      },
      signal,
    });
  };
  const present = (survey: Fields) =>
    withStage(({ send }) =>
      send("setup", {
        mode: "standard",
        payload: {
          clientLoadOnly: false,
          hublet: region,
          isHubspot: false,
          portalId,
          response: survey,
          ...facts(),
          ...(visitor && { utk: visitor }),
        },
      })
    );
  const surveys: Surveys = {
    checkIsLanguageValid: (language) =>
      language === fieldsOf(config?.config).language,
    expand() {
      setExpanded(true);
      return surveys;
    },
    getSurveyConfig: () => config,
    hide() {
      hide();
      return surveys;
    },
    loadConfigOnly(surveyType, surveyId) {
      ask("load-config-only", { surveyId, surveyType });
      return surveys;
    },
    loadSurvey(surveyType, surveyId) {
      ask("load-survey", { surveyId, surveyType });
      return surveys;
    },
    minimize() {
      setExpanded(false);
      return surveys;
    },
    onConfigLoaded: null,
    onSurveyLoad: null,
    renderSurvey() {
      if (config) {
        present(config);
      } else {
        waiting.push(() => surveys.renderSurvey());
      }
      return surveys;
    },
    reset() {
      onStage(({ send }) => send("reset", false));
      return surveys;
    },
    show() {
      show();
      return surveys;
    },
    showOnMouseLeave(isExpanded = false) {
      document.addEventListener("mouseleave", () => reveal(isExpanded), {
        once: true,
        signal,
      });
      return surveys;
    },
    showOnScroll(isExpanded) {
      showOnScroll(isExpanded);
      return surveys;
    },
    showSurvey(wanted) {
      if (wanted) {
        ask("show-loaded-config", wanted);
      }
      return surveys;
    },
  };

  const hearFetcher = (type: string, payload: Value) => {
    const survey = fieldsOf(payload);
    if (type === "fetched") {
      present(survey);
      config = survey;
      surveys.onSurveyLoad?.(survey);
    } else if (type === "config-fetched") {
      config = survey;
      surveys.onConfigLoaded?.(survey);
    }
  };
  const followAddress = (send: SendToSurvey) =>
    watchAddress((address) => {
      const isShown = stage?.element.classList.contains(shown);
      if (!isShown) {
        send("location-change", address);
      } else if (shownAt && !isSamePath(address, shownAt)) {
        surveys.hide();
        shownAt = undefined;
      }
    });
  const openFetcher = () =>
    openSurveyFrame({
      address: `${host.app}/feedback-web-fetcher`,
      channel: "FETCHER",
      hear: hearFetcher,
      id: surveyNames.fetcher,
      ready(send) {
        followAddress(send);
        send("setup", {
          clientLoadOnly: false,
          hublet: region,
          pageUrl: location.href,
          portalId,
          ...(visitor && { utk: visitor }),
        });
        fetcher = send;
        runWaiting();
      },
      signal,
    });

  const start = () => {
    if (trial.isOn) {
      withStage(({ send }) =>
        send("setup", {
          clientLoadOnly: false,
          hublet: region,
          mode: "live-preview",
          payload: {
            isPreview: false,
            isTest: true,
            livePreviewId: trial.id,
            portalId,
          },
          windowWidth: widthOfPage(),
        })
      );
      return;
    }
    host.whenKnown((id) => {
      if (!signal.aborted && visitor === undefined) {
        visitor = id;
        openFetcher();
      } else {
        visitor = id;
      }
    });
  };
  return {
    /** Run a task of the page once surveys can be asked for. */
    run(task: SurveyTask) {
      if (!isCallable(task)) {
        return;
      }
      if (fetcher) {
        task(surveys);
      } else {
        waiting.push(() => task(surveys));
      }
    },
    start,
    surveys,
  };
};

/** Show the surveys of an account, until the signal aborts. */
export const startSurveys = (host: SurveyHost, signal: AbortSignal) => {
  const { page } = host;
  if (page.hsFeedbackLoaded || robots.test(navigator.userAgent)) {
    return;
  }
  addStyle("hs-feedback-style", surveyStyle, signal);
  const { run, start, surveys } = begin(host, signal);
  const restore = [
    exposeGlobal(page, "hsFeedback", surveys),
    exposeGlobal(page, "hsFeedbackLoaded", true),
  ];
  signal.addEventListener(
    "abort",
    () => {
      for (const undo of restore) {
        undo();
      }
    },
    { once: true }
  );
  page.onHsFeedbackReady ??= [];
  takeAll(page.onHsFeedbackReady, run);
  if (signal.aborted) {
    return;
  }
  follow(page.onHsFeedbackReady, run, signal);
  start();
};
