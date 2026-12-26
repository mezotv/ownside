import { randomId } from "@ownside/core/crypto";
import { copyValue, fieldsOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { readRaw } from "../cookies.js";
import { windowSize } from "../interactions.js";
import {
  describeReply,
  nextIndex,
  signalReply,
  withoutWriting,
} from "./answers.js";
import type { Reply } from "./answers.js";
import { surveyEvent, widgetClass } from "./context.js";
import type { SurveyContext } from "./context.js";
import type { Poll } from "./model.js";
import { takePicture } from "./picture.js";

const recordingRequest = "@ETS@FB_HJ_SurveyInteraction";
const replayAttribute = "contentsquare_replay_link";

interface Host extends Window {
  _uxa?: Value[];
}

/** Hotjar receives this text as it is, so keep the order of its members. */
const orderedJson = (entries: [name: string, value: Value][]) =>
  JSON.stringify(Object.fromEntries(entries));

/** Describe the visible part of the page together with its masked content. */
const describePage = ({ hosts, privacy }: SurveyContext): Fields => {
  const { clientHeight, clientWidth } = document.documentElement;
  const top = Math.trunc(window.scrollY);
  const left = Math.trunc(window.scrollX);
  return {
    page_content: takePicture(privacy, hosts.insights, `.${widgetClass}`),
    selectors: ["html"],
    viewport: [top, left, top + clientHeight, left + clientWidth],
    window_height: clientHeight,
    window_width: clientWidth,
  };
};

/** Follow one visitor through one survey and report the answers. */
export const createFlow = (poll: Poll, context: SurveyContext) => {
  const { attributes, hosts, responses, sessions, signals, site } = context;
  const responseId = randomId();
  const url = `https://${hosts.answers}/api/v2/client/sites/${site.siteId}/poll/${poll.id}/response/${responseId}`;
  const insightsUrl = `https://${hosts.insights}/sites/${site.siteId}/surveys/responses/${poll.id}`;
  const { eventId, questions } = poll;
  const rendered = Date.now();
  let engaged: number | undefined;
  let index = poll.submitted ? questions.length : 0;
  let consented = false;
  let pictureSent = false;
  let answers: Fields[] = [];
  let seen: string[] = [];

  const announce = (event: string, detail: Fields = {}) => {
    window.dispatchEvent(
      new CustomEvent(surveyEvent, {
        detail: { event, surveyId: eventId, ...detail },
      })
    );
  };
  const connects = () =>
    poll.connect === "always" || (consented && poll.connect === "ask");
  const grant = () =>
    responses.grant(responseId, context.labels(poll.language).consent);

  /** Name the visitor, if the answers may be connected with the visits. */
  const describeVisitor = (connect: boolean): Fields => {
    if (!connect) {
      return { visitor_identity: {} };
    }
    const unsent = context.takeAttributes();
    const known = { ...attributes.values };
    return {
      ...(unsent && {
        identify_attributes: Object.fromEntries(
          Object.entries(unsent).filter(([name]) => name !== replayAttribute)
        ),
      }),
      visitor_identity: {
        cs_replay_url: (unsent ?? known)[replayAttribute] || undefined,
        cs_user_id: context.visitorId,
        identity: attributes.id || null,
      },
    };
  };
  /** Save all answers so far. Each request replaces the one before. */
  const save = async (connect: boolean, withPicture: boolean) => {
    const { enabled, send_surveys: sends } = fieldsOf(
      site.integrations.hubspot
    );
    const event = context.sessionEvent();
    const { height, width } = windowSize();
    const reply = await responses.post(url, {
      account_id: site.accountId || null,
      action: "create_or_update_poll_response",
      first_seen: sessions.current?.firstSeen,
      payload_signature: site.accountSignature || null,
      questions_seen: [...seen],
      response_content: orderedJson([
        ["version", 4],
        ["answers", answers],
      ]),
      url: location.href,
      utk: connect && enabled && sends ? (readRaw("hubspotutk") ?? null) : null,
      window_height: height,
      window_width: width,
      ...(event && { events: JSON.stringify(event) }),
      ...(withPicture && describePage(context)),
      ...describeVisitor(connect),
    });
    if (reply?.is_new_response) {
      signals.signal("poll.send", {
        id: eventId,
        response_id: reply.poll_response_id,
      });
    }
    return reply;
  };

  const interact = () => {
    if (engaged !== undefined) {
      return;
    }
    engaged = Date.now();
    if (poll.tracksInteraction) {
      const host: Host = window;
      host._uxa ??= [];
      host._uxa.push(["trackEventTriggerRecording", recordingRequest]);
    }
  };
  const report = async (position: number, given: Fields[], isLast: boolean) => {
    const all = answers;
    const now = Date.now();
    const times = {
      completion_time_from_engagement_ms: now - (engaged ?? now),
      completion_time_from_render_ms: now - rendered,
    };
    const rawQuestions = copyValue(poll.rawQuestions);
    const reply = await save(connects(), poll.picture && !pictureSent);
    const finished = {
      questions: rawQuestions,
      responses: copyValue(withoutWriting(questions, all)),
    };
    if (!reply) {
      if (isLast) {
        announce("surveyCompletedError", finished);
      }
      return;
    }
    pictureSent = true;
    const responseUrl = `${insightsUrl}?prid=${String(reply.poll_response_id)}`;
    announce("surveySubmitted", {
      insightsUrl: responseUrl,
      question: rawQuestions[position],
      questionIndex: position,
      response: withoutWriting(questions, given),
      responseId: reply.poll_response_id,
    });
    if (poll.connect === "always" && reply.is_new_response) {
      void grant();
    }
    if (isLast) {
      void responses.post(url, { action: "finish_poll_response", ...times });
      announce("surveyCompleted", { ...finished, insightsUrl: responseUrl });
    }
  };

  return {
    /** Continue with the next question. Titles have no answer but are not skipped either. */
    advance(reply: Reply | undefined, isSkipped: boolean) {
      const question = questions[index];
      if (!question) {
        return;
      }
      interact();
      const position = index;
      index = nextIndex(questions, position, reply, isSkipped);
      if (poll.persist !== "always") {
        context.done.add(poll.id);
      }
      if (seen.length === 0) {
        seen = [question.uuid];
      }
      const next = questions[index];
      if (next) {
        seen = [...seen, next.uuid];
      }
      const given = reply ? describeReply(question, reply) : [];
      if (reply) {
        answers = [...answers, ...given];
        signals.signal("poll.question", signalReply(eventId, question, reply));
      }
      void report(position, given, index === questions.length);
    },
    close: () => announce("surveyClosed", { insightsUrl }),
    /** Connect the answers with the visits, as the visitor just allowed. */
    connect() {
      const wasConnected = connects();
      void grant();
      if (poll.connect === "ask" && !wasConnected && seen.length > 0) {
        void save(true, false);
      }
    },
    get consented() {
      return consented;
    },
    get index() {
      return index;
    },
    interact,
    get interacted() {
      return engaged !== undefined;
    },
    get question() {
      return questions[index];
    },
    async show() {
      announce("surveyDisplayed", { insightsUrl });
      if (poll.persist === "once") {
        context.done.add(poll.id);
      }
      signals.signal("poll.show", poll.raw);
      if (poll.askForConsent) {
        consented = await responses.consented();
      }
    },
  };
};
export type Flow = ReturnType<typeof createFlow>;
