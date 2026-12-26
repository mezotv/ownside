import { isFormToken } from "@ownside/core/forms";
import { textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { ExtractionRules } from "./commands.js";
import { emailIn, emailsWithin } from "./emails.js";
import type { FoundEmail } from "./emails.js";
import { liveConnectError, asError } from "./failures.js";
import { accountPattern } from "./page.js";

type Failed = (error: Error) => void;
const guarded = (
  read: () => FoundEmail[],
  failed: Failed,
  [name, message]: [string, string]
) => {
  try {
    return read();
  } catch (error) {
    const cause = asError(error instanceof Error ? error : String(error));
    failed(liveConnectError(name, message, cause));
    return [];
  }
};
const present = (email: FoundEmail | undefined) => (email ? [email] : []);

/** Addresses in the query parameters that the site's rules name. */
export const emailsFromQuery = (
  url: URL | undefined,
  rules: ExtractionRules,
  failed: Failed
) => {
  const { queryParameterRegexes: patterns } = rules;
  return guarded(
    () => {
      if (!url || patterns.length === 0) {
        return [];
      }
      const pattern = accountPattern(patterns.join("|"), "i");
      return [...url.searchParams]
        .filter(([name]) => pattern.test(name))
        .flatMap(([, value]) => present(emailIn(value)));
    },
    failed,
    [
      "CollectEmailsFromQueryParamsError",
      "Failed to collect emails from query params",
    ]
  );
};

/** A password can look like a digest. */
const isSecret = (element: Element) =>
  isFormToken(element) ||
  element.matches('[type="password" i], [autocomplete*="password" i]');
const isTemplate = (element: Element): element is HTMLTemplateElement =>
  element.localName === "template";
/** The markup of the secret fields in a part of the page, also inside templates. */
const secretMarkup = (root: ParentNode): string[] =>
  [
    ...root.querySelectorAll("button, input, meta, select, template, textarea"),
  ].flatMap((element) => {
    if (isTemplate(element)) {
      return secretMarkup(element.content);
    }
    const isNamed =
      element instanceof HTMLMetaElement &&
      isFormToken({ name: element.name, type: "hidden" });
    return isNamed || isSecret(element) ? [element.outerHTML] : [];
  });
/** A digest with the name of its attribute, link parameter or script member. */
const namedDigest =
  /(?<name>[\w.:-]+)(?:["']|&quot;)?\s*[:=]\s*(?:["']|&quot;)?[a-f\d]{32,64}(?![\w%+.@-])/giu;
/** The markup of an element without values that only protect the site's requests. */
const readableMarkup = (element: Element) => {
  if (isSecret(element)) {
    return "";
  }
  let markup = element.outerHTML;
  for (const secret of secretMarkup(element)) {
    markup = markup.replaceAll(secret, "");
  }
  return markup.replaceAll(namedDigest, (match, name: string) =>
    isFormToken({ name, type: "hidden" }) ? "" : match
  );
};
/** Addresses in the elements that the site's rules select. */
export const emailsFromElements = (rules: ExtractionRules, failed: Failed) => {
  const { emailCssSelectors: selectors } = rules;
  return guarded(
    () =>
      selectors.length === 0
        ? []
        : [...document.querySelectorAll(selectors.join(", "))].flatMap(
            (element) =>
              element instanceof HTMLInputElement
                ? present(
                    isSecret(element) ? undefined : emailIn(element.value)
                  )
                : emailsWithin(readableMarkup(element))
          ),
    failed,
    [
      "CollectEmailsFromCssSelectorError",
      `Failed to collect emails from css selectors ${selectors.join(",")}`,
    ]
  );
};

const follow = (path: string) => {
  // SAFETY: The path names page globals of any kind. textOf accepts only text.
  let current = window as Value | Window;
  for (const name of path.split(".")) {
    // SAFETY: A missing member stops the search with an error, which is reported.
    current = (current as Fields)[name];
  }
  // SAFETY: The path has at least one name, so this is no longer the window.
  return textOf(current as Value);
};
/** Addresses in the page globals that the site's rules name. */
export const emailsFromGlobals = (rules: ExtractionRules, failed: Failed) =>
  rules.windowPropertyPaths.flatMap((path) =>
    guarded(() => present(emailIn(follow(path) ?? "")), failed, [
      "CollectEmailsFromWindowPropertyError",
      `Failed to collect emails from window property ${path}`,
    ])
  );
