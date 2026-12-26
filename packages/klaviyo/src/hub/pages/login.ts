import { fieldsOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import type { PageContext } from "../context.js";
import { drawIcon } from "../icons.js";
import { splitMarks } from "../message.js";
import { readShop } from "../page.js";
import { box, button, checkbox, heading, link, paragraph } from "../parts.js";
import { createSelect } from "../select.js";
import { loginLink, shopCustomer } from "../shop.js";
import { locales } from "../texts.js";
import { createProblem, holding, input } from "./kit.js";

const address = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
/** The hub names languages in themselves. */
const languageNames = new Map([
  ["da-DK", "Dansk"],
  ["de-DE", "Deutsch"],
  ["en-AU", "English (Australia)"],
  ["en-GB", "English (Great Britain)"],
  ["en-US", "English"],
  ["es-ES", "Español (España)"],
  ["es-MX", "Español (México)"],
  ["fi-FI", "Suomi"],
  ["fr-FR", "Français"],
  ["hu-HU", "Magyar"],
  ["is-IS", "Íslenska"],
  ["it-IT", "Italiano"],
  ["ja-JP", "日本語"],
  ["ko-KR", "한국어"],
  ["nb-NO", "Norsk"],
  ["nl-NL", "Nederlands"],
  ["pl-PL", "Polski"],
  ["pt-BR", "Português"],
  ["pt-PT", "Português"],
  ["sv-SE", "Svenska"],
  ["th-TH", "ไทย"],
]);

/** Ask for the email address and send a code to it. */
const buildForm = ({ hub, signal }: PageContext) => {
  const { account, say, session, settings } = hub;
  const email = input({
    autocomplete: "email",
    name: "email",
    placeholder: say("customerHub.auth.initiate.input.placeholder"),
    type: "email",
  });
  const problem = createProblem();
  const failure = createProblem();
  const offers = settings.text("general", "marketingListId")
    ? checkbox(
        "consentToMarketing",
        say("customerHub.auth.initiate.consentToMarketing"),
        true
      )
    : undefined;
  const send = button(
    say(
      session.fingerprint
        ? "customerHub.auth.confirmProfile"
        : "customerHub.auth.SignIn"
    ),
    { className: "k-send", isFull: true, type: "submit" }
  );
  const mark = (text?: string) => {
    problem.write(text);
    if (text) {
      email.setAttribute("aria-invalid", "true");
      email.focus();
    } else {
      email.removeAttribute("aria-invalid");
    }
  };
  email.addEventListener("input", () => mark());
  const form = element(
    "form",
    { novalidate: true },
    email,
    problem.node,
    offers?.node,
    send,
    failure.node
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = email.value;
    if (!text) {
      mark(say("customerHub.auth.initiate.input.emailRequired"));
      return;
    }
    if (!address.test(text)) {
      mark(say("customerHub.auth.initiate.input.invalidEmail"));
      return;
    }
    failure.write();
    void holding(send, signal, async () => {
      try {
        await account.requestCode(text);
      } catch {
        failure.write(say("customerHub.auth.initiate.serverError"));
        return;
      }
      if (!signal.aborted) {
        hub.detour(
          "/checkOTP",
          {
            consentToMarketing: offers?.input.checked ?? true,
            email: text,
          },
          true
        );
      }
    });
  });
  return form;
};

/** Stores that log their customers in do it on their own page. */
const buildStoreButton = ({ hub, path, signal }: PageContext) => {
  const { locale, say, session, settings, store } = hub;
  const text =
    session.fingerprint && store.name
      ? say("customerHub.auth.confirmProfile")
      : (settings.custom("signInButton") ?? say("customerHub.auth.SignIn"));
  if (!shopCustomer()) {
    const target = loginLink(path, locale, readShop().country);
    const node = button(text, { href: target, isFull: true });
    if (target.startsWith("/")) {
      node.setAttribute("href", target);
    }
    return node;
  }
  const node = button(text, {
    isFull: true,
    onClick: () => {
      void holding(node, signal, () =>
        hub.signInAtStore(`login_block_${path}`)
      );
    },
  });
  return node;
};

/** Let the visitor choose one of the languages of the store. */
const buildLocales = ({ hub, signal }: PageContext) => {
  const { locale, say, session, shop } = hub;
  const offered = shop.languages.flatMap((code) => {
    const found =
      locales.find((name) => name.toLowerCase() === code.toLowerCase()) ??
      locales.find((name) => name.startsWith(`${code.split("-")[0] ?? ""}-`));
    return found ? [found] : [];
  });
  const options = [...new Set(offered)].map((value) => ({
    text: languageNames.get(value) ?? value,
    value,
  }));
  if (options.length < 2 || !offered.includes(locale)) {
    return;
  }
  return createSelect(signal, {
    label: say("customerHub.localeSelector.label"),
    onChange: (value) => {
      session.write("atlas_preferred_locale", value);
      shop.changeLanguage(value);
    },
    options,
    value: locale,
  });
};

const buildPolicy = ({ hub }: PageContext) => {
  const privacy = hub.settings.text("general", "privacyPolicyLink");
  const terms = hub.settings.text("general", "termsOfServiceLink");
  if (!privacy && !terms) {
    return;
  }
  const both = privacy && terms ? "login_privacy_tos" : undefined;
  const text = hub.say(both ?? (privacy ? "login_privacy" : "login_tos"));
  return paragraph(
    "tiny",
    splitMarks(text).map(({ content, name }) =>
      name
        ? link((name === "TosLink" ? terms : privacy) ?? "", content)
        : content
    ),
    { className: "k-policy k-secondary k-center" }
  );
};

/** What a guest finds behind the login. */
const buildGifts = (context: PageContext) => {
  const { hub } = context;
  const { say, session, settings, store } = hub;
  const loyalty = store.get("loyalty");
  const coupons = store.get("coupons");
  const isGuest = session.standing === "guest";
  return context.live(isGuest ? [loyalty, coupons] : [loyalty], () => {
    const { enabled } = fieldsOf(loyalty.data);
    const hasRewards = settings.isPersonal && enabled === true;
    const count = isGuest ? Number(fieldsOf(coupons.data).count) : 0;
    return hasRewards || count > 0
      ? [
          box(
            "k-gifts",
            drawIcon("gift", 24),
            element("span", {}, say("customerHub.auth.rewardsAvailable"))
          ),
        ]
      : [];
  });
};

/** The part of a page that asks the visitor to log in. */
export const buildLogin = (
  context: PageContext,
  {
    hasForm = true,
    hasLocales = false,
    label,
  }: { hasForm?: boolean; hasLocales?: boolean; label?: string | undefined }
) => {
  const { usesCodes } = context.hub.settings;
  const enter = usesCodes ? buildForm : buildStoreButton;
  return box(
    "k-login",
    label ? heading(2, label) : undefined,
    label ? buildGifts(context) : undefined,
    hasForm ? enter(context) : undefined,
    hasLocales ? buildLocales(context) : undefined,
    buildPolicy(context)
  );
};
