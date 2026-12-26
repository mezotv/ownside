import type { Fields } from "@ownside/core/values";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";

import type { EngagementTools } from "./engagement-tools.js";
import type { Engagement, StepPlace } from "./engagement.js";
import { publicFacts } from "./engagement.js";
import type { GuideRoutes } from "./guide-routes.js";
import { canVisit } from "./navigation.js";
import { decoded } from "./text.js";
import { resolveAddress } from "./url-placeholders.js";

const prefix = "pxCustomButton-";
const interactions = new Map(
  Object.entries({
    KC_BOT: "Knowledge Center Action",
    NAVIGATION: "Engagement Navigation",
    URL_REDIRECTION: "URL Redirection",
    USER_ATTRIBUTE: "Update User Attribute",
  })
);
const moves = new Map(
  Object.entries({
    END: "End Guide",
    GO_TO_STEP: "Go to Step",
    NEXT: "Next Step",
    PREVIOUS: "Previous Step",
    SKIP: "Skip",
    START_OVER: "Start Over",
  })
);
/** What the buttons of a step can do with its guide. */
export interface GuideMoves {
  close: () => void;
  next: (action: Fields) => void;
  previous: (usesHistory: boolean) => void;
  startOver: (isReplacing: boolean) => void;
  /** Follow the branch of a button. */
  take: (button: string) => void;
}

/** Whether a button leads to another address. */
export const isRedirect = ({ actionType, onNavigationNextAction }: Fields) =>
  actionType === "URL_REDIRECTION" ||
  (actionType === "NAVIGATION" && onNavigationNextAction === "URL_REDIRECTION");
const targetOf = ({ url }: Fields) =>
  resolveAddress(window.location.href, textOf(url) ?? "");
const valueOf = (action: Fields) => {
  switch (action.actionType) {
    case "URL_REDIRECTION": {
      return targetOf(action);
    }
    case "KC_BOT": {
      return action.articleId || "OPEN_BOT";
    }
    case "NAVIGATION": {
      return action.navigationType;
    }
    default: {
      return action.attributeValue;
    }
  }
};
const pressed = (id: string, action: Fields) => ({
  actions: [
    { actionIndex: action.sequenceNumber, actionValue: valueOf(action) },
  ],
  id,
});
const factsOf = (engagement: Engagement, id: string, action: Fields) => {
  const facts = {
    ...publicFacts(
      engagement,
      interactions.get(String(action.actionType)) ?? ""
    ),
    customButtonId: id,
  };
  switch (action.actionType) {
    case "NAVIGATION": {
      return { ...facts, actionType: moves.get(String(action.navigationType)) };
    }
    case "KC_BOT": {
      const { articleId } = action;
      return {
        ...facts,
        actionType: articleId ? "Open Article" : "Open Bot",
        articleId,
      };
    }
    case "USER_ATTRIBUTE": {
      const { attributeName, attributeValue } = action;
      return { ...facts, attributeName, attributeValue };
    }
    default: {
      return facts;
    }
  }
};

/** Make the buttons that the account drew in a step work. */
export const connectButtons = (
  root: ParentNode,
  engagement: Engagement,
  { place, settings: { customAction } }: { place: StepPlace; settings: Fields },
  {
    guide,
    routes,
    tools,
  }: {
    guide: GuideMoves;
    routes: GuideRoutes;
    tools: EngagementTools;
  },
  signal: AbortSignal
) => {
  const { host, reporter } = tools;
  const buttons = listOf(customAction).map((item) => fieldsOf(item));
  const follow = (id: string, action: Fields) => {
    const target = targetOf(action);
    if (!canVisit(target)) {
      return;
    }
    const address = reporter.buttonLink(
      engagement,
      place,
      pressed(id, action),
      target
    );
    routes.go(address, {
      isNewTab: Boolean(action.openNewTab),
      isReplacing: routes.isInPage,
    });
  };
  const move = (id: string, action: Fields) => {
    switch (action.navigationType) {
      case "NEXT": {
        guide.next(action);
        break;
      }
      case "GO_TO_STEP": {
        guide.take(id);
        break;
      }
      case "PREVIOUS": {
        guide.previous(Boolean(action.useBrowsingHistory));
        break;
      }
      case "START_OVER": {
        guide.startOver(Boolean(action.useBrowsingHistory));
        break;
      }
      default: {
        if (action.navigationType === "END" && isRedirect(action)) {
          follow(id, action);
        } else {
          guide.close();
        }
      }
    }
  };
  const act = (id: string, action: Fields) => {
    const { attributeName, attributeValue } = action;
    switch (action.actionType) {
      case "NAVIGATION": {
        move(id, action);
        return;
      }
      case "URL_REDIRECTION": {
        if (action.closeEngagement) {
          guide.close();
        }
        follow(id, action);
        return;
      }
      case "KC_BOT": {
        host.hub.emit("openArticle", action.articleId);
        break;
      }
      case "USER_ATTRIBUTE": {
        host.setUser({ [String(attributeName)]: attributeValue });
        break;
      }
      // no default
    }
    if (action.closeEngagement) {
      guide.close();
    }
  };
  const press = (id: string, button: Fields, action: Fields) => {
    if (!isRedirect(action)) {
      reporter.customButton(engagement, place, pressed(id, action));
    }
    act(id, action);
    if (button.elementType !== "CUSTOM_BUTTON") {
      return;
    }
    const address =
      action.actionType === "URL_REDIRECTION"
        ? decoded(textOf(action.url) ?? "")
        : "";
    const facts = factsOf(engagement, id, action);
    for (const name of ["customButtonClick", "CUSTOM_BUTTON_CLICK"]) {
      host.hub.emit(name, address, facts, { stepId: place.id });
    }
  };
  for (const element of root.querySelectorAll(`button[id^="${prefix}"]`)) {
    const id = element.id.slice(prefix.length);
    const button = buttons.find(({ elementId }) => elementId === id);
    const [first] = listOf(button?.actionConfigs);
    if (button && first) {
      element.addEventListener(
        "click",
        () => press(id, button, fieldsOf(first)),
        { signal }
      );
    }
  }
};
