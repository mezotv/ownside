import { sha256Hex } from "@ownside/core/digests";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf } from "@ownside/core/values";

import type { Checksums } from "./checksum.js";
import { canonical, pick, words } from "./checksum.js";

const top = words(
  `kcId subscriptionId propertyGroupId urlPattern injectionType includePatterns excludePatterns enableFeedback
  enableOnBoarding articleSearchEnabled articleProvider articleProviderDomain environments name description
  contextualSearchSetting contextualSearchTerm`
);
const progress = words(
  `enabled countArticle barBackgroundColor barFillColor barHeight barWidth textMessage textMessageColor
  textMessageFontSize progressValueType`
);
const badge = words(
  "enabled backgroundColor textColor borderColor fontSize position"
);
const panel = words(
  `contentBackgroundColor headerColor textColor hoverTextColor selectedTabHighlightColor unselectedTabColor headerText
  headerTextColor headerIcon headerFont textFont tooltipTextColor tooltipBackgroundColor badgeColor badgeTextColor
  newEngagementIcon completedEngagementIcon inProgressEngagementIcon categoryHoverStripeColor
  categoryHoverBackgroundColor categoryHoverBackgroundFill categoryHoverArrowColor submitButtonColor
  searchResultsTitleColor searchResultsSummeryColor botPosition botPositionOffsetBottom widgetHeight feedbackHeaderText
  docsSearchHeaderText showSpeechBobble showEngagementsType showCategoryIcon showEngagementsCompletedIndicator
  showEngagementsInProgressIndicator showEngagementsNotViewedIndicator engagementsTypeColor
  engagementsNotViewedIndicatorColor engagementsInProgressIndicatorColor engagementsCompletedIndicatorColor
  categoryColor showReadMore botPositionHorizontalOffset allowDismiss dismissButtonColor`
);
const tabs = words(
  `id hideSingleTab onboardingIcon feedbackIcon knowledgeBaseIcon onboardingIconColor feedbackIconColor
  knowledgeBaseIconColor onboardingTabIndex feedbackTabIndex knowledgeBaseTabIndex`
);
const button = words(
  `openStateColor closedStateColor iconCloseColor openStateIcon closedStateIcon rightPadding bottomPadding iconOpenColor
  useImage draggable imageUrl`
);
const bubble = words(
  "autoSuggestionType suggestionText completionText backgroundColor textColor"
);
const texts = words(
  `guideRedirectMessage guideRedirectConfirmButton guideRedirectCancelButton feedbackDropdownIssue
  feedbackDropdownFeatureRequest feedbackDropdownGeneralFeedback feedbackDropdownOther feedbackSubjectPlaceholder
  feedbackDescriptionPlaceholder feedbackSubmitButtonLabel feedbackThankYouMessage feedbackLeaveAnotherMessage
  knowledgeBaseBlankSearchMessage knowledgeBaseNoResultMessage knowledgeBaseInputPlaceholder knowledgeBaseFailureMessage`
);
const listed = words(
  `id kcId propertyGroupId entryType linkUrl engagementId containingListType title description sequence
  absoluteTargetUrl sdkRule category articleTitleHtml articleBodyHtml articleAuthor articleDate articleProvider
  articlePropertyGroupId knowledgeBaseReferenceId`
);

const embedOf = (value: Value): Fields => {
  const {
    elementSelector,
    horizontalAlignment,
    positionSettings,
    verticalAlignment,
  } = fieldsOf(value);
  return {
    elementSelector: pick(
      elementSelector,
      words("cssSelector type unique matchCssSelector matchTextRule textRule")
    ),
    horizontalAlignment,
    positionSettings: pick(
      positionSettings,
      words(
        "positionVertical positionHorizontal positionTopDelta positionLeftDelta"
      )
    ),
    verticalAlignment,
  };
};
/** The parts of the settings that a checksum covers. Newer ones cover more. */
const settingsOf = (config: Fields, isNewer: boolean): Fields => ({
  ...pick(config, top),
  badgeSettings: pick(config.badgeSettings, badge),
  floatingButtonSettings: pick(config.floatingButtonSettings, button),
  onBoardingSettings: pick(config.onBoardingSettings, bubble),
  progressBarSettings: pick(
    config.progressBarSettings,
    isNewer ? [...progress, "categoriesSectionTitle"] : progress
  ),
  ...(isNewer && {
    staticFields: pick(config.staticFields, texts),
    tabsSettings: pick(config.tabsSettings, tabs),
  }),
  windowSettings: {
    ...pick(
      config.windowSettings,
      isNewer
        ? [...panel, "enableOnboardingSearch", "knowledgeBaseSearchText"]
        : panel
    ),
    embedKCSettings: embedOf(fieldsOf(config.windowSettings).embedKCSettings),
  },
});
/** The parts of the content are the same for every version. */
const contentOf = ({ entries }: Fields): Fields => ({
  entries: listOf(entries)
    .map((item): Fields => ({
      ...pick(item, listed),
      category: pick(
        fieldsOf(item).category,
        words("id name subtitle showBadge")
      ),
    }))
    .toSorted((one, other) => (String(one.id) < String(other.id) ? -1 : 1)),
});
const isKnown = (
  id: string,
  forms: Fields[],
  checksums: Checksums | undefined
) => {
  const valid = checksums?.centers.get(id) ?? [];
  return forms.some((form) =>
    valid.includes(sha256Hex(JSON.stringify(canonical(form, true))))
  );
};
/** Whether the account has published a checksum for these settings. */
export const trustsSettings = (
  config: Fields,
  checksums: Checksums | undefined
) => {
  const forms = [settingsOf(config, true)];
  if (checksums?.version !== 3) {
    forms.push(settingsOf(config, false));
  }
  return isKnown(String(config.kcId), forms, checksums);
};
/** Whether the account has published a checksum for this content. */
export const trustsContent = (
  id: string,
  content: Fields,
  checksums: Checksums | undefined
) => !content.entries || isKnown(id, [contentOf(content)], checksums);
