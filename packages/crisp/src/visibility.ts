import type { CrispOptions } from "./options.js";
import { matchesPage } from "./page-rules.js";
import type { Website } from "./settings.js";

export interface VisibilityFacts {
  available: boolean;
  /** Time of the last message, or zero. */
  lastMessage: number;
  locale: string;
}
const recent = 600_000;

export const isTouch = () => navigator.maxTouchPoints > 0;
export const isFullView = (options: CrispOptions) =>
  !options.disableFullView &&
  (options.lockFullView === true ||
    window.innerHeight < 600 ||
    window.innerWidth < 480);
export const isMobileView = (options: CrispOptions) =>
  isTouch() && isFullView(options);

export const isBlocked = (website: Website, locale: string) => {
  const { allowedPages, blockedLocales, blockedPages, domain } = website;
  const { href } = window.location;
  return (
    blockedLocales.includes(locale) ||
    (allowedPages.length > 0 && !matchesPage(href, allowedPages, domain)) ||
    (blockedPages.length > 0 && matchesPage(href, blockedPages, domain))
  );
};

/** Whether the owner's rules hide the chat on this page. */
export const isInvisible = (
  options: CrispOptions,
  website: Website,
  { available, lastMessage, locale }: VisibilityFacts
) => {
  if (options.lockMaximized || Date.now() - lastMessage < recent) {
    return false;
  }
  const { flag } = website;
  return (
    isBlocked(website, locale) ||
    flag.hide_vacation ||
    (flag.hide_on_away && !available && !website.online) ||
    (flag.hide_on_mobile && isMobileView(options))
  );
};
