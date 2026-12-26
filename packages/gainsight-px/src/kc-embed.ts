import type { Fields, Value } from "@ownside/core/values";
import { isPresent, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { contentOf } from "./content-markup.js";
import type { Screen, Stage } from "./kc-stage.js";
import { accountBody, headerOf, onPress } from "./kc-stage.js";

const textsOf = (value: Value) => textOf(value) ?? "";
const written = (value: Value) =>
  value instanceof Object ? JSON.stringify(value) : String(value);
/** Fill in what the page has told PX, and the address of the page. */
const filled = (html: string, facts: Fields) =>
  html
    .replaceAll("{{product.pageUrl}}", encodeURIComponent(window.location.href))
    .replaceAll(
      /\{\{GlobalContext\.(?<name>[^}]+)\}\}/gu,
      (_text, name: string) => {
        const value = Object.hasOwn(facts, name) ? facts[name] : undefined;
        return isPresent(value) ? written(value) : "";
      }
    );
/** The sites that HTML of the account links to or loads from. */
const sitesIn = (html: string, { settings }: Stage) =>
  [...contentOf(html, settings).querySelectorAll("[src],[href]")]
    .map((node) => node.getAttribute("src") ?? node.getAttribute("href") ?? "")
    .filter((address) => URL.canParse(address, window.location.href))
    .map((address) => new URL(address, window.location.href))
    .filter(({ protocol }) => protocol.startsWith("http"))
    .map(({ origin }) => origin);

const embedScreen = (stage: Stage): Screen => {
  const { config, facts, settings } = stage;
  const header = textsOf(config.customEmbed.headerText);
  const body = textsOf(config.customEmbed.bodyText);
  const allowed = new Set([
    window.location.origin,
    ...settings.list("customEmbedAllowedDomains"),
  ]);
  const isAllowed = [...sitesIn(header, stage), ...sitesIn(body, stage)].every(
    (site) => allowed.has(site)
  );
  const content = isAllowed
    ? accountBody(filled(header, facts) + filled(body, facts), settings, true)
    : element(
        "p",
        { class: "empty" },
        "External content blocked: one or more domains are not whitelisted."
      );
  const node = element(
    "section",
    { class: "screen" },
    headerOf(stage, ""),
    element("div", { class: "scroll" }, content)
  );
  return { kind: "embed", node };
};
/** The button to HTML of the account, at the top of the home screen. */
export const embedPart = (stage: Stage) => {
  const { customEmbed } = stage.config;
  if (!customEmbed.enabled) {
    return null;
  }
  const button = element(
    "button",
    { class: "ask", type: "button" },
    element("span", {}, textsOf(customEmbed.searchText))
  );
  onPress(button, () => stage.push(embedScreen(stage)));
  return button;
};

/** Opens a course of Skilljar from the address that a person enters. */
export const coursePart = (stage: Stage) => {
  const field = element("input", {
    "aria-label": "Course URL",
    placeholder: "Course URL",
    type: "url",
  });
  const button = element(
    "button",
    { class: "main", type: "submit" },
    "Launch Course"
  );
  const form = element("form", { class: "form" }, field, button);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (
      !URL.canParse(field.value) ||
      new URL(field.value).protocol !== "https:"
    ) {
      return;
    }
    const frame = element("iframe", {
      class: "frame",
      src: field.value,
      title: "Skilljar Course",
    });
    const node = element(
      "section",
      { class: "screen" },
      headerOf(stage, "What is Skilljar?"),
      frame
    );
    stage.push({ kind: "course", node });
  });
  return form;
};
