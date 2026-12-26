import { readStorage, writeStorage } from "@ownside/core/storage";

import { createChoice, displayedPartners, ownKey } from "./banner-choice.js";
import type { Choice } from "./banner-choice.js";
import { onClick, show } from "./banner-dom.js";
import { createOverlay } from "./banner-overlay.js";
import type { Overlay } from "./banner-overlay.js";
import type { Labels, Language, Partner, Terms } from "./banner-types.js";
import { createBannerView } from "./banner-view.js";
import type { PageState } from "./page.js";
import type { BannerState } from "./types.js";
import { bannerSeenKey, setCookie } from "./visitor.js";

const seenFor = 86_400_000;
const version = "2.1";

/** Each language is a separate module, so a visitor loads only one. */
const texts = {
  de: () => Promise.all([import("./labels-de.js"), import("./terms-de.js")]),
  en: () => Promise.all([import("./labels-en.js"), import("./terms-en.js")]),
  es: () => Promise.all([import("./labels-es.js"), import("./terms-es.js")]),
  fr: () => Promise.all([import("./labels-fr.js"), import("./terms-fr.js")]),
  it: () => Promise.all([import("./labels-it.js"), import("./terms-it.js")]),
  nl: () => Promise.all([import("./labels-nl.js"), import("./terms-nl.js")]),
  pt: () => Promise.all([import("./labels-pt.js"), import("./terms-pt.js")]),
} satisfies Record<
  Language,
  () => Promise<[{ labels: Labels }, { terms: Terms }]>
>;
const locales = new Set(
  "de-DE en-US en-GB es-ES fr-FR it-IT nl-NL pt-BR de en es fr it nl pt".split(
    " "
  )
);
const isLanguage = (code: string): code is Language => code in texts;
const languageOf = (locale: string): Language => {
  const code = locale.slice(0, 2);
  return isLanguage(code) ? code : "en";
};
const localeOf = (preferred: string | undefined) =>
  [...(preferred ? [preferred] : []), ...navigator.languages]
    .flatMap((locale) => [locale, locale.slice(0, 2)])
    .find((locale) => locales.has(locale)) ?? "en";

const bodyReady = async (signal: AbortSignal) => {
  if (document.readyState !== "loading") {
    return;
  }
  const { promise, resolve } = Promise.withResolvers<Event>();
  document.addEventListener("DOMContentLoaded", resolve, {
    once: true,
    signal,
  });
  await promise;
};
const eventOf = ({ iab, key }: Partner) => {
  if (key === ownKey) {
    return "click_adroll_only";
  }
  return iab
    ? `click_select_iab_vendors_${key}`
    : `click_select_non_iab_vendors_${key}`;
};
type Query = [name: string, value: number | string][];
const queryOf = (entries: Query) =>
  entries
    .map(
      ([name, value]) =>
        `${encodeURIComponent(name)}=${encodeURIComponent(value)}`
    )
    .join("&");
const isRecent = (time: number) => time + seenFor > Date.now();

export interface BannerOptions {
  advertiserId: string;
  image: (address: string) => void;
  /** Tell the page's consent platform listeners about the banner. */
  onChange: () => void;
  /** Send a choice to AdRoll. Gets the query of `/consent/write`. */
  onChoice: (query: string) => void;
  signal: AbortSignal;
  state: PageState;
}

/** Show AdRoll's consent banner, or its icon for a visitor who has answered. */
export const openBanner = async ({
  advertiserId,
  image,
  onChange,
  onChoice,
  signal,
  state,
}: BannerOptions) => {
  const { globals } = state;
  const locale = localeOf(globals.__adroll_consent_locale);
  const language = languageOf(locale);
  const status: BannerState = {
    consentParams: null,
    languageCode: locale,
    ready: null,
    state: null,
  };
  state.set("__adroll_consent_banner", status);
  const [{ labels }, { terms }] = await texts[language]();
  await bodyReady(signal);
  if (signal.aborted) {
    return;
  }
  const pageOverflow = document.body.style.overflow;
  let overlay: Overlay | undefined;
  let choice: Choice = createChoice({});

  const identity = (): Query => [
    ["_s", globals.adroll_sid ?? ""],
    ["_b", version],
    ["_a", advertiserId],
  ];
  const report = (event: string) => {
    if (status.ready) {
      const number = Math.ceil(1e9 * Math.random());
      const query = queryOf([["_e", event], ["_t", number], ...identity()]);
      image(`https://d.adroll.com/consent/hod?${query}`);
    }
  };

  const view = createBannerView(labels);
  const { container } = view;
  const showIcon = () => {
    view.showIcon();
    document.body.style.overflow = pageOverflow;
    status.state = "icon";
  };
  const showBanner = () => {
    view.showBanner();
    document.body.style.overflow = pageOverflow;
    status.state = "banner";
  };
  /** Do not open the banner again for a day, here and in other tabs. */
  const markSeen = () => {
    writeStorage("localStorage", bannerSeenKey, String(Date.now()));
    showIcon();
  };
  const register = (values: Query) => {
    const parameters: Query = [["_l", language], ...values];
    status.consentParams = Object.fromEntries(parameters);
    const complete = (event: string) =>
      queryOf([
        ...parameters,
        ["_v", 18],
        ["_tcf", "2"],
        ["_dv", displayedPartners()],
        ["iab", "2"],
        ["_e", event],
        ...identity(),
      ]);
    // The next page repeats the choice if this request does not arrive.
    setCookie("__adroll_consent_params", complete("deferred_consent"));
    onChoice(complete("timely_consent"));
  };
  const closeOverlay = () => {
    if (overlay) {
      show(overlay.node, false);
    }
  };
  const decide = (event: string, values: Query) => {
    closeOverlay();
    markSeen();
    report(event);
    register(values);
  };
  const showOverlay = () => {
    choice = createChoice(globals.__adroll_consent_data?.eucookie ?? {});
    if (!overlay) {
      overlay = createOverlay({
        labels,
        language,
        onAllowAll: () => decide("click_allow_all_btn_choice", [["_c", 1]]),
        onAllowSelected: () => {
          if (choice.allowsAdroll) {
            decide("click_allow_n", choice.parameters());
          }
        },
        onBack: () => {
          closeOverlay();
          showBanner();
        },
        onRejectAll: () => decide("click_reject_all", [["_c", 0]]),
        onSwitch: (kind, id, on) => {
          for (const partner of choice.set(kind, id, on)) {
            report(eventOf(partner));
          }
          overlay?.update(choice);
        },
        onTab: (tab) =>
          report(
            tab === "partners"
              ? "click_select_vendors"
              : "click_select_purposes_features"
          ),
        terms,
      });
      container.append(overlay.node);
    }
    overlay.update(choice);
    view.hide();
    show(overlay.node, true);
    document.body.style.overflow = "hidden";
  };

  onClick(view.buttons.allow, () => decide("click_allow_all_btn", [["_c", 1]]));
  onClick(view.buttons.decline, () => decide("click_reject_main", [["_c", 0]]));
  onClick(view.buttons.close, () => {
    showIcon();
    report("click_close_icon");
    onChange();
  });
  onClick(view.buttons.icon, () => {
    report("click_persistent_icon");
    showBanner();
    onChange();
  });
  onClick(view.buttons.settings, () => {
    report("click_learn_more");
    showOverlay();
  });
  for (const list of [view.buttons.partners, view.buttons.purposes]) {
    onClick(list, () => {
      report("click_partners_link");
      showOverlay();
    });
  }

  // The container stays the last node of the page, so nothing else covers it.
  let lastNode: ChildNode | null = container;
  const observer = new MutationObserver(() => {
    const { lastChild } = document.body;
    if (lastChild !== container && lastChild !== lastNode) {
      lastNode = lastChild;
      document.body.append(container);
    }
  });
  const answered = Number(readStorage("localStorage", bannerSeenKey) ?? 0);
  document.body.append(container);
  observer.observe(document.body, { childList: true });
  status.ready = true;
  window.addEventListener(
    "storage",
    ({ key, newValue }) => {
      if (key === bannerSeenKey && isRecent(Number(newValue ?? 0))) {
        closeOverlay();
        showIcon();
      }
    },
    { signal }
  );
  signal.addEventListener(
    "abort",
    () => {
      observer.disconnect();
      container.remove();
      document.body.style.overflow = pageOverflow;
    },
    { once: true }
  );
  if ((globals.__adroll_consent ?? null) !== null || isRecent(answered)) {
    showIcon();
  } else {
    showBanner();
    onChange();
  }
};
