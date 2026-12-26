import type { Choice, Switch } from "./banner-choice.js";
import { interestPurposes, ownKey } from "./banner-choice.js";
import { button, element, show } from "./banner-dom.js";
import type { Child } from "./banner-dom.js";
import { partners } from "./banner-partners.js";
import type {
  Labels,
  Language,
  Partner,
  Registration,
  Term,
  Terms,
} from "./banner-types.js";

export interface OverlayOptions {
  labels: Labels;
  language: Language;
  onAllowAll: () => void;
  onAllowSelected: () => void;
  onBack: () => void;
  onRejectAll: () => void;
  /** The visitor moved a switch. */
  onSwitch: (kind: Switch, id: string, on: boolean) => void;
  onTab: (tab: "partners" | "purposes") => void;
  terms: Terms;
}

const listOfItems = (items: Child[]) =>
  element("ul", {}, ...items.map((item) => element("li", {}, item)));
const link = (address: string) =>
  element(
    "a",
    { href: address, rel: "noopener", target: "_blank" },
    address.replace(/[#?].*/u, "")
  );
const titled = (title: string, content: Child) => [
  element("p", {}, title),
  content,
];

const table = (
  id: string,
  titles: [title: string, interest?: string, consent?: string],
  rows: Child[]
) =>
  element(
    "table",
    { class: "adroll-purposes-table" },
    element(
      "thead",
      {},
      element(
        "tr",
        { class: "row-header" },
        ...[0, 1, 2].map((column) => element("th", {}, titles[column] ?? ""))
      )
    ),
    element("tbody", { id }, ...rows)
  );

const names = (known: Term[], numbers: number[]) =>
  listOfItems(numbers.map((number) => known[number - 1]?.[0] ?? ""));
const outside = (label: string, id: string, address: string) =>
  element("a", { href: address, id, rel: "noopener", target: "_blank" }, label);

const row = (
  title: Child,
  contents: Child[],
  interest: Child = "",
  consent: Child = ""
) => {
  const control = button(
    element("strong", { class: "adroll_item_name" }, title),
    { "aria-expanded": "false", class: "adroll_accordion_control" },
    () => {
      const open = control.classList.toggle("adroll_acopen");
      control.setAttribute("aria-expanded", String(open));
    }
  );
  return element(
    "tr",
    { class: "adroll-row" },
    element(
      "td",
      { class: "adroll-column" },
      control,
      element("div", { class: "adroll_accordion_contents" }, ...contents)
    ),
    element("td", { class: "button-td" }, interest),
    element("td", { class: "button-td" }, consent)
  );
};

/** The page on which the visitor allows or refuses purposes and companies. */
export const createOverlay = ({
  labels: { details, mechanisms, text },
  language,
  onAllowAll,
  onAllowSelected,
  onBack,
  onRejectAll,
  onSwitch,
  onTab,
  terms,
}: OverlayOptions) => {
  const switches: { id: string; input: HTMLInputElement; kind: Switch }[] = [];

  const toggle = (kind: Switch, id: string, label: string) => {
    const input = element("input", {
      "aria-label": label,
      class: `${kind} ${kind}__${id}`,
      "data-id": id,
      "data-tcf": kind,
      type: "checkbox",
    });
    input.addEventListener("change", () => onSwitch(kind, id, input.checked));
    switches.push({ id, input, kind });
    return element(
      "label",
      { class: "adroll_consent_switch" },
      input,
      element("span", { class: "adroll_consent_slider" })
    );
  };
  const termRow = (
    [name = "", description = "", ...examples]: Term,
    interest?: Child,
    consent?: Child
  ) =>
    row(
      name,
      [
        element("p", {}, description),
        ...(examples.length > 0
          ? titled(text.examples, listOfItems(examples))
          : []),
      ],
      interest,
      consent
    );
  const purposeRow = (term: Term, index: number) => {
    const id = String(index + 1);
    const [name = ""] = term;
    return termRow(
      term,
      interestPurposes.includes(index + 1)
        ? toggle("adroll_checkbox_purpose_li", id, `${name}: ${text.interest}`)
        : "",
      toggle("adroll_checkbox_purpose", id, `${name}: ${text.consent}`)
    );
  };

  const duration = ({ cookieSeconds }: Registration) =>
    cookieSeconds === null
      ? text.sessionStorage
      : text.days
          .replace("{days}", String(cookieSeconds / 86_400))
          .replace("{seconds}", String(cookieSeconds));
  const registration = (iab: Registration) => {
    const uses: [string, Term[], number[]][] = [
      [text.features, terms.features, iab.features],
      [text.purposesConsent, terms.purposes, iab.purposes],
      [text.purposesInterest, terms.purposes, iab.interests],
      [text.specialFeatures, terms.specialFeatures, iab.specialFeatures],
      [text.specialPurposes, terms.specialPurposes, iab.specialPurposes],
      [text.dataCategories, terms.dataCategories, iab.dataCategories],
    ];
    const facts: [keyof typeof details, string][] = [
      ["address", iab.address.replaceAll(";", ", ")],
      ["contact", iab.contact],
      ["regions", iab.regions.join(", ")],
      ["environments", iab.environments.join(", ")],
      ["services", iab.services.join(", ")],
      ["transfers", iab.transfers ? "✓" : "–"],
      [
        "mechanisms",
        iab.mechanisms.map((name) => mechanisms[name] ?? name).join(", "),
      ],
    ];
    const [policy, claim] = iab.urls[language] ?? iab.urls.en ?? [];
    return [
      ...titled(text.cookieDuration, listOfItems([duration(iab)])),
      ...uses.flatMap(([title, known, numbers]) =>
        numbers.length > 0 ? titled(title, names(known, numbers)) : []
      ),
      ...titled(
        text.details,
        listOfItems(
          facts.map(([name, value]) => `${details[name][0]}: ${value}`)
        )
      ),
      ...(policy ? titled(text.policy, link(policy)) : []),
      ...(claim ? titled(text.interestClaim, link(claim)) : []),
    ];
  };
  const partnerRow = ({ iab, key, name, policy }: Partner) =>
    row(
      name,
      iab
        ? registration(iab)
        : [
            element("p", {}, text.otherPartner.replace("{name}", name)),
            ...(policy ? titled(text.policy, link(policy)) : []),
          ],
      iab && iab.interests.length > 0
        ? toggle("adroll_checkbox_consent_li", key, `${name}: ${text.interest}`)
        : "",
      toggle("adroll_checkbox_consent", key, `${name}: ${text.consent}`)
    );

  const sorted = partners.toSorted((one, two) =>
    one.name < two.name ? -1 : 1
  );
  const others = sorted.filter(({ key }) => key !== ownKey);
  const own = sorted.filter(({ key }) => key === ownKey);
  const allowSelected = button(
    text.allowSelected,
    { class: "adroll_consent_button", id: "adroll_consent_allow_N" },
    onAllowSelected
  );
  const tabs = element("div", { id: "adroll_purposes_partners_toggle" });
  const selectTab = (tab: "partners" | "purposes") => {
    tabs.className = `adroll_purposes_partners_toggle adroll_${tab}_active`;
  };
  const tabButton = (tab: "partners" | "purposes", label: string) =>
    button(label, { id: `adroll_toggle_${tab}` }, () => {
      selectTab(tab);
      onTab(tab);
    });
  selectTab("purposes");
  tabs.append(
    element(
      "div",
      { class: "adroll_toggle_tabs" },
      tabButton("purposes", text.purposesFeatures),
      tabButton("partners", text.partners)
    ),
    element(
      "div",
      { class: "adroll_consent_panel", id: "adroll_panel_purposes" },
      table(
        "adroll_purposes_table",
        [text.purposes, text.interest, text.consent],
        terms.purposes.map(purposeRow)
      ),
      table(
        "adroll_special_features_table",
        [text.specialFeatures, "", text.consent],
        terms.specialFeatures.map((term, index) =>
          termRow(
            term,
            "",
            toggle(
              "adroll_consent_specfeat",
              String(index + 1),
              `${term[0]}: ${text.consent}`
            )
          )
        )
      ),
      table(
        "adroll_special_purposes_table",
        [text.specialPurposes],
        terms.specialPurposes.map((term) => termRow(term))
      ),
      table(
        "adroll_features_table",
        [text.features],
        terms.features.map((term) => termRow(term))
      ),
      table(
        "adroll_additional_info_table",
        [text.details],
        Object.values(details).map((detail) => termRow(detail))
      ),
      table(
        "adroll_data_categories_table",
        [text.dataCategories],
        terms.dataCategories.map((term) => termRow(term))
      )
    ),
    element(
      "div",
      { class: "adroll_consent_panel", id: "adroll_panel_partners" },
      table(
        "adroll_non_iab_partner_table",
        [text.otherPartners, "", text.consent],
        others.filter(({ iab }) => !iab).map(partnerRow)
      ),
      table(
        "adroll_partner_table",
        [text.iabPartners, text.interest, text.consent],
        others.filter(({ iab }) => iab).map(partnerRow)
      )
    )
  );
  const node = element(
    "div",
    {
      "aria-label": text.customize,
      "aria-modal": "true",
      class: "adroll_consent_overlay",
      id: "adroll_consent_overlay",
      role: "dialog",
    },
    element(
      "div",
      { class: "adroll_modal_background" },
      button(
        text.back,
        { class: "adroll_consent_close", id: "adroll_consent_close" },
        onBack
      ),
      element("div", { class: "adroll_consent_overlay_title" }, text.customize),
      element(
        "div",
        { class: "adroll_consent_actions" },
        button(
          text.allowAll,
          { class: "adroll_consent_button", id: "adroll_consent_allow_all" },
          onAllowAll
        ),
        allowSelected,
        button(
          text.declineAll,
          { class: "adroll_consent_button", id: "adroll_consent_reject_all" },
          onRejectAll
        )
      ),
      element(
        "div",
        { class: "adroll_consent_overlay_text" },
        element("p", {}, text.summary),
        element("p", {}, text.cookies),
        outside(
          text.privacyNotice,
          "adroll_privacy_notice_link",
          "https://www.nextroll.com/privacy"
        ),
        " · ",
        outside(
          text.trustCenter,
          "adroll_trust_center_link",
          "https://www.nextroll.com/trust-center"
        )
      ),
      table(
        "adroll_nextroll_table",
        [text.iabPartner, "", text.consent],
        own.map(partnerRow)
      ),
      tabs
    )
  );
  return {
    node,
    /** Show the choice in every switch. */
    update(choice: Choice) {
      for (const { id, input, kind } of switches) {
        input.checked = choice.isOn(kind, id);
      }
      show(allowSelected, choice.allowsAdroll, "inline-block");
    },
  };
};
export type Overlay = ReturnType<typeof createOverlay>;
