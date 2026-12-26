import { compact, fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { unwrap } from "./fields.js";
import { isRated } from "./messages.js";
import type { ContentOf, Message } from "./messages.js";
import { publishConversation } from "./state.js";
import type { Context, OpenSurvey, SurveyTarget } from "./state.js";
import { hasMore, publicScore, readSurvey } from "./survey.js";
import type { SurveyAnswers, SurveySettings } from "./survey.js";

export interface RatingHooks {
  /** The conversation is over and the drawer can close. */
  finished: () => void;
  stopWaiting: () => void;
}
const thanksTime = 1000;
const endOfChat = "end_chat";
const liveChat = "live_chat";

/** The chat is over once the visitor is done with one of these. */
const endsChat = new Set(["answer_flow", endOfChat]);
const scales = {
  EMOJI: "emoji",
  NUMERIC: "1-5",
  NUMERIC_TEN: "1-10",
  THUMBS: "thumbs",
};

const isLive = ({ surveyType }: ContentOf<"csat">) => surveyType === liveChat;

/** Ask for a rating at the end of a chat, and end it. */
export const createRatings = (context: Context, hooks: RatingHooks) => {
  const { account, publish, scope, session, state, surveys, wire } = context;
  let answers: SurveyAnswers = { comment: "", reasons: [] };
  let check: Promise<SurveyTarget | undefined> | undefined;
  let last = "";
  let sending = false;

  /** Read a survey once for each visitor. */
  const load = async (target: SurveyTarget) => {
    if (surveys[target]) {
      return;
    }
    const visitor = session.current?.token;
    const answer = await wire.call("csat_settings/", {
      query: { survey_type: target },
    });
    if (answer.ok && session.current?.token === visitor) {
      surveys[target] = readSurvey(answer.body);
    }
  };
  const settingsOf = (): SurveySettings | undefined =>
    surveys[state.survey?.target ?? "bot"];
  const open = (survey: OpenSurvey) => {
    answers = { comment: "", reasons: [] };
    last = "";
    state.survey = survey;
    context.changed();
  };

  const eligible = async (): Promise<SurveyTarget | undefined> => {
    const answer = await wire.call("surveys/end_chat_survey_eligible/", {
      query: { conversation_id: state.conversation ?? "" },
    });
    const source = unwrap(answer.body);
    if (!answer.ok || source.eligible !== true) {
      return;
    }
    const target = source.survey_target === "agent" ? "agent" : "bot";
    if (!surveys[target]) {
      await load(target);
    }
    return surveys[target]?.postChat ? target : undefined;
  };

  const body = (submit: boolean, final = false): Fields => {
    const settings = settingsOf();
    // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
    return compact({
      conversation_id: state.survey?.conversation ?? state.conversation,
      survey_type: state.survey?.type ?? endOfChat,
      submit: submit ? true : undefined,
      csat_score: answers.score,
      csat_style: settings?.style,
      comment:
        final && settings?.enabled.open_feedback
          ? answers.comment.trim()
          : undefined,
      feedback:
        final && answers.reasons.length > 0 ? answers.reasons : undefined,
      resolved: answers.resolved,
      customer_effort_score: answers.effort,
      net_promoter_score: answers.recommendation,
    });
  };
  const post = (json: Fields) =>
    wire.call("surveys/submit_survey/", { json, method: "POST" });
  const announce = (settings: SurveySettings) => {
    if (answers.score !== undefined) {
      publishConversation(context, "ada:csat_submitted", {
        csat_score: publicScore(settings.style, answers.score),
      });
    }
  };

  /** Tell the page what the service knows about the finished conversation. */
  const report = async () => {
    const answer = await wire.call("chatters/js-event-data/", {
      query: { latest_conversation_only: "true" },
    });
    const source = fieldsOf(unwrap(answer.body, "chatter_data"));
    const known = answer.ok && Object.keys(source).length > 0;
    const id = session.current?.id;
    const details = known ? fieldsOf(source.event_data) : {};
    publish(
      "ada:end_conversation",
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      compact({
        chatter_id: (known && textOf(source.chatter_id)) || id || undefined,
        session_id: known ? textOf(source.session_id) : undefined,
        event_data: {
          ...details,
          event_name: "END_CONVERSATION",
        },
      })
    );
  };
  const finish = async (wasLive: boolean, stays = false) => {
    state.survey = undefined;
    state.ending = false;
    state.ended = true;
    state.live = false;
    state.agents = [];
    hooks.stopWaiting();
    context.changed();
    await wire.call("webhooks/chat", {
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      json: {
        type: wasLive ? "close_live_agent_conversation" : "chatter_closed",
        by: session.current?.token ?? "",
      },
      keepalive: true,
      method: "POST",
    });
    if (!stays) {
      hooks.finished();
    }
    await report();
  };
  let wasLive = false;
  const thank = () => {
    state.survey = {
      stage: "thanks",
      target: state.survey?.target ?? "bot",
      type: endOfChat,
    };
    state.thanked = "THANKS!";
    context.changed();
    scope.timeout(() => finish(wasLive), thanksTime);
  };

  const close = () => {
    state.survey = undefined;
    context.changed();
  };
  const leave = async () => {
    const { survey } = state;
    if (survey?.type === endOfChat) {
      thank();
      return;
    }
    close();
    const isCurrent =
      (survey?.conversation ?? state.conversation) === state.conversation;
    if (survey && isCurrent && endsChat.has(survey.type)) {
      await finish(state.live || state.pending, true);
    }
  };
  /** Show the answers in the message that asked for them. */
  const complete = (
    type: string,
    conversation: string | undefined,
    given: SurveyAnswers,
    style: SurveySettings["style"]
  ) => {
    const { transcript } = context;
    const message = transcript.all.findLast(
      ({ content, conversation: place }) =>
        content.type === "csat" &&
        content.surveyType === type &&
        (place === undefined || place === conversation)
    );
    if (message?.content.type !== "csat") {
      return;
    }
    const { score } = given;
    const shown = score === undefined ? undefined : publicScore(style, score);
    transcript.merge({
      ...message,
      content: {
        ...message.content,
        answers: given,
        scale: score === undefined ? message.content.scale : scales[style],
        score: shown === undefined ? message.content.score : Math.ceil(shown),
        submitted: true,
      },
    });
  };

  return {
    /** Keep an answer. Only some answers are sent before the visitor submits. */
    answer(change: Partial<SurveyAnswers>) {
      const settings = settingsOf();
      answers = { ...answers, ...change };
      const saves =
        "resolved" in change ||
        "effort" in change ||
        "recommendation" in change;
      if (saves && settings && settings.required.size === 0) {
        post(body(false));
      }
      context.changed();
    },
    get answers() {
      return answers;
    },
    /** Ask whether the visitor wants to end the chat. */
    ask() {
      state.ending = true;
      if (!surveys.agent) {
        load("agent");
      }
      check = eligible();
      context.changed();
    },
    cancel() {
      state.ending = false;
      context.changed();
    },
    async confirm() {
      if (state.live && state.offline) {
        state.ending = false;
        state.endBlocked = true;
        context.changed();
        return;
      }
      const target = await (check ?? eligible());
      check = undefined;
      state.ending = false;
      wasLive = state.live || state.pending;
      publishConversation(context, "ada:close_chat", { is_engaged: true });
      const skips = wasLive && account.features.endLiveChat === true;
      if (!target || skips) {
        await finish(wasLive);
        return;
      }
      open({ stage: "rating", target, type: endOfChat });
      await wire.call("surveys/track_survey_shown/", {
        json: {
          conversation_id: state.conversation ?? "",
          survey_type: endOfChat,
        },
        method: "POST",
      });
    },
    /** Close the survey and stay in the chat. */
    dismiss: close,
    /** Ask about the agent once a live chat is over. */
    async invite(message: Message) {
      if (message.content.type !== "csat" || !isLive(message.content)) {
        return;
      }
      if (!surveys.agent) {
        await load("agent");
      }
      if (surveys.agent && !state.survey && !isRated(message.content)) {
        open({
          conversation: message.conversation,
          stage: "rating",
          target: "agent",
          type: liveChat,
        });
      }
    },
    load,
    /** Rate a chat inside the conversation. Further questions open in a sheet. */
    async rate(message: Message, content: ContentOf<"csat">, score: number) {
      const target = isLive(content) ? "agent" : "bot";
      const settings = surveys[target];
      const style = settings?.style ?? "NUMERIC";
      const conversation = message.conversation ?? state.conversation;
      const continues = settings !== undefined && hasMore(settings);
      const isPartial = continues && settings.required.size > 0;
      state.scores.set(message.key, score);
      if (continues && !state.survey) {
        open({
          conversation,
          stage: "form",
          target,
          type: content.surveyType,
        });
        answers = { ...answers, score };
        last = JSON.stringify([score]);
      }
      context.changed();
      const answer = await post(
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        compact({
          conversation_id: conversation ?? "",
          survey_type: content.surveyType,
          submit: true,
          partial: isPartial || undefined,
          csat_score: score,
          csat_style: style,
        })
      );
      if (answer.ok && !isPartial) {
        publishConversation(context, "ada:csat_submitted", {
          csat_score: publicScore(style, score),
        });
      }
      if (answer.ok && !continues) {
        const given = { comment: "", reasons: [], score };
        complete(content.surveyType, conversation, given, style);
        state.thanked = "THANKS_FOR_FEEDBACK.";
      }
      if (!answer.ok && !state.survey) {
        state.scores.delete(message.key);
      }
      context.changed();
    },
    async score(score: number) {
      const settings = settingsOf();
      if (!state.survey || !settings) {
        return;
      }
      const changed = answers.score !== score;
      answers = { ...answers, reasons: changed ? [] : answers.reasons, score };
      state.survey = { ...state.survey, stage: "form" };
      context.changed();
      if (settings.required.size > 0 && hasMore(settings)) {
        return;
      }
      const next = JSON.stringify([score]);
      if (next !== last) {
        last = next;
        const answer = await post(body(true));
        if (answer.ok) {
          announce(settings);
        }
      }
    },
    get settings() {
      return settingsOf();
    },
    skip: leave,
    async submit() {
      const settings = settingsOf();
      const { survey } = state;
      if (!settings || !survey || sending) {
        return;
      }
      sending = true;
      const given = answers;
      const answer = await post(body(true, true));
      sending = false;
      if (answer.ok) {
        announce(settings);
        const conversation = survey.conversation ?? state.conversation;
        complete(survey.type, conversation, given, settings.style);
        state.thanked = "THANKS_FOR_FEEDBACK.";
        context.changed();
      }
      if (state.survey !== survey) {
        return;
      }
      if (answer.ok) {
        await leave();
      } else {
        state.survey = { ...survey, failed: true };
        context.changed();
      }
    },
  };
};
export type Ratings = ReturnType<typeof createRatings>;
