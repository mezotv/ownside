import { quietly } from "@ownside/core/async";
import type { Fields } from "@ownside/core/values";

import type { Notes } from "./embed-notes.js";
import { captchaName, isCaptcha } from "./embed-parts.js";
import type { Part } from "./embed-parts.js";
import { block, hiddenInput, plain } from "./embed-shell.js";
import type { FieldKit } from "./embed-shell.js";
import { siteKeys } from "./forms-form.js";
import type { CaptchaHook } from "./forms-form.js";

type Status = "INVOKED" | "LOADED" | "NOT_APPLICABLE" | "NOT_LOADED" | "PASSED";
export interface CaptchaHost {
  /** What HubSpot switched on for the account. */
  controls: () => Fields;
  hook: CaptchaHook | undefined;
  notes: Notes;
  parts: readonly Part[];
  redraw: () => void;
}
/** The token with which Google vouches for a visitor. Its script belongs to the page. */
export const createEmbedCaptcha = ({
  controls,
  hook,
  notes,
  parts,
  redraw,
}: CaptchaHost) => {
  const part = parts.find(isCaptcha);
  let status: Status = part ? "NOT_LOADED" : "NOT_APPLICABLE";
  let token = "";
  const read = async () => {
    if (!part || !hook) {
      return;
    }
    const isInvisible = part.kind === "reCaptcha3";
    notes.add({ recaptchaVersion: isInvisible ? "v3" : "v2" });
    status = "INVOKED";
    token = await hook({
      action: "submit_form",
      isInvisible,
      siteKey: isInvisible ? siteKeys.invisible : siteKeys.visible,
    });
    status = token ? "PASSED" : "LOADED";
    redraw();
  };
  const answer = () =>
    hiddenInput(token, { id: "hs-recaptcha-response", name: captchaName });
  return {
    drawsWith({ host: { text }, shell: { idOf } }: FieldKit) {
      const statement = (name: string) =>
        plain(`${name}__Statement`, [
          text("RECAPTCHA_BADGE_STATEMENT") ||
            "This form is protected by reCAPTCHA.",
        ]);
      const badge = () =>
        plain("ReCaptchaV3__Badge__Container", [
          plain("ReCaptchaV3__Badge", [
            plain("ReCaptchaV3__Badge--text", [
              {
                children: [
                  `${text("RECAPTCHA_BADGE_TEXT") || "protected by"} `,
                  { children: ["reCAPTCHA"], key: "name", tag: "strong" },
                ],
                key: "text",
                tag: "span",
              },
            ]),
            plain("ReCaptchaV3__Badge--logo", [{ key: "logo", tag: "div" }], {
              "aria-hidden": "true",
            }),
          ]),
        ]);
      return {
        reCaptcha2(own: Part) {
          const { recaptchaLoadOnInteraction, recaptchaScriptPerformance } =
            controls();
          const isHidden = own.source.hideBadge === true;
          const isCustom = Boolean(
            recaptchaLoadOnInteraction || recaptchaScriptPerformance
          );
          const look = isHidden ? "hideBadge" : isCustom && "customBadge";
          return block(
            "ReCaptchaV2",
            {
              class: `hsfc-ReCaptchaV2${look ? ` hsfc-ReCaptchaV2--${look}` : ""}`,
              id: idOf(own),
            },
            [
              { isForeign: true, key: "box", tag: "div" },
              isHidden ? statement("ReCaptchaV2") : isCustom && badge(),
              answer(),
            ]
          );
        },
        reCaptcha3: (own: Part) =>
          block("ReCaptchaV3", { id: idOf(own) }, [
            own.source.hideBadge === true ? statement("ReCaptchaV3") : badge(),
            answer(),
          ]),
      };
    },
    /** Without an answer from the page, HubSpot decides about the form. */
    read: () => quietly(read()),
    /** Google accepts a token only once. */
    reset() {
      if (part && hook) {
        status = "LOADED";
        token = "";
      }
    },
    get status() {
      return status;
    },
  };
};
