import type { Fields } from "@ownside/core/values";
import { textOf } from "@ownside/core/values";

import { block, plain, styleText } from "./embed-shell.js";
import type { View } from "./forms-view.js";

const image =
  "https://static.hsappstatic.net/ui-images/static-2.343/optimized/errors/general.svg";
/**
 * Stands where a form would be that HubSpot does not hand out. The frame stays hidden,
 * so that only the space of this picture shows.
 */
export const errorView = (key: string): View => ({
  attributes: {
    "data-error-key": key,
    role: "alert",
    style: styleText({
      alignItems: "center",
      backgroundColor: "#f5f8fa",
      display: "flex",
      flexDirection: "column",
      justifyContent: "center",
      padding: "30px",
    }),
  },
  children: [
    {
      attributes: { alt: key, height: "175px", src: image, width: "175px" },
      tag: "img",
    },
  ],
  key: "error",
  tag: "div",
});
/** Stands where a form was that takes no more answers. */
export const closedView = (instanceId: string, translations: Fields): View => {
  const text =
    textOf(translations.SUBMISSION_BLOCKED_FORM_UNPUBLISHED) ||
    "This form is no longer accepting submissions. Thank you for your interest.";
  return {
    children: [
      block("Step", {}, [
        plain("Step__Content", [
          block("Row", {}, [
            {
              ...block(
                "RichText",
                {
                  id: `${instanceId}-r`,
                  style: "padding: 20px; text-align: center; font-size: 20px;",
                },
                []
              ),
              html: `<b>${text}</b>`,
            },
          ]),
        ]),
      ]),
    ],
    key: "closed",
    tag: "div",
  };
};
