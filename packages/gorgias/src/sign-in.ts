import { element, iconButton } from "@ownside/widget/dom";

import type { App } from "./app.js";
import { button } from "./controls.js";
import { isEmail } from "./email.js";
import { errorCode } from "./http.js";
import type { Channel } from "./portal.js";
import { keys } from "./storage.js";

const digits = 6;
const phone = /^\+?[\d\s().-]{7,20}$/u;

/** `orders` unlocks the order pages. `identity` proves who writes. */
export type SignInMode = "assistant" | "flow" | "orders";
export interface SignedIn {
  email?: string;
  token?: string;
}

const failureText = (app: App, reason: string) => {
  switch (reason) {
    case "INVALID_PHONE_NUMBER": {
      return app.texts.portal("invalidPhoneNumber");
    }
    case "INVALID_CODE":
    case "incorrect-code": {
      return app.texts.portal("invalidCode");
    }
    case "MAX_VERIFICATION_ATTEMPTS_REACHED":
    case "maximum-verification-attempts-reached": {
      return app.texts.portal("maxVerificationAttemptsReached");
    }
    case "INVALID_EMAIL": {
      return app.texts.portal("invalidEmail");
    }
    default: {
      return app.texts.app("actionPostbackError");
    }
  }
};

/** Six inputs that accept typing, deleting and a pasted code. */
const createCodeInput = (label: string, onComplete: (code: string) => void) => {
  const inputs = Array.from({ length: digits }, (_value, index) =>
    element("input", {
      "aria-label": `${label} ${index + 1}`,
      autocomplete: index === 0 ? "one-time-code" : "off",
      inputmode: "numeric",
      type: "text",
    })
  );
  const check = () => {
    const code = inputs.map(({ value }) => value).join("");
    if (code.length === digits) {
      onComplete(code);
    }
  };
  for (const [index, input] of inputs.entries()) {
    input.addEventListener("input", () => {
      const typed = input.value.replaceAll(/\D/gu, "");
      for (const [offset, digit] of [...typed].entries()) {
        const target = inputs[index + offset];
        if (target) {
          target.value = digit;
        }
      }
      if (!typed) {
        input.value = "";
        return;
      }
      inputs[Math.min(index + typed.length, digits - 1)]?.focus();
      check();
    });
    input.addEventListener("keydown", ({ key }) => {
      if (key === "Backspace" && !input.value) {
        inputs[index - 1]?.focus();
      }
    });
  }
  return {
    clear() {
      for (const input of inputs) {
        input.value = "";
      }
      inputs[0]?.focus();
    },
    node: element("div", { class: "code" }, ...inputs),
  };
};

interface Steps {
  askAddress?: () => void;
}

/** Prove an email address or phone number with a code, in a sheet over the chat. */
export const openSignIn = (app: App, mode: SignInMode, signal: AbortSignal) => {
  const { chat, portal, texts } = app;
  const { promise, resolve } = Promise.withResolvers<SignedIn | undefined>();
  const body = element("div", { class: "drawer-body" });
  const title = element("h3");
  const alert = element("p", { class: "problem", role: "alert" });
  const close = iconButton("close", `${texts.app("close")} sign-in`);
  const sheet = element(
    "section",
    { "aria-label": texts.portal("signIn"), class: "drawer", role: "dialog" },
    element("div", { class: "drawer-head" }, title, close),
    body,
    alert
  );
  let channel: Channel = "email";
  const finish = (result?: SignedIn) => {
    sheet.remove();
    resolve(result);
  };
  close.addEventListener("click", () => finish());
  signal.addEventListener("abort", () => finish(), { once: true });
  const show = (heading: string, ...nodes: Node[]) => {
    title.textContent = heading;
    alert.textContent = "";
    body.replaceChildren(...nodes);
    body.querySelector("input")?.focus();
  };

  const accept = async (address: string, code: string) => {
    if (mode !== "orders") {
      const answer = await portal.verifyIdentity(channel, address, code);
      if (answer.token) {
        app.storage.set(keys.flowsToken, answer.token);
      }
      return { ...answer, email: channel === "email" ? address : undefined };
    }
    return portal.verifyCode(channel, address, code);
  };
  const complete = async (address: string, code: string, clear: () => void) => {
    alert.textContent = "";
    const answer = await accept(address, code);
    if (signal.aborted) {
      return;
    }
    if (answer.error !== undefined) {
      alert.textContent =
        answer.status === 401 || answer.status === 400
          ? texts.portal("invalidCode")
          : failureText(app, answer.error);
      clear();
      return;
    }
    finish({
      ...(answer.email && { email: answer.email }),
      ...(answer.token && { token: answer.token }),
    });
  };
  const offersPhone = () => {
    const { flag } = app.account;
    return !(
      flag("chat-disable-sms-auth-for-ssp-enabled") ||
      (mode === "flow" && flag("chat-disable-sms-auth-for-flows")) ||
      (mode !== "orders" &&
        app.features.assistant() &&
        flag("chat-disable-sms-auth-for-ai-agent-enabled"))
    );
  };
  /** Steps that lead back to an earlier one. */
  const steps: Steps = {};
  const askCode = (address: string, resend: () => void) => {
    const code = createCodeInput(
      texts.portal("verificationCodeField"),
      (value) => {
        void complete(address, value, code.clear);
      }
    );
    const change = button(texts.portal("change"), "plain", () =>
      steps.askAddress?.()
    );
    change.setAttribute("aria-label", "Change email address");
    show(
      texts.portal(channel === "email" ? "checkEmail" : "enterCode"),
      element("p", {}, `${texts.portal("enterCode")} ${address} `, change),
      code.node,
      element("p", { class: "hint" }, texts.portal("codeWillExpire")),
      button(texts.portal("resendCode"), "secondary", resend)
    );
  };
  const send = async (address: string) => {
    const answer = await portal.sendCode(channel, address);
    if (signal.aborted || !sheet.isConnected) {
      return;
    }
    if (answer.ok) {
      askCode(address, () => {
        void send(address);
      });
    } else {
      alert.textContent = failureText(app, errorCode(answer));
    }
  };
  const askAddress = () => {
    const email = channel === "email";
    const label = texts.portal(email ? "yourEmail" : "yourPhoneNumber");
    const input = element("input", {
      autocomplete: email ? "email" : "tel",
      name: email ? "email" : "tel",
      placeholder: email ? "your@email.com" : "+44 20 7123 4567",
      type: email ? "email" : "tel",
    });
    const form = element(
      "form",
      { novalidate: true },
      element("label", {}, `${label} *`, input),
      element(
        "button",
        { class: "primary", type: "submit" },
        texts.portal("continue")
      )
    );
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const address = input.value.trim();
      if (email ? isEmail(address) : phone.test(address)) {
        void send(address);
      } else {
        alert.textContent = texts.portal(
          email ? "invalidEmail" : "invalidPhoneNumber"
        );
      }
    });
    show(
      texts.portal("signIn"),
      form,
      ...(offersPhone()
        ? [
            button(
              texts.portal(email ? "signInPhone" : "signInEmail"),
              "secondary",
              () => {
                channel = email ? "sms" : "email";
                askAddress();
              }
            ),
          ]
        : [])
    );
  };
  steps.askAddress = askAddress;
  const confirmAccount = (address: string, token: string) =>
    show(
      texts.portal("alreadySignedIn"),
      element("p", {}, `${texts.portal("signedWith")} ${address}`),
      button(texts.portal("continue"), "primary", () =>
        finish({ email: address, token })
      ),
      button(texts.portal("signInDifferentAccount"), "secondary", askAddress)
    );

  chat.messages.element.parentElement?.parentElement?.append(sheet);
  if (portal.signedIn && portal.token && portal.customerEmail) {
    confirmAccount(portal.customerEmail, portal.token);
  } else {
    askAddress();
  }
  return promise;
};

/** Ask before the customer signs out. */
export const openSignOut = (app: App, onDone: () => void) => {
  const { portal, texts } = app;
  const close = iconButton("close", texts.app("close"));
  const sheet = element(
    "section",
    { "aria-label": texts.portal("signOut"), class: "drawer", role: "dialog" },
    element(
      "div",
      { class: "drawer-head" },
      element("h3", {}, texts.portal("signedWith")),
      close
    ),
    element("p", {}, portal.customerEmail),
    button(texts.portal("signOut"), "primary", () => {
      sheet.remove();
      portal.signOut();
      onDone();
    })
  );
  close.addEventListener("click", () => sheet.remove());
  app.chat.messages.element.parentElement?.parentElement?.append(sheet);
};
