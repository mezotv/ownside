import type {
  DisplaySettings,
  DisplayType,
  InAppMessage,
  ShownMessage,
  StepDisplay,
} from "./types.js";

const defaultWidth = 414;
const defaultOverlay = "#00000033";
const defaultArrow = "#fff";

/** Places on the page that this package creates itself. */
export const overlayPlaces = {
  bottomCenter: "x-gist-floating-bottom",
  bottomLeft: "x-gist-floating-bottom-left",
  bottomRight: "x-gist-floating-bottom-right",
  topCenter: "x-gist-floating-top",
  topLeft: "x-gist-floating-top-left",
  topRight: "x-gist-floating-top-right",
};
const ownPlaces = new Set([
  "x-gist-top",
  "x-gist-bottom",
  ...Object.values(overlayPlaces),
]);
const widePlaces = new Set([
  "x-gist-top",
  "x-gist-bottom",
  "x-gist-floating-top",
  "x-gist-floating-bottom",
]);

export const isOwnPlace = (id: string | null | undefined) =>
  ownPlaces.has(id ?? "");
/** These places take the whole width of the page. */
export const isWidePlace = (id: string | null | undefined) =>
  widePlaces.has(id ?? "");
export const placeOf = (position: string | undefined) =>
  new Map(Object.entries(overlayPlaces)).get(position ?? "") ??
  overlayPlaces.topCenter;

const stepsOf = ({ displaySettings }: InAppMessage): StepDisplay[] =>
  Array.isArray(displaySettings) ? displaySettings : [];
/** The settings of the saved step, or of the first one. */
const currentStep = (message: InAppMessage) => {
  const steps = stepsOf(message);
  const saved =
    message.savedStepName &&
    steps.find(
      (step) => step.stepName === message.savedStepName && step.displaySettings
    );
  return (saved || steps[0])?.displaySettings;
};

/** Read how a message wants to show. */
export const readDisplay = (message: InAppMessage) => {
  const gist = message.properties?.gist ?? {};
  const width = gist.messageWidth ?? 0;
  return {
    arrowColor:
      gist.tooltipArrowColor ||
      currentStep(message)?.tooltipArrowColor ||
      defaultArrow,
    elementId: gist.elementId || "",
    embedFrequency: gist.embed?.frequency ?? "always",
    exitClick: Boolean(gist.exitClick),
    hasOwnWidth: width > 0,
    isEmbed: Boolean(message.embedId),
    isInline: Boolean(gist.elementId && !gist.tooltipPosition),
    logsEmbedView: Boolean(gist.embed?.logView),
    overlayColor: gist.overlayColor || defaultOverlay,
    persistent: Boolean(gist.persistent),
    position: gist.position || "",
    routeRule: gist.routeRuleWeb || "",
    scale: Boolean(gist.scale),
    tooltipPosition: gist.tooltipPosition,
    width: width > 0 ? width : defaultWidth,
  };
};
export type Display = ReturnType<typeof readDisplay>;

export const displayType = ({
  elementId,
  overlay,
  tooltipPosition,
}: InAppMessage): DisplayType => {
  if (tooltipPosition) {
    return "tooltip";
  }
  if (overlay || !elementId) {
    return "modal";
  }
  return isOwnPlace(elementId) ? "overlay" : "inline";
};

const movesModal = (
  message: InAppMessage,
  display: Display,
  wanted: DisplaySettings
) =>
  (message.position || "center") !== (wanted.modalPosition || "center") ||
  display.exitClick !== (wanted.dismissOutsideClick ?? false) ||
  display.overlayColor !== (wanted.overlayColor ?? defaultOverlay);
const movesTooltip = (
  message: InAppMessage,
  display: Display,
  wanted: DisplaySettings
) =>
  message.tooltipPosition !== wanted.tooltipPosition ||
  message.elementId !== wanted.elementSelector ||
  (wanted.tooltipArrowColor !== undefined &&
    display.arrowColor !== wanted.tooltipArrowColor);

/** Whether a message must load again to follow new display settings. */
export const needsReload = (message: InAppMessage, wanted: DisplaySettings) => {
  const type = wanted.displayType;
  if (type === undefined) {
    return false;
  }
  if (displayType(message) !== type) {
    return true;
  }
  const display = readDisplay(message);
  const place = placeOf(wanted.overlayPosition);
  const moved = {
    inline: () => message.elementId !== wanted.elementSelector,
    modal: () => movesModal(message, display, wanted),
    overlay: () => message.elementId !== place,
    tooltip: () => movesTooltip(message, display, wanted),
  };
  if (moved[type]()) {
    return true;
  }
  return (
    !(type === "overlay" && isWidePlace(place)) &&
    display.width !== (wanted.maxWidth ?? defaultWidth)
  );
};

/** Change where a message shows. The message has to load again after this. */
export const applyDisplay = (
  message: InAppMessage,
  wanted: DisplaySettings
) => {
  message.properties ??= {};
  message.properties.gist ??= {};
  const { gist } = message.properties;
  const type = wanted.displayType;
  if (type) {
    delete message.tooltipPosition;
    delete gist.tooltipPosition;
    message.overlay = type === "modal";
    message.position =
      type === "modal" ? wanted.modalPosition || "center" : null;
    message.elementId = {
      inline: wanted.elementSelector ?? null,
      modal: null,
      overlay: placeOf(wanted.overlayPosition),
      tooltip: wanted.elementSelector ?? null,
    }[type];
    gist.position = message.position;
    gist.elementId = message.elementId;
    if (type !== "tooltip") {
      delete gist.tooltipArrowColor;
    }
  }
  if (type === "tooltip") {
    if (wanted.tooltipPosition) {
      message.tooltipPosition = wanted.tooltipPosition;
      gist.tooltipPosition = wanted.tooltipPosition;
    }
    if (wanted.tooltipArrowColor !== undefined) {
      gist.tooltipArrowColor = wanted.tooltipArrowColor;
    }
  }
  delete gist.messageWidth;
  delete gist.overlayColor;
  delete gist.exitClick;
  if (!isWidePlace(message.elementId) && (wanted.maxWidth ?? 0) > 0) {
    gist.messageWidth = wanted.maxWidth ?? defaultWidth;
  }
  if (wanted.overlayColor !== undefined) {
    gist.overlayColor = wanted.overlayColor;
  }
  if (wanted.dismissOutsideClick !== undefined) {
    gist.exitClick = wanted.dismissOutsideClick;
  }
};

export const frameId = ({ instanceId }: ShownMessage) => `gist-${instanceId}`;
export const findFrame = (message: ShownMessage) =>
  document.querySelector<HTMLIFrameElement>(`iframe#${frameId(message)}`);
