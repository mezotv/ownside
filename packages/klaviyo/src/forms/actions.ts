import { later } from "@ownside/core/client";
import { compact, fieldsOf, textOf } from "@ownside/core/values";

import type { Action, Block } from "./data.js";
import { successView } from "./data.js";
import { recordSuccess } from "./history.js";
import { findInbox } from "./inbox.js";
import { FormProblemError } from "./problem.js";
import type { Stage } from "./stage.js";
import {
  resendCode,
  submit,
  submitCode,
  submitStock,
  trackCompletion,
} from "./submit.js";
import { readSubscription } from "./subscribe.js";
import { forwardCampaign } from "./utm.js";
import { trackVisitor } from "./visitor-events.js";

const patience = 200;
const linkProtocols = new Set(["about:", "http:", "https:", "mailto:", "tel:"]);

/** Klaviyo opens an empty page for a missing address. So do script addresses here. */
const readAddress = ({ data }: Action) => {
  const address = textOf(data.redirectUrl)?.trim();
  return address &&
    URL.canParse(address, location.href) &&
    linkProtocols.has(new URL(address, location.href).protocol)
    ? address
    : "about:blank";
};

const labelOf = ({ data }: Block) =>
  textOf(data.content) ?? textOf(data.altText);
const trackClick = ({ form, tracker }: Stage, block: Block, link?: string) =>
  trackVisitor(tracker, form, "clicked", {
    button_label: labelOf(block),
    ...(link && { button_link: link }),
    channel_type: "WEB",
  });

/** Give the reports a moment, because leaving the page would cancel them. */
const waitFor = async (
  signal: AbortSignal,
  reports: readonly Promise<void>[]
) => {
  const { promise, resolve } = Promise.withResolvers<null>();
  const cancel = later(signal, patience, () => resolve(null));
  await Promise.race([Promise.allSettled(reports), promise]);
  cancel();
};
const leave = async (
  signal: AbortSignal,
  address: string,
  reports: readonly Promise<void>[]
) => {
  await waitFor(signal, reports);
  if (!signal.aborted) {
    location.assign(address);
  }
};

const redirect = async (stage: Stage, action: Action, isSubmit: boolean) => {
  const address = readAddress(action);
  const details = { action_type: "Go to URL", destination_url: address };
  const { isSubmitted, step, view } = stage;
  const reports = [
    stage.report("redirectedToUrl", {
      details,
      isMeasured: !isSubmit && !isSubmitted,
    }),
    stage.report("redirectedToUrlFromStep", {
      details: {
        ...details,
        step_name: view.name,
        ...(step > 1 && { step_number: step }),
      },
      isMeasured: !isSubmit,
    }),
  ];
  if (!isSubmit && action.data.newWindow === true) {
    window.open(forwardCampaign(address), "_blank")?.focus();
  } else {
    await leave(stage.signal, forwardCampaign(address), reports);
  }
};

/** Open the mail service of the visitor at the letter that confirms the sign-up. */
const openInbox = (stage: Stage, block: Block) => {
  const { senders, shared } = stage;
  const { email, listId } = readSubscription(shared.subscription);
  const contact = compact({ list_id: listId, user_email: email });
  const letter = listId && fieldsOf(senders.emailSettings)[listId];
  if (!email || !letter) {
    void stage.report("failedToRedirectToInbox", { details: contact });
    throw new Error("There is no letter to look for");
  }
  const { link, provider } =
    findInbox({
      sender: textOf(senders.emailAddress) ?? "",
      subject: textOf(fieldsOf(letter).subject) ?? "",
      user: email,
    }) ?? {};
  void stage.report("clickedRedirectToInbox", {
    details: compact({
      ...contact,
      email_provider: provider,
      sniper_link: link,
    }),
  });
  trackClick(stage, block, link);
  if (link) {
    window.open(link, "_blank")?.focus();
  }
};

/** The address of a screen in the app of the account. Each system can have its own. */
const readAppLink = ({ data }: Action) => {
  const read = (name: string) => textOf(data[name])?.trim() || undefined;
  const ios = read("deepLinkUrlIos");
  const android = read("deepLinkUrlAndroid");
  const isSeparate = data.useSeparateDeepLinkUrls ?? Boolean(ios ?? android);
  const shared = read("deepLinkUrl") ?? "";
  if (!isSeparate) {
    return { address: shared, reported: shared };
  }
  const isAndroid = /android/iu.test(navigator.userAgent);
  return {
    address: (isAndroid ? android : ios) ?? shared,
    reported: ios ?? (shared || (android ?? "")),
  };
};

const scripts = new Set([
  "blob:",
  "data:",
  "file:",
  // oxlint-disable-next-line no-script-url -- The list names what is refused.
  "javascript:",
  "vbscript:",
]);
/** Apps have schemes of their own, so only those that hold code are refused. */
const holdsCode = (address: string) =>
  URL.canParse(address, location.href) &&
  scripts.has(new URL(address, location.href).protocol);

const openLink = async (
  stage: Stage,
  block: Block,
  action: Action,
  { address, reported }: { address: string; reported: string }
) => {
  const isScreen = action.type === "IAF_DEEPLINK_TO_SCREEN";
  await waitFor(stage.signal, [
    stage.report(isScreen ? "redirectedToDeepLink" : "redirectedToWebUrl", {
      details: {
        action_type: isScreen ? "Go to Deep Link URL" : "Go to Web URL",
        destination_url: reported,
      },
    }),
  ]);
  if (stage.signal.aborted) {
    return;
  }
  recordSuccess(stage.form.id, action.type);
  trackClick(stage, block, reported);
  if (!holdsCode(address)) {
    stage.openAppLink?.(address);
  }
  stage.close({ isMeasured: false, isSubmit: true });
};

const visit = (stage: Stage, block: Block, action: Action) => {
  recordSuccess(stage.form.id, action.type);
  trackClick(stage, block, readAddress(action));
  trackCompletion(stage, stage.view.parentId ?? stage.view.id);
  return redirect(stage, action, false);
};

const epoch = Date.UTC(1900, 0, 1);
const day = 86_400_000;
/** The words that let Klaviyo connect the message with this visit. */
const describeReference = (stage: Stage, block: Block, keyword: string) => {
  const { uniqueId } = stage.messageIds;
  const name = "$age_gated_date_of_birth";
  const birthday =
    textOf(stage.memory.sent[name]) ?? textOf(stage.answers(block)[name]);
  const days =
    birthday && Math.round((Date.parse(birthday) - epoch) / day).toString(36);
  const parts = [keyword];
  if (uniqueId) {
    parts.push(uniqueId);
  } else if (days) {
    parts.push("$kbday");
  }
  return [...parts, ...(days ? [days] : [])].join(":");
};

const channels = {
  SUBSCRIBE_VIA_SMS: {
    event: "subscribedViaSMS",
    name: "Subscribe Via SMS",
    read: (stage: Stage, block: Block, { data }: Action) => {
      const keyword = textOf(data.optInKeyword) || "JOIN";
      const message =
        textOf(data.optInMessage) ||
        "Send this message to get our news by text.";
      const number = (textOf(data.toPhoneNumber) ?? "").replaceAll(
        /[^\d+]/gu,
        ""
      );
      const { serviceId } = stage.messageIds;
      const service = serviceId
        ? `service_id=${encodeURIComponent(serviceId)}&`
        : "";
      const reference = describeReference(stage, block, keyword);
      return {
        address: `sms:${number}?${service}body=${encodeURIComponent(`${message} (ref:${reference})`)}`,
        details: { sms_keyword: keyword },
      };
    },
  },
  SUBSCRIBE_VIA_WHATSAPP: {
    event: "subscribedViaWhatsApp",
    name: "Subscribe Via WhatsApp",
    read: (stage: Stage, _block: Block, { data }: Action) => {
      const keyword = textOf(data.whatsappOptInKeyword) || "JOIN";
      const message =
        textOf(data.whatsappOptInMessage) ||
        "Send this message to get our news on WhatsApp.";
      const number = (textOf(data.whatsappToPhoneNumber) ?? "").replaceAll(
        /\D/gu,
        ""
      );
      const { uniqueId } = stage.messageIds;
      const reference = uniqueId ? `${keyword}:${uniqueId}` : keyword;
      return {
        address: `https://wa.me/${number}?text=${encodeURIComponent(`${message} (ref:${reference})`)}`,
        details: { whatsapp_keyword: keyword },
      };
    },
  },
} as const;

/** Open the message that the visitor sends to subscribe. */
const writeMessage = async (
  stage: Stage,
  block: Block,
  action: Action,
  type: keyof typeof channels
) => {
  const { event, name, read } = channels[type];
  if (type === "SUBSCRIBE_VIA_SMS" && !stage.check("AGE_GATE")) {
    return;
  }
  const { address, details } = read(stage, block, action);
  recordSuccess(stage.form.id, action.type);
  trackClick(stage, block, address);
  const reports = [
    ...(stage.isSubmitted
      ? []
      : [
          stage.report(event, {
            details: {
              ...details,
              action_type: name,
              destination_url: address,
            },
          }),
        ]),
    stage.report("stepSubmit", {
      details: {
        action_type: name,
        step_name: stage.view.name,
        step_number: stage.step,
      },
    }),
  ];
  await leave(stage.signal, address, reports);
  stage.close({ isMeasured: false, isSubmit: true });
};

const openOther = (stage: Stage, block: Block, action: Action) => {
  const target = textOf(action.data.formIdToOpen) ?? "";
  recordSuccess(stage.form.id, action.type);
  trackClick(stage, block);
  void stage.report("openFormActionFormOpened", {
    details: { action_type: "Open Form", form_to_open: target },
  });
  if (action.data.closeSourceForm === true) {
    stage.close({ isMeasured: true, isSubmit: false });
  }
  if (!stage.openForm(target)) {
    throw new FormProblemError("missing", "The account has no such form");
  }
};

const move = (stage: Stage, viewId: string | undefined) => {
  if (viewId) {
    trackCompletion(stage, viewId);
    stage.go(viewId);
  }
};

const submitAndMove = async (stage: Stage, block: Block, action: Action) => {
  if (await submit(stage, block, action)) {
    move(stage, action.viewId);
  }
};
const submitAndLeave = async (stage: Stage, block: Block, action: Action) => {
  const result = await submit(stage, block, action);
  if (result) {
    await waitFor(stage.signal, result.reports);
    await redirect(stage, action, true);
  }
};

type Run = (stage: Stage, block: Block, action: Action) => Promise<void> | void;
const runs = {
  CLOSE_FORM: (stage) => stage.close({ isMeasured: true, isSubmit: false }),
  IAF_DEEPLINK_TO_SCREEN: (stage, block, action) =>
    openLink(stage, block, action, readAppLink(action)),
  IAF_OPEN_URL: (stage, block, action) => {
    const address = textOf(action.data.webUrl) ?? "";
    return openLink(stage, block, action, { address, reported: address });
  },
  OPEN_FORM_ACTION: openOther,
  REDIRECT_TO_INBOX: openInbox,
  REDIRECT_TO_URL: visit,
  RESEND_OPT_IN_CODE: resendCode,
  SKIP_TO_SUCCESS: (stage, block) => {
    trackClick(stage, block);
    move(stage, successView(stage.form)?.id);
  },
  SMS_PROMOTIONAL_OPT_IN: submitAndMove,
  SUBMIT_BACK_IN_STOCK: async (stage, block, action) => {
    if (await submitStock(stage, block, action)) {
      move(stage, action.viewId);
    }
  },
  SUBMIT_OPT_IN_CODE: async (stage, block, action) => {
    if (await submitCode(stage, block, action)) {
      move(stage, action.viewId);
    }
  },
  SUBMIT_TO_LIST_AND_CLOSE_FORM: async (stage, block, action) => {
    if (await submit(stage, block, action)) {
      stage.close({ isMeasured: false, isSubmit: true });
    }
  },
  SUBMIT_TO_LIST_AND_REDIRECT_TO_URL: submitAndLeave,
  SUBMIT_TO_LIST_AND_TRANSITION_VIEW: submitAndMove,
  SUBSCRIBE_VIA_SMS: (stage, block, action) =>
    writeMessage(stage, block, action, "SUBSCRIBE_VIA_SMS"),
  SUBSCRIBE_VIA_WHATSAPP: (stage, block, action) =>
    writeMessage(stage, block, action, "SUBSCRIBE_VIA_WHATSAPP"),
  TRANSITION_VIEW: (stage, block, action) => {
    trackClick(stage, block);
    move(stage, action.viewId);
  },
} satisfies Record<string, Run>;
type Known = keyof typeof runs;

/** Whether this package can do what a button asks for. */
export const isKnownAction = (type: string): type is Known => type in runs;

/** Actions that the Enter key can start. */
export const isSubmitAction = (type: string) => type.startsWith("SUBMIT_");

export const runAction = async (stage: Stage, block: Block, action: Action) => {
  if (!isKnownAction(action.type)) {
    throw new Error(`Unknown action type: ${action.type}`);
  }
  const run: Run = runs[action.type];
  await run(stage, block, action);
};
