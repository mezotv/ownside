import { later } from "@ownside/core/client";
import { textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import type { PageContext } from "../context.js";
import { HubError } from "../hub-error.js";
import { box, heading, paragraph, spinner } from "../parts.js";
import { createProblem, input } from "./kit.js";

const length = 4;
const lifetime = 3000;
const tooMany = 429;

/** Ask for the code that the customer received by email. */
export const buildCodePage = ({ data, hub, signal }: PageContext) => {
  const { account, say, sms } = hub;
  const problem = createProblem();
  const waiting = box("k-contents");
  let isBusy = false;
  const digits = Array.from({ length }, () =>
    input({
      inputmode: "numeric",
      maxlength: 1,
      type: "text",
    })
  );
  const mark = (text?: string) => {
    problem.write(text);
    for (const digit of digits) {
      if (text) {
        digit.setAttribute("aria-invalid", "true");
      } else {
        digit.removeAttribute("aria-invalid");
      }
    }
  };
  /** Go on, or first ask for the consent to text messages. */
  const leave = () => {
    if (sms.isWanted && sms.status === "LOADING") {
      return;
    }
    if (sms.isDue) {
      hub.detour("/sms-consent", {}, true);
    } else {
      hub.resume(data);
    }
  };
  const send = async () => {
    if (isBusy) {
      return;
    }
    isBusy = true;
    waiting.replaceChildren(spinner());
    try {
      await account.verify(
        digits.map(({ value }) => value).join(""),
        textOf(data.email) ?? "",
        data.consentToMarketing !== false
      );
    } catch (error) {
      isBusy = false;
      waiting.replaceChildren();
      for (const digit of digits) {
        digit.value = "";
      }
      mark(
        say(
          error instanceof HubError && error.status === tooMany
            ? "customerHub.auth.verify.rateLimited"
            : "customerHub.auth.verify.genericError"
        )
      );
      digits[0]?.focus();
      later(signal, lifetime, () => mark());
      return;
    }
    if (signal.aborted) {
      return;
    }
    if (sms.isWanted) {
      for (const query of sms.queries) {
        query.watch(signal, leave);
      }
      sms.load();
    }
    leave();
  };
  const fill = (start: number, text: string) => {
    for (const [index, value] of [...text].entries()) {
      const digit = digits[start + index];
      if (digit) {
        digit.value = value;
      }
    }
    digits[Math.min(start + text.length, length - 1)]?.focus();
    if (start + text.length >= length) {
      void send();
    }
  };
  for (const [index, digit] of digits.entries()) {
    digit.addEventListener("input", () => {
      const value = digit.value.replaceAll(/\D/gu, "").slice(0, 1);
      const isClean = value === digit.value;
      digit.value = value;
      mark();
      if (isClean && value) {
        fill(index, value);
      }
    });
    digit.addEventListener("keydown", ({ key }) => {
      if (key === "Backspace" && digit.value === "") {
        digits[index - 1]?.focus();
      }
    });
  }
  const form = element("form", {}, box("k-digits", ...digits));
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void send();
  });
  form.addEventListener("paste", (event) => {
    event.preventDefault();
    fill(0, (event.clipboardData?.getData("text") ?? "").slice(0, length));
  });
  return box(
    "k-code",
    heading(3, say("customerHub.auth.verify.heading")),
    paragraph("small", [
      element("span", {}, say("customerHub.auth.verify.description1")),
      element("br"),
      element("span", {}, say("customerHub.auth.verify.description2")),
    ]),
    form,
    waiting,
    problem.node
  );
};
