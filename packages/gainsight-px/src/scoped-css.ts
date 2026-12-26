import type { Settings } from "./settings.js";

const rules = /(?<selector>[^,{]*)(?<rest>,|\{[^}]*\})/gu;

/** Limit the CSS of an account to one part of the page. */
export const scopeCss = (css: string, area: string, outer = "") => {
  const scope = outer ? `${outer} ${area}` : area;
  const prefixed = (text: string) =>
    text.replaceAll(rules, `${scope} $<selector> $<rest>`);
  const name = area.replace(/^\./u, "");
  const start = css.indexOf(name);
  if (start === -1) {
    return prefixed(css);
  }
  // A rule that names the area already has its own scope and comes first.
  const end = css.indexOf("}", start) + 1;
  const own = css.slice(Math.max(start - 1, 0), end);
  const rest = css.slice(0, Math.max(start - 1, 0)) + css.slice(end);
  return (outer ? `${outer} ${own}` : own) + prefixed(rest);
};
export const outerArea = ".apt-vex.vex.vex-theme-os";

export const styleElement = (css: string, settings: Settings) => {
  const style = document.createElement("style");
  const nonce = settings.text("cssNonce");
  if (nonce) {
    style.nonce = nonce;
  }
  style.type = "text/css";
  style.textContent = css;
  return style;
};
const written = new WeakMap<Settings, Set<HTMLStyleElement>>();
/** Take away the style sheets that `putStyle` added for these settings. */
export const removeStyles = (settings: Settings) => {
  for (const style of written.get(settings) ?? []) {
    style.remove();
  }
  written.delete(settings);
};
/** Write a style sheet with an ID, once in the page. It moves to a new place. */
export const putStyle = (
  css: string,
  id: string,
  settings: Settings,
  before?: Element
) => {
  const known = document.querySelector<HTMLStyleElement>(`style#${id}`);
  const style = known ?? styleElement(css, settings);
  written.set(settings, (written.get(settings) ?? new Set()).add(style));
  style.id = id;
  style.textContent = css;
  if (before) {
    before.before(style);
  } else {
    settings.root.append(style);
  }
  return style;
};
