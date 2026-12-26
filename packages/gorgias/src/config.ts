import {
  fieldsOf,
  isFields,
  isFlag,
  isPresent,
  listOf,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** The published build whose behavior this package follows. */
export const version = "48a1a08e8396428bb61fc8cc21e5e91132e4857f";
export const services = {
  config: "https://config.gorgias.chat",
  convert: "https://gorgias-convert.com",
  flows: "https://api.gorgias.work",
  shopProxy: "/apps/gorgias",
};

/** Self-service counters always go to this region. */
export const counters = "https://us-east1-898b.gorgias.chat/ssp/events";

const flagIn = (source: Fields, name: string, fallback = false) => {
  const value = source[name];
  return isFlag(value) ? value : fallback;
};

const escapes = new Map([
  ["b", "\b"],
  ["f", "\f"],
  ["n", "\n"],
  ["r", "\r"],
  ["t", "\t"],
  ["v", "\v"],
]);
const template =
  /gorgiasChatConfiguration\s*=\s*JSON\.parse\(\s*`(?<body>(?:\\[\s\S]|[^\\`])*)`/u;
const quoted =
  /\\(?:u\{(?<point>[\da-fA-F]+)\}|u(?<unit>[\da-fA-F]{4})|x(?<byte>[\da-fA-F]{2})|(?<other>[\s\S]))/gu;

/** Read the settings inside a published bundle as data. The bundle never runs. */
export const extractConfiguration = (bundle: string) => {
  const body = template.exec(bundle)?.groups?.body;
  if (body === undefined) {
    return parseFields(bundle);
  }
  return parseFields(
    body.replaceAll(
      quoted,
      (_match, point?: string, unit?: string, byte?: string, other = "") => {
        const code = point ?? unit ?? byte;
        return code
          ? String.fromCodePoint(Number.parseInt(code, 16))
          : (escapes.get(other) ?? other);
      }
    )
  );
};

const readPosition = (value: Value) => {
  const position = fieldsOf(value);
  return {
    alignment: textOf(position.alignment) ?? "bottom-right",
    offsetX: numberOf(position.offsetX) ?? 0,
    offsetY: numberOf(position.offsetY) ?? 0,
  };
};
export type Position = ReturnType<typeof readPosition>;

const readDecoration = (source: Fields) => {
  const launcher = fieldsOf(source.launcher);
  const avatar = fieldsOf(source.avatar);
  return {
    avatarName: textOf(avatar.nameType) ?? "agent-first-name",
    avatarPictures: textOf(avatar.imageType) ?? "agent-picture",
    conversationColor: textOf(source.conversationColor) ?? "",
    fontFamily: textOf(source.mainFontFamily) ?? "Inter",
    headerPicture: textOf(source.headerPictureUrl),
    introduction: textOf(source.introductionText) ?? "",
    isLarge: flagIn(source, "largeChatEnabled"),
    keepsColorOffline: source.useMainColorOutsideBusinessHours === true,
    launcherText:
      textOf(launcher.type) === "icon-label"
        ? textOf(launcher.label)
        : undefined,
    logo: textOf(avatar.companyLogoUrl),
    mainColor: textOf(source.mainColor) ?? "",
    mobileStyle: textOf(source.mobileChatStyle) ?? "fullscreen",
    offlineIntroduction: textOf(source.offlineIntroductionText) ?? "",
    position: readPosition(source.position),
  };
};

const readEnforcement = (value: Value) => {
  const enforcement = textOf(value) ?? "optional";
  // Accounts with this retired setting behave as if the address were optional.
  return enforcement === "required-outside-business-hours"
    ? "optional"
    : enforcement;
};
const readPreferences = (source: Fields) => {
  const responder = fieldsOf(source.autoResponder);
  return {
    autoResponder: {
      enabled: flagIn(responder, "enabled"),
      reply: textOf(responder.reply) ?? "reply-dynamic",
    },
    campaignsWhenHidden: flagIn(source, "displayCampaignsHiddenChat"),
    controlTicketVolume: flagIn(source, "controlTicketVolume"),
    disableAutoOpen: flagIn(source, "disableAutoOpen"),
    emailCapture: flagIn(source, "emailCaptureEnabled"),
    emailEnforcement: readEnforcement(source.emailCaptureEnforcement),
    hideOnMobile: flagIn(source, "hideOnMobile"),
    hideOutsideHours: flagIn(source, "hideOutsideBusinessHours"),
    liveChat:
      textOf(source.liveChatAvailability) ??
      "always-live-during-business-hours",
    privacyNotice: flagIn(source, "privacyPolicyDisclaimerEnabled"),
  };
};

export const readAgents = (value: Value) => {
  const source = fieldsOf(value);
  return {
    available: flagIn(source, "hasActiveAndAvailableAgents"),
    people: listOf(source.agents)
      .map(fieldsOf)
      .map((agent) => ({
        avatar: textOf(agent.avatarUrl) ?? textOf(agent.avatarURL),
        name: textOf(agent.name) ?? "",
      })),
  };
};

export interface Entrypoint {
  id: string;
  label: string;
  language: string;
}

const readPortal = (source: Fields) => {
  const flows = fieldsOf(source.flows);
  const enabled = flagIn(source, "enabled") && !flagIn(source, "deleted");
  return {
    cancel: flagIn(flows, "cancel_order"),
    enabled,
    entrypoints: listOf(source.workflows_entrypoints)
      .map(fieldsOf)
      .map((entry): Entrypoint | undefined => {
        const id = textOf(entry.workflow_id);
        return id === undefined
          ? undefined
          : {
              id,
              label: textOf(entry.label) ?? "",
              language: textOf(entry.language) ?? "",
            };
      })
      .filter(isPresent),
    report: flagIn(flows, "report_issue"),
    returns: flagIn(flows, "return_order"),
    shop: textOf(source.shop_name_enc) ?? "",
    track: flagIn(flows, "track_order"),
  };
};

/** Turn the account settings into typed values with safe defaults. */
export const readAccount = (source: Fields, givenKey = "") => {
  const application = fieldsOf(source.application);
  const settings: Fields = { ...application, ...fieldsOf(application.config) };
  const flags = fieldsOf(source.featureFlags);
  const article = fieldsOf(source.articleRecommendation);
  const agent = fieldsOf(source.aiAgent);
  const replies = fieldsOf(settings.quickReplies);
  const languages = listOf(settings.languages).map(fieldsOf);
  const primary =
    textOf(languages.find((entry) => entry.primary === true)?.language) ??
    textOf(settings.language) ??
    "en-US";
  return {
    accountId: numberOf(fieldsOf(settings.account).id),
    agent: {
      enabled: flagIn(agent, "enabled"),
      floatingInput: flagIn(agent, "isFloatingChatInputEnabled"),
      floatingInputDesktopOnly: flagIn(agent, "isFloatingChatInputDesktopOnly"),
      floatingInputId: numberOf(agent.floatingChatInputId),
      moreLikeThis: flagIn(agent, "isMoreLikeThisEnabled"),
      scopes: listOf(agent.scopes).map(textOf).filter(isPresent),
      starters: flagIn(agent, "isConversationStartersEnabled"),
      startersDesktopOnly: flagIn(agent, "isConversationStartersDesktopOnly"),
      startersInPage: flagIn(agent, "embeddedSpqEnabled"),
      startersOnCollections: flagIn(
        agent,
        "isConversationStartersCollectionPagesEnabled"
      ),
      startersOnHome: flagIn(agent, "isConversationStartersHomepageEnabled"),
    },
    agents: readAgents(settings.agents),
    apiUrl: textOf(source.chatApiUrl) ?? services.config,
    appKey: textOf(application.appKey) ?? givenKey,
    article: {
      enabled: flagIn(article, "enabled"),
      helpCenterId: numberOf(article.helpCenterId),
    },
    deactivated: isPresent(application.deactivatedDatetime),
    decoration: readDecoration(fieldsOf(settings.decoration)),
    flag: (name: string) => flags[name] === true,
    flagNumber: (name: string) => numberOf(flags[name]),
    hours: settings.businessHoursConfiguration ?? settings.businessHours,
    id: numberOf(application.id) ?? 0,
    integrationId: numberOf(application.helpdeskIntegrationId),
    languages: languages
      .map((entry) => textOf(entry.language))
      .filter(isPresent),
    name: textOf(application.name) ?? "",
    portal: readPortal(fieldsOf(source.selfServiceConfiguration)),
    portalTexts: fieldsOf(source.sspTexts),
    preferences: readPreferences(fieldsOf(settings.preferences)),
    primaryLanguage: primary,
    quickReplies: flagIn(replies, "enabled")
      ? listOf(replies.replies)
          .map((reply) => textOf(reply) ?? textOf(fieldsOf(reply).text))
          .filter(isPresent)
      : [],
    shopIntegrationId: numberOf(settings.shopHelpdeskIntegrationId),
    shopName: textOf(settings.shopName) ?? "",
    shopType: textOf(settings.shopType) ?? "",
    socketHost: textOf(source.chatWebsocketUrl) ?? "",
    startersUrl: textOf(source.chatConversationStartersApiUrl),
    texts: fieldsOf(source.texts),
    translations: fieldsOf(application.texts),
    visibility: fieldsOf(fieldsOf(settings.installation).visibility),
  };
};
export type Account = ReturnType<typeof readAccount>;

export const isConfiguration = (value: Value): value is Fields =>
  isFields(value) && isFields(value.application);
