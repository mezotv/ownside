import { sha256Hex } from "@ownside/core/digests";
import { compact } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import {
  emailDigest,
  isEmail,
  isPhone,
  phoneDigests,
  soundex,
} from "./contact.js";
import { find, labelOf, watch } from "./controls.js";
import type { MatchRule, Registry } from "./settings.js";

const accountLabels = new Set([
  "checkout",
  "createaccount",
  "login",
  "register",
  "signin",
  "signup",
  "submit",
  "subscribe",
]);
const sensitive = new Set([
  "billing",
  "card",
  "ccunique",
  "creditcard",
  "cvn",
  "cvv",
  "pass",
  "password",
  "social",
  "ssn",
]);
const plain = (text: string) => text.trim().toLowerCase();
const isConcealed = ({ type }: HTMLInputElement) =>
  type === "hidden" || type === "password";
const isSensitive = (input: HTMLInputElement) =>
  isConcealed(input) ||
  sensitive.has(plain(input.name)) ||
  sensitive.has(plain(input.id));

/** Hash the email addresses and phone numbers in a set of inputs. */
const contacts = (
  inputs: HTMLInputElement[],
  codes: readonly string[]
): Fields | undefined => {
  const values = inputs.map(({ value }) => value.trim());
  const emails = new Set(values.filter(isEmail).map(emailDigest));
  const phones = new Set(
    values.filter(isPhone).flatMap((value) => phoneDigests(value, codes))
  );
  return emails.size + phones.size > 0
    ? compact({
        u_hems: [...emails].join(",") || undefined,
        u_hpns: [...phones].join(",") || undefined,
      })
    : undefined;
};

const names = new Set(["u_fn", "u_mn", "u_ln", "l_c", "l_s"]);
const others = new Set(["l_r", "l_z", "u_dobm", "u_dobd", "u_ems", "u_pns"]);
const ruleFields = (
  scope: ParentNode,
  rule: MatchRule,
  codes: readonly string[]
) => {
  const result: Record<string, string> = {};
  const add = (key: string, value: string) => {
    result[key] = result[key] ? `${result[key]},${value}` : value;
  };
  for (const { name, selector } of rule.fields) {
    const input = find<HTMLInputElement>(scope, selector);
    const value = input && !isConcealed(input) ? plain(input.value ?? "") : "";
    if (!value) {
      continue;
    }
    if (names.has(name)) {
      add(name.replace("_", "_s"), soundex(value));
    }
    if (name === "u_pns") {
      add("u_hpns", phoneDigests(value, codes).join(","));
    } else if (names.has(name) || others.has(name)) {
      add(name.replace("_", "_h"), sha256Hex(value));
    }
  }
  return result;
};

interface Parts {
  page: Document;
  /** Record hashed contact details for the pixels that asked for them. */
  record: (fields: Fields, feature: "AV3" | "PII" | "all") => void;
  registry: Registry;
  scope: ParentNode & Node;
  signal: AbortSignal;
}
/** Snap's advanced matching, limited to the part of the page that the site chose. */
export const observeMatching = (parts: Parts) => {
  const { page, record, registry, scope, signal } = parts;
  const inputsIn = (root: ParentNode) =>
    [...root.querySelectorAll("input")].filter((input) =>
      scope.contains(input)
    );
  registry.whenUsed("AV3", () => {
    page.addEventListener(
      "click",
      ({ target }) => {
        const label = labelOf(target);
        if (!label) {
          return;
        }
        const everywhere = accountLabels.has(
          plain(label).replaceAll(/\W/gu, "")
        );
        // SAFETY: Only an element can have a label.
        const root = everywhere ? page : (target as Element).closest("form");
        const found =
          root &&
          contacts(
            inputsIn(root).filter((input) => !isSensitive(input)),
            []
          );
        if (found) {
          record({ av: 5, ...found }, "AV3");
        }
      },
      { signal }
    );
  });
  registry.whenUsed("PII", () => {
    page.addEventListener(
      "submit",
      ({ target }) => {
        // SAFETY: Submit events are dispatched to forms.
        const form = target as HTMLFormElement;
        const found = contacts(
          inputsIn(form).filter((input) => !isConcealed(input)),
          registry.countryCodes
        );
        if (found) {
          record({ av: 1, ...found }, "all");
        }
      },
      { signal }
    );
    const attach = (rule: MatchRule) => {
      const element = find(scope, rule.element);
      element?.addEventListener(
        rule.event,
        () => {
          const fields = ruleFields(scope, rule, registry.countryCodes);
          if (Object.keys(fields).length > 0) {
            record({ av: 2, ...fields }, "PII");
          }
        },
        { signal }
      );
      return element !== null;
    };
    const attached = new Set<string>();
    registry.arrived.subscribe(({ id, settings }) => {
      if (attached.has(id)) {
        return;
      }
      attached.add(id);
      for (const rule of settings.matching) {
        watch(signal, scope, () => attach(rule));
      }
    });
  });
};
