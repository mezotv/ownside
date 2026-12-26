import { sha256Hex } from "@ownside/core/digests";
import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isFields, isPresent, listOf } from "@ownside/core/values";

export const words = (text: string) => text.trim().split(/\s+/u);
const base = words(
  "id contentType deviceType coreStyling overrideStyling engagementCoreStyling defaultLanguage deviceContentLanguagesList"
);
const timing = ["timeout", "delay"];
const themes = ["lightThemeStyle", "darkThemeStyle", "cssLibraryStyle"];
const since = (version: number, first: number, names: string[]) =>
  version >= first ? names : [];
const shadow = words("color fill offsetX offsetY blur spread");
const guideStep = words(
  `id content matchCssSelector cssSelector matchTextRule textRule backgroundType backgroundColor backgroundFill height
  width positionHorizontal positionVertical positionTopDelta positionLeftDelta sequenceNumber type navigation autoHeight
  shadow shadowSettings overlay hotspotSettings showPreviousButton autoScroll showTitle titleHtml dialogViewType barPosition
  barOffset stickToBadge style zIndex repositionInterval`
);
const navigation = words(
  "labelColor backgroundFill backgroundColor backgroundRadius nextStepUrl nextStepNewTab nextStepTrigger useElementListener nextButtonAction previousButtonAction"
);
const button = words(
  "enabled backgroundColor backgroundFill showBorder borderColor text textColor cornerRadius hoverBackgroundColor hoverBackgroundFill hoverTextColor hoverBorderColor"
);
const guide = words(
  `footer buttonType url targetUrl transitionType transitionTimeout overlayColor overlayFill modal overlayPadding steps
  widgetEnabled widgetTitle widgetDescription category endButtonText restartButtonText nextButtonText backButtonText
  getStartedButtonText skipButtonText stepCounterLabelText borderRadius completionClosingAction completionClosingRedirectUrl
  interruptClosingAction interruptClosingRedirectUrl showStepCounter skipButton startButton`
);
const slider = words(
  `defaultHeight defaultWidth transitionType interval hideNavigation cyclic overlayColor overlayFill carouselNavigation
  carouselSlideList borderRadius completionClosingAction completionClosingRedirectUrl interruptClosingAction
  interruptClosingRedirectUrl zIndex`
);
const slide = words(
  "id name state sequence backgroundType backgroundColor backgroundImage backgroundFill html height width autoHeight style"
);
const survey = words(
  `borderRadius overlayColor overlayFill viewType verticalPosition horizontalPosition positionTopDelta positionLeftDelta
  backgroundColor backgroundFill height width showContactMeMessage autoHeight showShadow showFooter mergeFirstSteps
  shadowSettings barPosition barOffset contactMeMessage footer minCharsValidationText maxCharsValidationText
  mandatoryValidationText maxAnswersValidationText minAnswersValidationText zIndex steps`
);
const question = words(
  "id type sequenceNumber height width overlayColor overlayFill verticalPosition horizontalPosition style"
);
const submit = words(
  "submitButtonTextColor submitButtonBackgroundColor submitButtonBorderColor submitButtonBorderRadius submitButtonBorderWidth"
);
const numbering = words(
  "numberColor numberSize numberFontFamily showQuestionNumber buttonText"
);
const comments = words(
  "placeholderText isCommentMandatory minCommentLength maxCommentLength"
);
const moods = ["positive", "neutral", "negative"].flatMap((mood) =>
  ["TextColor", "BackgroundColor", "BorderColor", "BorderWidth"].map(
    (part) => `${mood}Button${part}`
  )
);
const score = [
  ...question,
  ...words(
    `titleHtml textHtml buttonsTextColor buttonsBackgroundColor buttonsBorderWidth buttonsBorderColor buttonsBorderRadius
    selectedButtonsBackgroundColor selectedButtonsTextColor selectedButtonsBorderWidth selectedButtonsBorderColor
    notSatisfiedHtml satisfiedHtml detractorsComment passivesComment promotersComment showDynamicComment defaultComment
    buttonText surveyScoreType`
  ),
  ...submit,
  ...comments,
  ...moods,
];
const closing = words(
  "html closeButtonTextColor closeButtonBackgroundColor closeButtonBorderRadius closeButtonBorderWidth closeButtonBorderColor closeButtonBorderText buttonText"
);

export const pick = (value: Value, names: readonly string[]): Fields => {
  const known = new Set(names);
  return Object.fromEntries(
    Object.entries(fieldsOf(value)).filter(([name]) => known.has(name))
  );
};
const sortedList = (value: Value) =>
  listOf(value).toSorted((first, last) =>
    String(first) < String(last) ? -1 : Number(String(first) > String(last))
  );
const placedById = (list: Fields[]) =>
  list.toSorted((first, last) => (String(first.id) < String(last.id) ? -1 : 1));
const withLanguages = (fields: Fields): Fields => ({
  ...fields,
  deviceContentLanguagesList: sortedList(fields.deviceContentLanguagesList),
});
const buttonOf = (value: Value, version: number): Fields => ({
  ...pick(value, button),
  ...(version >= 5 && { brandKitClassName: fieldsOf(value).className }),
});
const guideStepOf = (value: Value): Fields => {
  const step = fieldsOf(value);
  const rule = pick(step.textRule, ["operator", "values"]);
  return {
    ...pick(step, guideStep),
    hotspotSettings: pick(
      step.hotspotSettings,
      words(
        "spotColor spotSize animationColor animationDelay animationDuration animationCount"
      )
    ),
    navigation: pick(step.navigation, navigation),
    overlay: pick(step.overlay, words("color fill modal padding blockElement")),
    shadowSettings: pick(step.shadowSettings, shadow),
    textRule: rule.values ? { ...rule, values: sortedList(rule.values) } : rule,
  };
};
const surveyStepOf = (value: Value, version: number): Fields => {
  const step = fieldsOf(value);
  const page = since(version, 3, ["surveyPageId"]);
  switch (step.type) {
    case "CONTENT": {
      return pick(step, [...question, ...closing, ...page]);
    }
    case "SCORE":
    case "BOOLEAN": {
      return pick(step, score);
    }
    case "DYNAMIC_RATING_STEP": {
      return pick(step, [
        ...score,
        ...words(
          "surveyPageId minAnswer maxAnswer showQuestionNumber numberColor numberSize numberFontFamily"
        ),
      ]);
    }
    case "OPEN_TEXT": {
      return pick(step, [
        ...question,
        "question",
        ...submit,
        ...numbering,
        ...comments,
        ...page,
      ]);
    }
    case "MULTIPLE_CHOICE_QUESTION": {
      const names = words(
        "surveyPageId question answers maxSelectionNumber minSelectionNumber"
      );
      return {
        ...pick(step, [...question, ...names, ...submit, ...numbering]),
        answers: listOf(step.answers).map((answer) =>
          pick(answer, ["id", "text", "sequenceNumber"])
        ),
      };
    }
    default: {
      return step;
    }
  }
};
const surveyOf = (content: Fields, version: number) => {
  const pages = version >= 3 && {
    surveyPages: placedById(
      listOf(content.surveyPages).map((page): Fields => ({
        ...pick(
          page,
          words(
            "id title sequenceNumber height width verticalPosition horizontalPosition style"
          )
        ),
        buttonSetting: buttonOf(fieldsOf(page).buttonSetting, version),
      }))
    ),
  };
  return withLanguages({
    ...pick(content, [
      ...base,
      ...survey,
      ...since(version, 3, ["contentSubType", "orientation"]),
      ...since(version, 4, timing),
      ...since(version, 5, themes),
    ]),
    shadowSettings: pick(content.shadowSettings, shadow),
    steps: placedById(
      listOf(content.steps).map((step) => surveyStepOf(step, version))
    ),
    ...pages,
  });
};
/** The parts of an engagement that its checksum covers. */
const covered = (content: Fields, version: number): Fields => {
  const extra = [...since(version, 4, timing), ...since(version, 5, themes)];
  switch (content.contentType) {
    case "IN_APP_DIALOG": {
      const names = [...base, "htmlElements", "htmlLangAddition", ...extra];
      return withLanguages(pick(content, names));
    }
    case "IN_APP_GUIDE": {
      return withLanguages({
        ...pick(content, [...base, ...guide, ...extra]),
        category: pick(content.category, ["name"]),
        skipButton: buttonOf(content.skipButton, version),
        startButton: buttonOf(content.startButton, version),
        steps: placedById(
          listOf(content.steps).map((step) => guideStepOf(step))
        ),
      });
    }
    case "IN_APP_CAROUSEL": {
      const names = words(
        "arrowType color backgroundColor backgroundRadius horizontalOffset verticalOffset hidden"
      );
      const given = fieldsOf(content.carouselNavigation);
      return withLanguages({
        ...pick(content, [...base, ...slider, ...extra]),
        carouselNavigation: {
          ...pick(given, names),
          lastSlideSettings: pick(
            given.lastSlideSettings,
            words("checkmarkType color backgroundColor")
          ),
        },
        carouselSlideList: placedById(
          listOf(content.carouselSlideList).map((item) => pick(item, slide))
        ),
      });
    }
    default: {
      return String(content.contentType).endsWith("_SURVEY") ||
        content.contentType === "IN_APP_SURVEY_NPS"
        ? surveyOf(content, version)
        : content;
    }
  }
};
/** Older checksums cover everything, with the steps in their order. */
const ordered = (content: Fields): Fields => {
  const [name, key] =
    content.contentType === "IN_APP_CAROUSEL"
      ? ["carouselSlideList", "sequence"]
      : ["steps", "sequenceNumber"];
  const list = content[name];
  return Array.isArray(list)
    ? {
        ...content,
        [name]: listOf(list).toSorted(
          (first, last) =>
            Number(fieldsOf(first)[key]) - Number(fieldsOf(last)[key])
        ),
      }
    : content;
};
/** Put all fields in one order. Only knowledge centers keep empty ones. */
export const canonical = (value: Value, keepsEmpty = false): Value => {
  if (Array.isArray(value)) {
    return listOf(value).map((item) => canonical(item, keepsEmpty));
  }
  if (!isFields(value)) {
    return value;
  }
  const names = Object.keys(value)
    .filter((name) => keepsEmpty || isPresent(value[name]))
    .toSorted();
  return Object.fromEntries(
    names.map((name) => [name, canonical(value[name], keepsEmpty)])
  );
};
const hashed = (content: Fields, version: number, isMapped: boolean) => {
  const fields =
    version <= 2 && !isMapped ? ordered(content) : covered(content, version);
  return JSON.stringify(canonical(fields)).replaceAll(
    /(?<whole>\d+)\.0/gu,
    "$<whole>"
  );
};

/** The checksums that an account publishes for its engagements. */
export interface Checksums {
  /** For each knowledge center of the first generation. */
  centers: Map<string, Value[]>;
  engagements: Map<string, Value>;
  isMapped: boolean;
  version: number;
}
export const checksumsOf = (value: Value): Checksums => {
  const {
    botChecksums,
    checksumVersion,
    engFieldMappingEnabled,
    engagementChecksums,
  } = fieldsOf(value);
  return {
    centers: new Map(
      listOf(botChecksums).map((item) => {
        const { botId, validConfigChecksums, validContentChecksums } =
          fieldsOf(item);
        return [
          String(botId),
          [...listOf(validContentChecksums), ...listOf(validConfigChecksums)],
        ];
      })
    ),
    engagements: new Map(
      listOf(engagementChecksums).map((item) => {
        const { engagementId, validChecksums } = fieldsOf(item);
        return [String(engagementId), validChecksums];
      })
    ),
    isMapped: Boolean(engFieldMappingEnabled),
    version: Number(checksumVersion),
  };
};
const missing =
  "Engagement checksum is invalid since there is URL configured but no checksum to validated against";
/** Say why the content of an engagement cannot be trusted. */
export const checksumFault = (
  id: string,
  content: Fields,
  checksums: Checksums | undefined
) => {
  const type = "MISSING_CHECKSUM_FOR_ENGAGEMENT";
  if (!checksums) {
    return { message: missing, type };
  }
  const valid = checksums.engagements.get(id);
  if (!Array.isArray(valid) || valid.length === 0) {
    return { message: `${missing}, array is empty`, type };
  }
  const text = hashed(content, checksums.version, checksums.isMapped);
  const actual = sha256Hex(text);
  return valid.includes(actual)
    ? undefined
    : {
        message: `the engagement checksum is invalid, js checksum:${actual}. engagement checksums: ${JSON.stringify(valid)} the engagement checksum was done on: ${text}`,
        type: "CHECKSUM_MISMATCH",
      };
};
