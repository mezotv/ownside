import type { Fields } from "@ownside/core/values";
import { textOf } from "@ownside/core/values";

import { consentTypesOf, hasChannel, isPhone, promotion } from "./consents.js";
import type { ConsentTypes } from "./consents.js";
import type { Action, Block, View } from "./data.js";
import { isField } from "./fields.js";
import { recordSuccess } from "./history.js";
import { describeGame, playGames } from "./outcome.js";
import { expectStatus } from "./problem.js";
import { finalView } from "./reach.js";
import { sendProfile, sendSubscription, verifyCode } from "./service.js";
import { syncShop } from "./shop-sync.js";
import { blocksOf } from "./stage.js";
import type { Stage } from "./stage.js";
import {
  describeResend,
  describeSubscription,
  missingEvents,
  profileFields,
} from "./subscribe.js";
import type { Submission } from "./subscribe.js";
import { isVisible } from "./visibility.js";
import {
  hasHappened,
  relate,
  remember,
  trackVisitor,
} from "./visitor-events.js";

const accepted = 202;
const has = (view: View | undefined, ...types: string[]) =>
  !!view && blocksOf(view).some(({ type }) => types.includes(type));

const send = async (stage: Stage, body: Fields) => {
  stage.shared.subscription = body;
  const status = await sendSubscription(
    stage.signal,
    stage.tracker.owner,
    body
  );
  expectStatus(status);
  return status;
};

const everyBlock = ({ form }: Stage) =>
  [...form.views, ...form.outcomes].flatMap(blocksOf);

/** What the phone number of the form agrees to. The first one decides. */
const readTypes = (stage: Stage) =>
  consentTypesOf(everyBlock(stage).find(isPhone));

/** Whether this step itself asks for consent to write to a phone number. */
const readStepTypes = ({ place, view }: Stage): ConsentTypes =>
  consentTypesOf(
    blocksOf(view).find(
      (block) =>
        isPhone(block) &&
        block.data.fieldId === "$phone_number" &&
        isVisible(block, place)
    )
  );

/** The list of the first step whose phone number has the same channels. */
const findPhoneList = ({ form }: Stage, types: ConsentTypes) => {
  for (const blocks of form.views.map(blocksOf)) {
    const isFitting = blocks.filter(isPhone).some((block) => {
      const own = consentTypesOf(block);
      return (!types.sms || own.sms) && (!types.whatsapp || own.whatsapp);
    });
    const action = blocks
      .map((block) => block.action)
      .find((item) => item?.listId && item.type.startsWith("SUBMIT_TO_LIST_"));
    if (isFitting && action) {
      return action.listId;
    }
  }
};

/** A code follows when the step after this one asks for it. */
const needsCode = ({ form, view }: Stage) => {
  const target = blocksOf(view).find(
    ({ action }) => action?.type === "SUBMIT_TO_LIST_AND_TRANSITION_VIEW"
  )?.action?.viewId;
  return has(
    form.views.find(({ id }) => id === target),
    "OPT_IN_CODE_INPUT"
  );
};

/** Name the step that a game chose in place of the last one. */
const describeResult = ({ form, shared }: Stage): Fields => {
  const last = finalView(form);
  const chosen = last && shared.outcomes.get(last.id);
  const name = form.outcomes.find(({ id }) => id === chosen)?.name;
  return name ? { $success_step_name: name } : {};
};

const subscribe = async (
  stage: Stage,
  action: Action,
  answers: Fields,
  stepTypes: ConsentTypes
) => {
  const { form, memory, tracker, view } = stage;
  const isPromotion = action.type === promotion;
  const types = readTypes(stage);
  const listId = isPromotion ? findPhoneList(stage, types) : action.listId;
  const hasBox = everyBlock(stage).some(
    ({ type }) => type === "PROMOTIONAL_SMS_CHECKBOX"
  );
  const events = missingEvents(form, view, action);
  const submission: Submission = {
    answers: {
      ...answers,
      ...(hasBox &&
        stepTypes.whatsapp && {
          opt_in_promotional_whatsapp: answers.opt_in_promotional_sms,
        }),
    },
    events,
    form,
    hasPhoneConsent: hasChannel(stepTypes),
    isPromotion,
    listId,
    needsCode: needsCode(stage),
    result: describeResult(stage),
    sent: { ...memory.sent },
    tracking: stage.tracking,
    types,
  };
  const describe = (change: Partial<Submission> = {}) =>
    describeSubscription(tracker, { ...submission, ...change });
  const isSplit = submission.needsCode && !!types.sms && !!types.whatsapp;
  const last = describe(isSplit ? { channels: ["sms"], events: [] } : {});
  const phone = textOf(answers.$phone_number);
  if (submission.needsCode && phone && listId) {
    stage.pendingCode = { body: last, phone };
  }
  // WhatsApp consents do not wait for a code, so they go first.
  const status = await send(
    stage,
    isSplit
      ? describe({ channels: ["email", "whatsapp"], needsCode: false })
      : last
  );
  if (status === accepted) {
    for (const event of events) {
      remember(form, event);
    }
  }
  if (isSplit) {
    await send(stage, last);
  }
};

/** Tell the profile that the visitor finished the form, once it submitted something. */
export const trackCompletion = (stage: Stage, viewId: string | undefined) => {
  const { form, tracker } = stage;
  const last = finalView(form);
  if (tracker.identity.known && last && last.id === viewId) {
    trackVisitor(tracker, form, "completed", describeResult(stage));
  }
};
const trackSubmission = (stage: Stage) => {
  const { form, tracker, view } = stage;
  if (!hasHappened(form, "submitted")) {
    if (!tracker.identity.known) {
      return;
    }
    trackVisitor(tracker, form, "submitted");
  }
  trackCompletion(stage, view.parentId ?? view.id);
};

const contact = 0;
const other = 1;
const nothing = 2;
/** The most that the steps after this one still ask for. */
const rankLater = ({ form, step }: Stage) => {
  const blocks = form.views.slice(step).flatMap(blocksOf);
  const isAsking = blocks.some(
    (block) =>
      block.type === "EMAIL" ||
      block.data.fieldId === "$email" ||
      (isPhone(block) && !!consentTypesOf(block).sms)
  );
  if (isAsking) {
    return contact;
  }
  return blocks.some(isField) ? other : nothing;
};
const rankOf = (answers: Fields, isSubscribed: boolean) => {
  if (isSubscribed) {
    return contact;
  }
  return Object.keys(profileFields(answers)).length > 0 ? other : nothing;
};

const reportSubmit = (
  stage: Stage,
  answers: Fields,
  types: ConsentTypes,
  isFinal: boolean
) => {
  const { step, view } = stage;
  const place = { step_name: view.name, step_number: step };
  const game = describeGame(stage);
  return [
    stage.report("stepSubmit", {
      details: { action_type: "Submit Step", ...place },
      fields: {
        ...(types.sms && { sms_consent: true }),
        ...(types.whatsapp && { whatsapp_consent: true }),
        ...answers,
        $step_name: view.name,
      },
    }),
    ...(game
      ? [stage.report("submitSpinToWin", { details: { ...game, ...place } })]
      : []),
    ...(isFinal
      ? [
          stage.report("submit", {
            details: { action_type: "Submit Form" },
            fields: answers,
          }),
        ]
      : []),
  ];
};

/** Tell the tracker who the visitor is. Klaviyo adds the answers itself when it is off. */
const identify = async (
  { form, memory, signal, tracker }: Stage,
  given: Fields
) => {
  const fields = profileFields(given);
  const { $email } = memory.sent;
  if (tracker.company) {
    await tracker.identifyForm(fields, relate(form));
  } else if ($email && !fields.$email && Object.keys(fields).length > 0) {
    await sendProfile(
      signal,
      tracker.owner,
      { ...fields, $email },
      relate(form)
    );
  }
};

/** Validate a step, play its game and tell the tracker who the visitor is. */
export const prepareSubmit = async (stage: Stage, block: Block) => {
  stage.renew();
  if (!stage.check()) {
    return;
  }
  const answers = stage.answers(block);
  await playGames(stage, answers);
  await identify(stage, answers);
  stage.signal.throwIfAborted();
  return answers;
};

/** Send answers that are ready. */
export const deliver = async (
  stage: Stage,
  block: Block,
  action: Action,
  answers: Fields
) => {
  const { form, memory } = stage;
  const types = readStepTypes(stage);
  const isSubscribing = Boolean(
    action.type === promotion ||
    answers.$email ||
    (answers.$phone_number && hasChannel(readTypes(stage)))
  );
  if (isSubscribing) {
    await subscribe(stage, action, answers, types);
  }
  const rank = Math.min(memory.rank, rankOf(answers, isSubscribing));
  // After the form counts as sent, only another subscription sends it again.
  const isFinal =
    isSubscribing || (!stage.isSubmitted && rank <= rankLater(stage));
  const reports = reportSubmit(stage, answers, types, isFinal);
  stage.signal.throwIfAborted();
  memory.rank = rank;
  stage.announce(block);
  recordSuccess(form.id, action.type);
  trackSubmission(stage);
  if (isSubscribing) {
    syncShop(stage.shared.shopSync, answers);
  }
  return { reports };
};

/** Send the answers of a step. Resolves to nothing when an answer is wrong. */
export const submit = async (stage: Stage, block: Block, action: Action) => {
  const answers = await prepareSubmit(stage, block);
  return answers && deliver(stage, block, action, answers);
};

/** Send one step of a form about a sold-out product, and ask for the message at its end. */
export const submitStock = async (
  stage: Stage,
  block: Block,
  action: Action
) => {
  const answers = await prepareSubmit(stage, block);
  if (!answers) {
    return false;
  }
  if (answers.opt_in_promotional_email === "true" || answers.$phone_number) {
    // The subscription is a submission of its own, which names the visitor again.
    await stage.tracker.identifyForm(
      profileFields(answers),
      relate(stage.form)
    );
    await deliver(stage, block, action, answers);
  }
  const { form, memory, step, view } = stage;
  Object.assign(memory.answers, answers);
  if (form.views.length <= 2 || action.viewId === finalView(form)?.id) {
    stage.requestStock();
  }
  const fields = { ...memory.answers };
  void stage.report("submitBackInStockStep", {
    details: { step_name: view.name, step_number: step },
    fields: { ...fields, $step_name: view.name },
  });
  void stage.report("submitBackInStockForm", { fields });
  trackSubmission(stage);
  return true;
};

/** Compare the code that the visitor got by text message. */
export const submitCode = async (
  stage: Stage,
  block: Block,
  action: Action
) => {
  const { form, pendingCode, signal, tracker } = stage;
  if (!stage.check()) {
    return false;
  }
  const answers = stage.answers(block);
  const code = textOf(answers.opt_in_code);
  if (!pendingCode || !code) {
    throw new Error("A code needs a phone number");
  }
  const status = await verifyCode(
    signal,
    tracker.owner,
    code,
    pendingCode.phone
  );
  if (status === 400) {
    stage.failCode();
    return false;
  }
  expectStatus(status);
  void Promise.all([
    ...reportSubmit(stage, answers, {}, true),
    stage.report("submitOptInCode", {
      details: { action_type: "Submit Form" },
      fields: answers,
    }),
  ]);
  stage.announce(block);
  recordSuccess(form.id, action.type);
  return true;
};

export const resendCode = async (stage: Stage) => {
  if (!stage.pendingCode) {
    throw new Error("A new code needs a phone number");
  }
  const { body, profile } = describeResend(stage.pendingCode.body);
  void stage.report("resendOptInCode", { fields: profile });
  await send(stage, body);
};
