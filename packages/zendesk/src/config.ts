import {
  fieldsOf,
  isPresent,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

export interface Offset {
  horizontal: number;
  vertical: number;
}
export interface Channel {
  id: string;
  type: "whatsapp" | "instagram" | "messenger";
  /** Username of the business, for channels that open by name. */
  username?: string | undefined;
  pageId?: string | undefined;
  phoneNumber?: string | undefined;
}
export interface RetryPolicy {
  /** Base delay in milliseconds. */
  delay: number;
  longest: number;
  multiplier: number;
  retries: number;
}

const amount = (value: Value) => {
  const found = Number(textOf(value) ?? numberOf(value) ?? "x");
  return Number.isFinite(found) ? found : undefined;
};
const offsetOf = (value: Value): Offset => {
  const { horizontal, vertical } = fieldsOf(value);
  return {
    horizontal: amount(horizontal) ?? 16,
    vertical: amount(vertical) ?? 16,
  };
};
const secure = (value: Value) => {
  const text = textOf(value) ?? "";
  return URL.canParse(text) && new URL(text).protocol === "https:"
    ? text.replace(/\/$/u, "")
    : undefined;
};

/** Read what the account configured. Undefined when it has no messenger. */
export const readConfig = (compose: Fields) => {
  const product = listOf(compose.products)
    .map(fieldsOf)
    .find(({ name }) => name === "web_widget");
  const { features, messenger } = fieldsOf(fieldsOf(product?.bootstrap).config);
  const settings = fieldsOf(messenger);
  const host = textOf(product?.id);
  const appId = textOf(settings.appId);
  const integrationId = textOf(settings.integrationId);
  const service = secure(settings.baseUrl);
  if (!host || !/^[\w.-]+$/u.test(host)) {
    return;
  }
  if (!appId || !integrationId || !service) {
    return;
  }
  const launcher = fieldsOf(settings.launcher);
  const offset = fieldsOf(settings.positionOffset);
  const wait = fieldsOf(settings.waitConfig);
  const form = fieldsOf(settings.ticketSubmissionForm);
  const enabled = fieldsOf(features);
  const color = fieldsOf(settings.color);
  return {
    aiDisclaimer: settings.aiDisclaimerEnabled === true,
    appId,
    attachments: settings.attachmentsEnabled === true,
    avatar: textOf(settings.avatar),
    brandId: amount(settings.brandId),
    channelLinking: settings.channelLinkingEnabled === true,
    colors: {
      action: textOf(color.action),
      message: textOf(color.message),
      primary: textOf(color.primary),
    },
    commerce: fieldsOf(settings.commerceAgentConfig).enabled === true,
    customUi: fieldsOf(settings.customUi).enabled === true,
    description: textOf(settings.description) ?? "",
    endSession: settings.endSessionEnabled === true,
    features: enabled,
    filterBrand: settings.brandFilteringEnabled === true,
    forms: {
      enabled: form.enabled === true,
      kind:
        form.formType === "ticketForm"
          ? ("ticketForm" as const)
          : ("contactForm" as const),
      nameRequired: fieldsOf(fieldsOf(form.fields).name).required === true,
      nameShown: fieldsOf(fieldsOf(form.fields).name).enabled !== false,
    },
    host,
    integrationId,
    launcher: {
      outline: textOf(launcher.shape) ?? "circle",
      text: textOf(launcher.text) ?? "",
      textOnPhones: launcher.showTextInMobile === true,
    },
    many: settings.multiConvoEnabled === true,
    mayCreate: settings.canUserCreateMoreConversations === true,
    mayList: settings.canUserSeeConversationList === true,
    offset: { mobile: offsetOf(offset.mobile), web: offsetOf(offset.web) },
    privacyNotice:
      settings.privacyNoticeEnabled === true
        ? (textOf(settings.privacyNoticeUrl) ?? "")
        : undefined,
    proactive: settings.proactiveMessagingEnabled === true,
    radius: amount(settings.frameBorderRadius),
    remember: settings.conversationHistory !== "forget",
    reopenDisabled: settings.reopenConversationDisabled === true,
    service,
    side: settings.position === "left" ? ("left" as const) : ("right" as const),
    sound: settings.soundNotificationEnabled === true,
    title: textOf(settings.title) ?? "",
    transcript: settings.conversationTranscriptEnabled === true,
    wait: {
      onlyDecreasing: wait.onlyDecreasingQueue === true,
      /** Seconds between two questions. */
      polling: Math.max(1, amount(wait.queuePollingInterval) ?? 60),
      position: wait.queuePositionEnabled === true,
      time: wait.waitTimeEnabled === true,
    },
  };
};
export type ZendeskConfig = NonNullable<ReturnType<typeof readConfig>>;

const channelOf = (value: Value): Channel | undefined => {
  const { _id, businessUsername, pageId, phoneNumber, type } = fieldsOf(value);
  const id = textOf(_id);
  if (
    !id ||
    (type !== "whatsapp" && type !== "instagram" && type !== "messenger")
  ) {
    return;
  }
  return {
    id,
    pageId: textOf(pageId),
    phoneNumber: textOf(phoneNumber),
    type,
    username: textOf(businessUsername),
  };
};

/** Read the second configuration, which the messaging service owns. */
export const readApp = (reply: Fields) => {
  const { app, integration, integrations, restRetryPolicy } = fieldsOf(
    reply.config
  );
  const policy = fieldsOf(restRetryPolicy);
  const interval = 1000 * (amount(fieldsOf(policy.intervals).aggressive) ?? 1);
  const retries = amount(policy.maxRetries) ?? 5;
  const abilities = fieldsOf(integration);
  const captcha = fieldsOf(fieldsOf(integration).captcha);
  return {
    active: fieldsOf(app).status !== "inactive",
    captcha: captcha.enabled === true ? textOf(captcha.siteKey) : undefined,
    channels: listOf(integrations).map(channelOf).filter(isPresent),
    many: fieldsOf(fieldsOf(app).settings).multiConvoEnabled === true,
    mayCreate: abilities.canUserCreateMoreConversations === true,
    mayList: abilities.canUserSeeConversationList === true,
    policy: {
      delay: interval,
      longest: interval * retries,
      multiplier: amount(policy.backoffMultiplier) ?? 2,
      retries,
    } satisfies RetryPolicy,
  };
};
export type AppConfig = ReturnType<typeof readApp>;
