import { later } from "@ownside/core/client";
import { fieldsOf, textOf } from "@ownside/core/values";

import { NAMES } from "../names.js";
import type { Site } from "../site.js";
import { cleanHtml } from "./clean-html.js";
import { createCountryBox, showOverflow } from "./country-box.js";
import { delegate, within } from "./dom.js";
import { valueOf } from "./questions.js";
import type { ShownTemplate } from "./shown-template.js";

const address = "https://assets.api.useinsider.com/html/";
const boxes = ".ins-phone-country-code";
const content = ".ins-phone-country-code-content";
const responsive = "#ins-responsive-banner";
const banner = `${responsive} input[type="tel"]`;

/** Fill the lists of countries next to phone fields. */
export const followCountryCodes = (
  { life, wrapper }: ShownTemplate,
  site: Site
) => {
  const { device, network, settings, store } = site;
  const version = Number(
    within(wrapper, "[data-html-version]").at(0)?.dataset.htmlVersion
  );
  const visitorCountry = () =>
    textOf(fieldsOf(store.get(NAMES.userLocation)).country);
  const load = (receive: (html: string) => void) => {
    const hasList = within(wrapper, ".ins-dynamic-country-code ul").length > 0;
    const file =
      hasList && !device.isMobile ? "new-country-codes" : "country-codes";
    network.get(`${address}${file}.html`, ({ ok, text }) => {
      if (ok && !life.aborted) {
        receive(text);
      }
    });
  };

  const apply = (code: string, country: string, list: HTMLElement) => {
    for (const element of within(wrapper, `${content} i`)) {
      element.textContent = code;
    }
    for (const element of within(wrapper, `${content} span`)) {
      element.textContent = country;
    }
    const box = list.parentElement;
    for (const field of box?.parentElement?.children ?? []) {
      if (field instanceof HTMLInputElement && field.type === "tel") {
        field.setAttribute("country-code", country.toLowerCase());
        field.dataset.dialCode = code;
      }
    }
    if (list instanceof HTMLSelectElement) {
      list.value = code;
    }
  };
  const choose = (option: HTMLElement | undefined, list: HTMLElement) => {
    if (option) {
      const code = option.dataset.dialCode ?? valueOf(option) ?? "";
      const country = option.dataset.countryName ?? "";
      apply(code, country.toUpperCase(), list);
    }
  };
  const fill = (html: string) => {
    for (const box of within(wrapper, boxes)) {
      const [list] = [...within(box, "select"), ...within(box, "ul")];
      const input = [...(box.parentElement?.children ?? [])].find(
        (sibling) => sibling instanceof HTMLInputElement
      );
      const country =
        input?.dataset.defaultCountry === "true"
          ? visitorCountry()
          : input?.getAttribute("country-code");
      if (list) {
        list.replaceChildren(cleanHtml(html));
        const name = CSS.escape((country ?? "").toLowerCase());
        choose(within(list, `[data-country-name="${name}"]`).at(0), list);
      }
    }
  };
  /** The newer forms start with the country where the visitor is. */
  const chooseVisitor = () => {
    const [field] = within(wrapper, banner);
    if (field?.dataset.defaultCountry !== "true") {
      return;
    }
    const country = (visitorCountry() ?? "tr").toLowerCase();
    const lists = within(wrapper, `${responsive} ${boxes}-list`);
    const named = `[data-country-name="${CSS.escape(country)}"]`;
    for (const item of lists.flatMap((list) => within(list, `li${named}`))) {
      item.click();
    }
    const option = lists
      .flatMap((list) => within(list, `option${named}`))
      .at(0);
    if (!device.isMobile || !option) {
      return;
    }
    const code = (valueOf(option) ?? "").replaceAll(/[()]/gu, "");
    for (const box of within(wrapper, content)) {
      for (const label of within(box, ".ins-dial-code")) {
        label.textContent = code;
      }
      for (const flag of within(box, ".ins-country-flag")) {
        flag.classList.remove(flag.className.split(" ")[1] ?? "none");
        flag.classList.add(country);
      }
      for (const input of within(
        box.closest(".ins-element-wrap"),
        'input[type="tel"]'
      )) {
        input.setAttribute("country-code", country);
        input.dataset.dialCode = code;
      }
    }
  };

  if (version > 1) {
    if (
      within(wrapper, ".ins-dynamic-country-code [role=listbox]").length > 0
    ) {
      load((html) => {
        for (const combo of within(wrapper, `${boxes}[role=combobox]`)) {
          showOverflow(combo);
          createCountryBox(life, combo, {
            countries: cleanHtml(html),
            location: visitorCountry() ?? "tr",
            phone: settings.phoneNumbers,
          });
        }
      });
    }
  } else if (within(wrapper, ".ins-dynamic-country-code").length > 0) {
    load((html) => {
      fill(html);
      later(life, 500, chooseVisitor);
    });
    delegate(life, "change", "select", ({ target }, list) => {
      const isOwn = wrapper.contains(list) && list.closest(boxes) !== null;
      if (isOwn && target instanceof HTMLSelectElement) {
        const [option] = target.selectedOptions;
        choose(option, list);
      }
    });
  }
};
