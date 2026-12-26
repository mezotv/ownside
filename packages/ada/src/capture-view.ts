import type { Capture } from "./state.js";
import type { Ui } from "./ui.js";

/** The texts around the field while the bot waits for a certain answer. */
export const captureTexts = ({ text }: Pick<Ui, "text">, capture: Capture) => {
  switch (capture.validation) {
    case "email": {
      return {
        complete: "email",
        error: text("CAPTURE_EMAIL_INVALID"),
        hint: text("CAPTURE_EMAIL_HINT"),
        keyboard: "email",
        label: text("EMAIL_ADDRESS"),
      };
    }
    case "phone":
    case "phone_number": {
      return {
        complete: "tel",
        error: text("CAPTURE_PHONE_NUMBER_INVALID"),
        hint: text("CAPTURE_PHONE_NUMBER_HINT"),
        keyboard: "tel",
        label: text("PHONE_NUMBER"),
      };
    }
    default: {
      return {
        complete: undefined,
        error: capture.error ?? "",
        hint: "",
        keyboard: undefined,
        label: capture.placeholder ?? text("CAPTURE_INPUT"),
      };
    }
  }
};
