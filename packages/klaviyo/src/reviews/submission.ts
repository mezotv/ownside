import type { Fields } from "@ownside/core/values";
import { fieldsOf, textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { paint } from "../forms/theme.js";
import { encodeToken } from "../visit.js";
import type { Writing } from "./context.js";
import { openDialog } from "./dialog.js";
import type { Look } from "./look.js";
import { division, iconControl } from "./parts.js";

/** Where customers write: a page of Klaviyo in a new tab, or in a frame on this page. */
export type Submission = "frame" | "tab";

interface WriteOptions {
  base: string;
  company: string;
  look: Look;
  productId: string;
  signal: AbortSignal;
  submission: Submission;
  /** Klaviyo recognizes the customer by it. */
  token: string | undefined;
}

const firstHeight = 280;
const allRoom = 800;
/** The page in the frame says what it shows, and each step has its own height. */
const heights = new Map([
  ["deleted", firstHeight],
  ["editing", allRoom],
  ["loaded", firstHeight],
  ["loaded-confirmation", 400],
  ["loaded-logo", 340],
  ["loaded-question", 620],
  ["rating_selected", allRoom],
  ["store_review_started", allRoom],
  ["submitted", 400],
  ["submitted-question", 200],
]);

const openFrame = ({ look, signal: parent }: WriteOptions, url: string) => {
  const colors: Fields = fieldsOf(look.account.submission_modal_settings);
  const { close, node, signal } = openDialog(parent, {
    className: "kl_reviews__submission_modal__overlay",
    label: look.say("writeReviewButtonTitle"),
  });
  paint(node, {
    background: colors.onsite_overlay_color ?? "rgba(20, 20, 20, 100)",
  });
  const closer = iconControl(
    "close",
    "kl_reviews__submission_modal__loading_close",
    look.say("modalCloseButton")
  );
  closer.addEventListener("click", close);
  const loading = division("submission_modal__loading", closer);
  const frame = element("iframe", {
    class: "kl_reviews__submission_modal__frame",
    hidden: true,
    title: look.say("writeReviewButtonTitle"),
  });
  frame.src = url;
  if (colors.card_drop_shadow) {
    paint(frame, {
      "box-shadow": `0 0 40px 0 ${textOf(colors.card_drop_shadow_color) ?? "rgba(20, 20, 20, 100)"}`,
    });
  }
  const resize = (height: number) =>
    paint(frame, {
      height: `calc(${height}px - env(safe-area-inset-top) - env(safe-area-inset-bottom))`,
    });
  resize(firstHeight);
  window.addEventListener(
    "message",
    ({ data, source }) => {
      // Klaviyo listens to every window. Only the frame may speak here.
      if (source !== frame.contentWindow) {
        return;
      }
      const step = String(data);
      if (step === "close") {
        close();
        return;
      }
      const height = heights.get(step);
      if (height === undefined) {
        return;
      }
      if (step.startsWith("loaded")) {
        loading.remove();
        frame.hidden = false;
      }
      resize(height);
    },
    { signal }
  );
  node.append(loading, frame);
};

/** Let the customer write a review, or ask about the product. */
export const openWriting = (kind: Writing, options: WriteOptions) => {
  const { base, company, look, productId, submission, token } = options;
  const path = kind === "review" ? "rr" : "qq";
  const language = look.locale
    ? `&lang=${encodeURIComponent(look.locale)}`
    : "";
  const person = kind === "review" && token ? `&_kx=${encodeToken(token)}` : "";
  const url = `${base}/${path}/${encodeURIComponent(productId)}?company_id=${company}${language}${person}`;
  if (submission === "frame" && look.account.enable_onsite_review_submission) {
    openFrame(options, `${url}&onsiteEnabled=true`);
  } else {
    window.open(url, "_blank");
  }
};
