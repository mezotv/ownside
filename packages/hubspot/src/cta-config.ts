import { fieldsOf, isNumber, numberOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** Where and how a call to action appears. */
export const kindOf = (config: Fields) => textOf(config.containerType) ?? "";
export const stylesOf = (config: Fields) => fieldsOf(config.containerStyles);
export const positionOf = (config: Fields) =>
  textOf(stylesOf(config).position) ?? "";
export const idOf = (config: Fields) => Number(config.contentModelId);
/** The visitor belongs to the audience of the call to action. */
export const hasAudience = (config: Fields) => Number(config.specificity) > 0;
export const isEmbedded = (config: Fields) => kindOf(config) === "EMBEDDED";
/** A button that floats above the page, and that visitors cannot close. */
export const isFloating = (config: Fields) =>
  "isDismissable" in config &&
  kindOf(config) === "SLIDE_IN" &&
  !config.isDismissable;
/** An account may test variants, or adapt the content to the visitor. */
export const isVariable = (config: Fields | undefined) =>
  Boolean(config?.isActiveAbTest || config?.isPersonalizationEnabled);

export const followsContent = (styles: Fields) =>
  Boolean(styles.scaleHeightToFitContent) || Boolean(styles.isSingleModuleOnly);
const lengthOf = (value: Value) => {
  const { units, value: amount } = fieldsOf(value);
  const size = numberOf(amount) || 5;
  return `${units === "px" ? Math.max(size, 5) : size}${textOf(units) ?? ""}`;
};
export const containerLook = ({ height, width }: Fields) => ({
  height: lengthOf(height),
  width: lengthOf(width),
});
const colorOf = (color: Value, opacity: number) => {
  const digits = (textOf(color) ?? "").replace("#", "");
  const full =
    digits.length === 3
      ? [...digits].map((digit) => digit.repeat(2)).join("")
      : digits;
  const channels = [0, 2, 4].map((start) =>
    Number(`0x${full.slice(start, start + 2)}`)
  );
  return `rgba(${channels.join(", ")}, ${opacity})`;
};
type LookName = "border" | "borderRadius" | "boxShadow";
export const frameLook = ({ border, borderRadius, boxShadow }: Fields) => {
  const look: Partial<Record<LookName, string>> = {};
  const { color, opacity, style, width } = fieldsOf(border);
  if (width) {
    const { units, value } = fieldsOf(width);
    look.border = `${value}${units} ${style} ${colorOf(color, Number(opacity) / 100)}`;
  }
  const shadow = textOf(fieldsOf(boxShadow).css);
  if (shadow) {
    look.boxShadow = shadow.split(":")[1] ?? "";
  }
  const { units, value } = fieldsOf(borderRadius);
  if (isNumber(value) || textOf(value)) {
    look.borderRadius = `${value}${units}`;
  }
  return look;
};

/** What the page and its address say about previews. */
export interface CtaVisit {
  email: string | undefined;
  isMobile: boolean;
  isPreview: boolean;
  isScheduled: boolean;
  previewId: number | undefined;
  url: string;
  versionId: number | undefined;
}
export const isMobileBrowser = () =>
  /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/iu.test(
    navigator.userAgent
  );
export const readVisitOf = (): CtaVisit => {
  const query = new URLSearchParams(location.search);
  const isPublished = query.has("publishedPreview");
  const previewId = query.get("previewInteractiveId");
  const versionId = query.get("versionId");
  const isPreview = isPublished || previewId !== null;
  return {
    email: (isPreview && query.get("email")) || undefined,
    isMobile: isMobileBrowser(),
    isPreview,
    isScheduled: isPublished || query.get("previewScheduled") === "true",
    previewId: previewId === null ? undefined : Number(previewId),
    url: location.href,
    versionId:
      (isPublished && -1) || (versionId ? Number(versionId) : undefined),
  };
};

export interface CtaPlace {
  /** Facts from the tracker. */
  analytics: () => Fields;
  api: string;
  /** Features that HubSpot has turned on for the account. */
  gates: ReadonlySet<string>;
  portalId: string;
  sites: string;
  visit: () => CtaVisit;
}
/** An address of HubSpot's API for calls to action. */
export const apiAddress = (
  { analytics, api, portalId, visit }: CtaPlace,
  path: string,
  ids: readonly number[],
  more: Record<string, string> = {}
) => {
  const url = new URL(`${api}/web-interactives/public/v1/${path}`);
  const query = url.searchParams;
  const { isPreview, url: current, versionId } = visit();
  if (isPreview) {
    query.set("isPreview", "true");
  }
  for (const id of ids) {
    query.append("contentIds", String(id));
  }
  query.set("portalId", portalId);
  if (versionId) {
    query.set("versionId", String(versionId));
  }
  if (!isPreview) {
    query.set("currentUrl", current);
    const facts = analytics();
    const names = {
      __hssc: facts.hssc,
      __hstc: facts.hstc,
      contentId: facts.pageId,
      referrer: facts.referrer,
      utk: facts.hutk,
    };
    for (const [name, value] of Object.entries(names)) {
      if (value) {
        query.set(name, String(value));
      }
    }
  }
  for (const [name, value] of Object.entries(more)) {
    query.set(name, value);
  }
  return url.href;
};

const own = new Set([
  "_preview",
  "hs-expires",
  "hs-signature",
  "hs_preview",
  "parentPageUrl",
  "portalId",
  "preview_key",
  "preview_web_interactive",
  "previewInteractiveId",
]);
const withProtocol = (address: string) =>
  `${location.protocol === "http:" ? "http" : "https"}://${address.replace(/^(?:https?:)?\/\//u, "")}`;
/** The page that HubSpot hosts for a call to action, with what it may know. */
export const frameAddress = (
  { analytics, gates, portalId, sites, visit }: CtaPlace,
  id: number,
  config: Fields | undefined
) => {
  const address = config
    ? textOf(config.iframeSrc)
    : `${sites}/hs-web-interactive-${portalId}-${id}`;
  if (!address) {
    return;
  }
  const url = new URL(withProtocol(address));
  const query = url.searchParams;
  if (!query.has("hs-signature")) {
    for (const [name, value] of new URLSearchParams(location.search)) {
      if (!own.has(name)) {
        query.set(name, value);
      }
    }
    const { email, url: current } = visit();
    const { hstc, hutk } = analytics();
    if (email) {
      query.set("email", email);
    }
    if (hutk) {
      query.set("utk", String(hutk));
    }
    if (hstc && gates.has("Permissions:Personalize")) {
      query.set("hstc", String(hstc));
    }
    const page = new URL(current);
    query.set("parentPageUrl", page.origin + page.pathname);
    if (config && stylesOf(config).useResponsiveStyling) {
      query.set("enableResponsiveStyles", "true");
    }
  }
  return url.href;
};
