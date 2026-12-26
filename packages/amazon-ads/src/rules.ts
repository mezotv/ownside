import { later } from "@ownside/core/client";
import { isFormToken } from "@ownside/core/forms";
import {
  fieldsOf,
  isFields,
  isPresent,
  listOf,
  parseValue,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

const base = "https://c.amazon-adsystem.com/aat";

const loadJson = async (signal: AbortSignal, url: string) => {
  try {
    const response = await fetch(url, { credentials: "omit", signal });
    return response.ok ? parseValue(await response.text()) : undefined;
  } catch {
    // Without rules the tag still sends the page's own events.
  }
};

const find = (root: ParentNode, selector: string) => {
  try {
    return root.querySelector(selector) ?? undefined;
  } catch {
    // The account holds an invalid selector.
  }
};
const siteName = (hostname: string) =>
  hostname.replace(/^www\./u, "").replaceAll(".", "_");

/** Account rules never read a password or a form token. */
const isSecret = (element: Element) =>
  isFormToken(element) || element.matches("[type=password i]");
const contentOf = (element: Element, attribute: Value) => {
  if (isSecret(element)) {
    return;
  }
  const name = textOf(attribute);
  return name && name !== "textContent"
    ? element.getAttribute(name)
    : element.textContent?.trim() || undefined;
};
interface LayerHost extends Window {
  dataLayer?: Value;
}
const layerValue = (path: Value) => {
  const { dataLayer }: LayerHost = window;
  if (!path || !Array.isArray(dataLayer)) {
    return;
  }
  let value: Value = Object.assign({}, ...dataLayer.filter(isFields));
  for (const key of String(path).split(".")) {
    value = Array.isArray(value) ? value[Number(key)] : fieldsOf(value)[key];
  }
  return isPresent(value) && !isFields(value) && !Array.isArray(value)
    ? String(value) || undefined
    : undefined;
};
const nearest = (start: Element, selector: string) => {
  let element: Element | null = start;
  while (element) {
    const match = find(element, selector);
    if (match) {
      return match;
    }
    element = element.parentElement;
  }
};
const parameterValue = (parameter: Fields, element: Element): Value => {
  const { attribute, path, read, strategy, value } = parameter;
  const selector = textOf(parameter.selector);
  if (strategy === "literal") {
    return value || undefined;
  }
  if (strategy === "dataLayer") {
    return layerValue(path);
  }
  if (strategy === "self") {
    const name = textOf(attribute);
    return name && !isSecret(element) ? element.getAttribute(name) : undefined;
  }
  let match: Element | undefined;
  if (selector && strategy === "nearest") {
    match = nearest(element, selector);
  } else if (selector && strategy === "global") {
    match = find(document, selector);
  }
  return match && contentOf(match, read);
};

interface Rule {
  click: boolean;
  conversionType: Value;
  event: string;
  page: string;
  parameters: Fields[];
  selector: string | undefined;
}
const parseRule = (value: Value): Rule[] => {
  const { conversionType, event, page, params, selector, triggerType } =
    fieldsOf(value);
  const kind = triggerType ?? (event === "PageView" ? "URL_VISIT" : "CLICK");
  const click = kind === "CLICK";
  const target = textOf(selector);
  if (!click && kind !== "URL_VISIT") {
    return [];
  }
  if (click) {
    try {
      document.querySelector(target ?? "");
    } catch {
      return [];
    }
  }
  return [
    {
      click,
      conversionType,
      event: textOf(event) ?? "",
      page: textOf(page) ?? "",
      parameters: listOf(params).filter(isFields),
      selector: target,
    },
  ];
};
const attributesOf = (rule: Rule, element: Element) => {
  const attributes: Fields = {};
  for (const parameter of rule.parameters) {
    const value = parameterValue(parameter, element);
    if (isPresent(value)) {
      attributes[String(parameter.key)] = value;
    }
  }
  return rule.conversionType
    ? { ...attributes, conversionType: rule.conversionType }
    : attributes;
};

const firstValue = (scope: ParentNode, selectors: Value) => {
  for (const selector of listOf(selectors)) {
    try {
      for (const element of scope.querySelectorAll(String(selector))) {
        if (isSecret(element)) {
          continue;
        }
        const input =
          element instanceof HTMLInputElement ||
          element instanceof HTMLSelectElement ||
          element instanceof HTMLTextAreaElement;
        const text = (input ? element.value : element.textContent)?.trim();
        if (text) {
          return text;
        }
      }
    } catch {
      // The account holds an invalid selector.
    }
  }
};

export interface RuleActions {
  contact: (data: Fields) => void;
  matchCookie: (name: string | undefined) => void;
  scope: ParentNode | undefined;
  track: (event: string, attributes: Fields) => void;
}

const activate = (
  signal: AbortSignal,
  config: Fields,
  actions: RuleActions
) => {
  const { matchId, piiDetection, rules: list } = config;
  const match = fieldsOf(matchId);
  actions.matchCookie(
    match.source === "cookie" ? textOf(match.key) : undefined
  );
  const { enabled, fields } = fieldsOf(piiDetection);
  const detect = () => {
    const { scope } = actions;
    if (!scope || enabled !== true || !isFields(fields)) {
      return;
    }
    const email = firstValue(scope, fields.email);
    const phonenumber = firstValue(scope, fields.phone);
    if (email || phonenumber) {
      actions.contact({
        ...(email && { email }),
        ...(phonenumber && { phonenumber }),
      });
    }
  };
  const rules = listOf(list).flatMap(parseRule);
  const matching = (click: boolean) =>
    rules.filter(
      (rule) =>
        rule.click === click &&
        (rule.page === "*" || window.location.pathname.includes(rule.page))
    );
  const visits = matching(false);
  for (const rule of visits) {
    actions.track(rule.event, attributesOf(rule, document.body));
  }
  if (visits.length > 0) {
    detect();
  }
  document.body.addEventListener(
    "click",
    ({ target }) => {
      if (!(target instanceof Element)) {
        return;
      }
      let matched = false;
      for (const rule of matching(true)) {
        const element = rule.selector && target.closest(rule.selector);
        if (element) {
          matched = true;
          const fire = () =>
            actions.track(rule.event, attributesOf(rule, element));
          // The page's own click handler may still have to fill the data layer.
          if (rule.parameters.some((item) => item.strategy === "dataLayer")) {
            later(signal, 0, fire);
          } else {
            fire();
          }
        }
      }
      if (matched) {
        detect();
      }
    },
    { signal }
  );
};

/** Follow the event rules that Amazon stores for an allowlisted tag. */
export const followRules = async (
  signal: AbortSignal,
  tag: string,
  actions: RuleActions
) => {
  const allowed = fieldsOf(
    await loadJson(signal, `${base}/allowlist/allowlist.json`)
  );
  if (signal.aborted || !listOf(allowed.allowlisted).includes(tag)) {
    return;
  }
  const site = siteName(window.location.hostname);
  const config = await loadJson(
    signal,
    `${base}/config/${tag}/${site}/rules.json`
  );
  if (signal.aborted || !isFields(config)) {
    return;
  }
  const domain = textOf(config.domain);
  if (!domain || siteName(domain) === site) {
    activate(signal, config, actions);
  }
};
