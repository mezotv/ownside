import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isNumber, isText, textOf } from "@ownside/core/values";

import type { Anchoring, CenterConfig } from "./kc-config.js";
import { amountOf, isAcross, isDown } from "./kc-config.js";
import { recordsOf } from "./kc-content.js";
import { ruleOf } from "./selectors.js";
import type { Settings } from "./settings.js";

const usualHeight = 500;
const usualWidth = 400;
const usualIcon = 40;
/** The button is this much wider than the icon in it. */
const buttonScale = 1.45;
const topLayer = 2_147_483_000;
const textsOf = (value: Value) => textOf(value) ?? "";
const patternsOf = (value: Value) =>
  Array.isArray(value) ? value.map(String) : [];

/** The rule for a text is an object here, where guides keep it as JSON. */
const elementOf = (value: Value) => {
  const rule = fieldsOf(value);
  return ruleOf({ ...rule, htmlTextRule: rule.textRule }) ?? {};
};
const anchorOf = (
  look: Fields,
  settings: Settings,
  zIndex: number
): Anchoring | undefined => {
  if (settings.text("kcDisplayType") !== "embedded") {
    return;
  }
  const place = fieldsOf(look.embedKCSettings);
  const point = fieldsOf(place.positionSettings);
  const kind = settings.text("kcPositionType");
  const { horizontalAlignment, verticalAlignment } = place;
  const { positionHorizontal, positionVertical } = point;
  return {
    align: {
      across: isAcross(horizontalAlignment) ? horizontalAlignment : "LEFT",
      down: isDown(verticalAlignment) ? verticalAlignment : "TOP",
    },
    element: elementOf(place.elementSelector),
    kind: kind === "fixed" || kind === "absolute" ? kind : "injection",
    offset: {
      left: amountOf(point.positionLeftDelta, 0),
      top: amountOf(point.positionTopDelta, 0),
    },
    point: {
      across: isAcross(positionHorizontal) ? positionHorizontal : "CENTER",
      down: isDown(positionVertical) ? positionVertical : "BOTTOM",
    },
    zIndex,
  };
};
const searchOf = (config: Fields): Fields => {
  const look = fieldsOf(config.windowSettings);
  const words = fieldsOf(config.staticFields);
  const { enabled, searchBar, searchText, tabs } = fieldsOf(
    config.searchSettings
  );
  const names = fieldsOf(tabs);
  const { articleProvider } = config;
  return {
    // A search in a tab of its own does not say who searches.
    hidesEmail: !enabled,
    isOwnOnly:
      Boolean(enabled) &&
      (!articleProvider || articleProvider === "ARTICLE_PROVIDER_UNDEFINED"),
    knowledgeBase: { articleProvider: config.articleProvider },
    searchResultTab: {
      allResultsTabName: textOf(names.allTabText) || "All",
      articleTab: { name: textOf(names.articleTabText) || "Articles" },
      communityTab: { name: "Community", sequence: 1 },
      engagementTab: { name: textOf(names.engTabText) || "Engagements" },
      linksTab: { name: textOf(names.linkTabText) || "Links" },
    },
    searchText: {
      emptySearchMessage:
        textOf(searchText) ||
        textOf(look.knowledgeBaseSearchText) ||
        "Type something in the search box.",
      helpText:
        textOf(fieldsOf(searchBar).placeholderText) ||
        textOf(words.knowledgeBaseInputPlaceholder) ||
        "Search...",
      noResultsText: textOf(words.knowledgeBaseNoResultMessage) || "No results",
    },
  };
};
const feedbackOf = (config: Fields): Fields => {
  const { ackText, backButtonText, description, subject, submitButton } =
    fieldsOf(config.feedbackSettings);
  const words = fieldsOf(config.staticFields);
  const pick = (own: Value, name: string, usual: string) =>
    textOf(own) || textOf(words[name]) || usual;
  return {
    acknowledgmentPage: {
      buttonLabel: pick(
        backButtonText,
        "feedbackLeaveAnotherMessage",
        "Send another feedback"
      ),
      image: true,
      title: pick(
        ackText,
        "feedbackThankYouMessage",
        "Thank you for your feedback"
      ),
    },
    feedbackPage: {
      areLabelsOptional: true,
      buttonLabel: pick(
        fieldsOf(submitButton).text,
        "feedbackSubmitButtonLabel",
        "Submit"
      ),
      descriptionPlaceholderText: pick(
        description,
        "feedbackDescriptionPlaceholder",
        "Describe your issue and share your thoughts..."
      ),
      isCategoryPreset: true,
      labelsPlaceholderText:
        textOf(words.feedbackLabelsDropdownPlaceholder) || "Select labels...",
      subjectPlaceholderText: pick(
        subject,
        "feedbackSubjectPlaceholder",
        "Subject..."
      ),
    },
    feedbackType: {
      title: textOf(fieldsOf(config.windowSettings).feedbackHeaderText),
      view: "CARD",
    },
    kcFeedbackCategories: config.kcFeedbackCategories,
  };
};
const communityOf = (value: Value): Fields => {
  const { enableCommunitySearch, textSubtitle, textTitle } = fieldsOf(value);
  return {
    cardType: {
      subtitle:
        textOf(textSubtitle) ||
        "Have a look at the content from our new integration.",
      title: textOf(textTitle) || "Content from Community",
    },
    enabled: enableCommunitySearch,
  };
};

/** Read the settings of a knowledge center of the first generation. */
export const firstConfigOf = (
  config: Fields,
  settings: Settings
): CenterConfig => {
  const look = fieldsOf(config.windowSettings);
  const button = fieldsOf(config.floatingButtonSettings);
  const badge = fieldsOf(config.badgeSettings);
  const hint = fieldsOf(config.onBoardingSettings);
  const { imageUrl } = button;
  const layer = look.zindex ?? look.zIndex;
  const zIndex = amountOf(layer, topLayer);
  return {
    anchor: anchorOf(look, settings, amountOf(layer, 99_998)),
    articleProvider: config.articleProviderDown
      ? undefined
      : textOf(config.articleProvider),
    bubble:
      look.showSpeechBobble && hint.suggestionText
        ? {
            backgroundColor: hint.backgroundColor,
            content: hint.suggestionText,
            textColor: hint.textColor,
          }
        : undefined,
    community: communityOf(config.communitySettings),
    customEmbed: {},
    excluded: patternsOf(config.excludePatterns),
    feedback: feedbackOf(config),
    greeting: textsOf(look.headerText),
    height: amountOf(look.widgetHeight, usualHeight),
    icons:
      button.useImage && isText(imageUrl)
        ? new Map([["BADGE", imageUrl]])
        : new Map<string, string>(),
    id: String(config.kcId),
    included: patternsOf(config.includePatterns),
    isFirst: true,
    isLauncherHidden: false,
    // The original reads this setting, but leaves the panel closed.
    isOpen: false,
    isResizable: Boolean(look.resizable),
    labels: config.labels,
    launcher: {
      horizontal: amountOf(look.botPositionHorizontalOffset, 20),
      isDraggable: Boolean(button.draggable),
      isLeft: look.botPosition === "LEFT",
      size: amountOf(button.iconSize, usualIcon) * buttonScale,
      vertical: amountOf(look.botPositionOffsetBottom, 20),
    },
    notifications: badge.enabled ? badge : undefined,
    search: searchOf(config),
    subtext: "",
    texts: {
      ...fieldsOf(config.staticFields),
      feedbackTitle: look.feedbackHeaderText,
    },
    theme: {
      accentColor: look.selectedTabHighlightColor ?? button.openStateColor,
      backgroundColor: look.contentBackgroundColor,
      textColors: {
        bodyColor: look.textColor,
        subtitleColor: look.searchResultsSummeryColor,
        titleColor: look.textColor,
      },
      typography: {
        bodyFontFamily: look.textFont,
        headerFontFamily: look.headerFont,
      },
    },
    width: amountOf(look.widgetWidth, usualWidth),
    zIndex,
  };
};

const articleOf = (entry: Fields): Fields => ({
  articleId: entry.articleId,
  author: entry.articleAuthor,
  bodyHtml: entry.articleBodyHtml,
  date: entry.articleDate,
  isCard: entry.articleViewType === "CARD_VIEW",
  // Not part of the content of the account, but of its article provider.
  isExternal: entry.containingListType === "EXT_ARTICLE",
  knowledgeBaseReferenceId: entry.knowledgeBaseReferenceId,
  linkUrl: entry.linkUrl,
  ownerId: entry.articlePropertyGroupId,
  propertyGroupId: entry.propertyGroupId,
  provider: entry.articleProvider,
  titleHtml: entry.articleTitleHtml,
});
/** A category can keep its entries out of the counts. */
const isCounted = ({ category }: Fields) => {
  const { id, showBadge } = fieldsOf(category);
  return !id || Boolean(showBadge);
};
const entryFrom = (entry: Fields, hidesSummary: boolean): Fields => ({
  ...entry,
  article: articleOf(entry),
  description:
    entry.entryType === "KNOWLEDGE_BASE_ARTICLE" && !hidesSummary
      ? entry.description
      : "",
  displayName: entry.title,
  entryType:
    fieldsOf(entry.kcLink).type === "FUNC" ? "FUNC_CALL" : entry.entryType,
  viewStatus: isCounted(entry) ? entry.engagementViewStatus : "SEEN",
});
const isListed = ({ enabled }: Fields) => Boolean(enabled);
const placeOf = ({ sequence }: Fields) => (isNumber(sequence) ? sequence : 0);
const placedOf = ({ id, sequence }: Fields): Fields => ({ id, sequence });

/** Entries of a category stand together, where the first of them stands. */
const contentIn = (entries: Fields[]): Fields[] => {
  const byName = Map.groupBy(entries, ({ category }) =>
    textsOf(fieldsOf(category).name)
  );
  return [...byName].map(([name, items]): Fields => {
    const contentEntries = items.map((item) => placedOf(item));
    const [first = {}] = items;
    const { id } = fieldsOf(first.category);
    return name
      ? {
          category: { id: id || name, sequence: placeOf(first) },
          contentEntries,
        }
      : { contentEntries };
  });
};
const categoriesIn = (entries: Fields[]) =>
  entries
    .map(({ category }) => fieldsOf(category))
    .filter(({ name }) => Boolean(name))
    .map((category): Fields => ({
      ...category,
      id: category.id || category.name,
    }));
const progressOf = (config: Fields, entries: Fields[]): Fields => {
  const { progressValueType, textMessage } = fieldsOf(
    config.progressBarSettings
  );
  const counted = entries.filter(
    ({ category, engagementViewStatus, entryType }) =>
      !fieldsOf(category).name &&
      Boolean(engagementViewStatus) &&
      entryType !== "FUNC_CALL" &&
      entryType !== "LINK"
  );
  return {
    done: counted.filter(
      ({ engagementViewStatus }) => engagementViewStatus === "COMPLETED"
    ).length,
    text: textMessage,
    total: counted.length,
    unit: progressValueType,
  };
};
/** Which entries a recommendation lists stands with each entry. */
const recommendedIn = (entries: Fields[], id: Value) =>
  entries.flatMap((entry) =>
    recordsOf(entry.recommendationRuleSets)
      .filter((set) => set.id === id)
      .map(({ sequence }): Fields => ({ id: entry.id, sequence }))
  );

const has = (isWanted: Value, widgetType: string): Fields[] =>
  isWanted ? [{ id: widgetType, widgetType }] : [];
/** Turn the content of the first generation into that of the second. */
export const firstContentOf = (answer: Fields, config: Fields): Fields => {
  const entries = recordsOf(answer.entries).filter((entry) => isListed(entry));
  const suggestions = fieldsOf(config.recommendationSettings);
  const sets = recordsOf(answer.recommendationRuleSets);
  const look = fieldsOf(config.windowSettings);
  const hidesSummary = Boolean(look.hideArticleSummary);
  return {
    categories: categoriesIn(entries),
    contentGroups: [
      {
        content: contentIn(entries),
        id: "CONTENT_GROUP",
        layout: "WHOLE",
        showImageIcon: look.showEngagementsType,
        widgetId: "CONTENT_GROUP",
      },
    ],
    entries: entries.map((entry) => entryFrom(entry, hidesSummary)),
    progress: progressOf(config, entries),
    recommendations: sets.map(({ id, ruleSets }, sequence) => ({
      content: [{ contentEntries: recommendedIn(entries, id) }],
      id,
      layout: "LIST",
      ruleSets,
      sequence,
      subtitle:
        suggestions.subtitle ||
        "Kickstart your work with these specially curated content for you.",
      title: suggestions.title || "Recommended Articles and Guides",
    })),
    userData: answer.userData,
    widgets: [
      ...has(config.articleSearchEnabled, "SEARCH"),
      ...has(
        fieldsOf(config.communitySettings).enableCommunitySearch,
        "COMMUNITY"
      ),
      ...has(suggestions.enabled && sets.length > 0, "RECOMMENDATION"),
      ...has(
        config.enableOnBoarding && fieldsOf(config.progressBarSettings).enabled,
        "PROGRESS"
      ),
      ...has(config.enableOnBoarding, "CONTENT_GROUP"),
      ...has(config.enableFeedback, "FEEDBACK"),
    ].map((widget, sequence): Fields => ({ ...widget, sequence })),
  };
};
