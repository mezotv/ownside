import { quietly } from "@ownside/core/async";
import { textOf } from "@ownside/core/values";
import { safeLink } from "@ownside/widget/urls";

import type { Services } from "./services.js";

const scheme = "intercom:";
/** Address that stands for an `intercom:` address until the visitor clicks. */
const mask = "https://messenger.invalid/?open=";
const target = /\/v1\/(?<type>[a-z]+)\/(?<id>\d+)/iu;
const commands = new Map([
  ["article", "showArticle"],
  ["checklist", "startChecklist"],
  ["conversation", "showConversation"],
  ["news", "showNews"],
  ["survey", "startSurvey"],
  ["tour", "startTour"],
]);
/** Content that opens inside the messenger, so it stays open. */
const inside = new Set(["checklist", "conversation"]);

const isOwn = (address: string) =>
  address.trim().toLowerCase().startsWith(scheme);

/** What an `intercom:` address asks for. */
export const commandOf = (address: string) => {
  const { id, type = "" } = target.exec(address)?.groups ?? {};
  const name = commands.get(type.toLowerCase());
  return isOwn(address) && id && name
    ? { hides: !inside.has(type.toLowerCase()), id, name }
    : undefined;
};

/** Make room for what an `intercom:` address asks for, and return the way to it. */
const prepareAddress = (address: string, run: Services["run"]) => {
  const command = commandOf(address);
  if (command?.hides) {
    run("hide");
  }
  return () => {
    if (command) {
      run(command.name, command.id);
    }
  };
};
/** Do what an `intercom:` address asks for. Other addresses give false. */
export const runAddress = (address: string, run: Services["run"]) => {
  if (!isOwn(address)) {
    return false;
  }
  prepareAddress(address, run)();
  return true;
};

const parse = (html: string) =>
  new DOMParser().parseFromString(html, "text/html");
/** Address that a link of the service gets in a message. */
const shownAddress = (link: HTMLElement) => {
  const address = link.getAttribute("href") ?? "";
  if (isOwn(address)) {
    return mask + encodeURIComponent(address);
  }
  const { linkId, linkType, via } = link.dataset;
  const isArticle = linkType === "educate.article" && linkId;
  return (!isArticle && via && safeLink(via)) || address;
};

/** Give the links in a message the addresses that a click opens. */
export const prepareLinks = (html: string) => {
  if (!html.includes("data-via") && !html.includes(scheme)) {
    return html;
  }
  const { body } = parse(html);
  for (const link of body.querySelectorAll<HTMLElement>("a[href]")) {
    link.setAttribute("href", shownAddress(link));
  }
  return body.innerHTML;
};

/** The link that the service sent, for one that a message shows. */
export const sentLink = (html: string, href: string) =>
  [...parse(html).querySelectorAll<HTMLElement>("a[href]")].find(
    (link) => safeLink(shownAddress(link)) === href
  );

/** Address of a link for the reports, and what a click on it does here. */
export const followLink = (
  { navigate, run }: Pick<Services, "navigate" | "run">,
  link: HTMLElement,
  event: Event
) => {
  const address = link.getAttribute("href") ?? "";
  const { linkId, linkType, via } = link.dataset;
  if (isOwn(address)) {
    event.preventDefault();
    return { address, open: prepareAddress(address, run) };
  }
  if (linkType === "educate.article" && linkId) {
    event.preventDefault();
    return {
      address,
      open: () =>
        navigate({ browse: false, id: linkId, linked: true, view: "article" }),
    };
  }
  const counted = safeLink(textOf(via) ?? "");
  if (counted && counted !== safeLink(address)) {
    // The service counts clicks at this address, also when the page blocks windows.
    void quietly(fetch(counted, { keepalive: true, mode: "no-cors" }));
    return { address: counted };
  }
  return { address: safeLink(address) ?? address };
};
