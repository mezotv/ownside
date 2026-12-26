import type { Fields, Value } from "@ownside/core/values";
import { textOf } from "@ownside/core/values";

import { box, show } from "./survey-parts.js";
import type { SurveyContext } from "./survey-parts.js";

/** Put a limit into a text of the account, or into the usual one. */
export const limitText = (
  own: Value,
  name: string,
  limit: Value,
  usual: string
) =>
  textOf(own)
    ? String(own).replace(`%${name}%`, String(limit))
    : usual.replace("#", String(limit));

const faultOf = (text: string, step: Fields, content: Fields) => {
  const { isCommentMandatory, maxCommentLength, minCommentLength } = step;
  if (isCommentMandatory && !text) {
    return (
      textOf(content.mandatoryValidationText) || "Please insert your comment"
    );
  }
  if (text.length < Number(minCommentLength ?? 0)) {
    return limitText(
      content.minCharsValidationText,
      "minCommentLength",
      minCommentLength,
      "Comment should be minimum # characters"
    );
  }
  return text.length > Number(maxCommentLength ?? Number.POSITIVE_INFINITY)
    ? limitText(
        content.maxCharsValidationText,
        "maxCommentLength",
        maxCommentLength,
        "Comment can be at most # characters"
      )
    : "";
};

/** A field for a comment, which checks its length while people type. */
export const createComment = (fields: Fields, context: SurveyContext) => {
  const area = document.createElement("textarea");
  area.placeholder =
    textOf(fields.placeholderText) ||
    "Share your thoughts about your choice...";
  const message = box(
    "apt-error-message",
    [],
    "Comment can be at most 1000 characters"
  );
  const check = () => {
    const fault = faultOf(
      area.value.trim(),
      fields,
      context.engagement.content
    );
    message.textContent = fault;
    area.classList.toggle("error", fault !== "");
    show(message, fault !== "");
    return fault === "";
  };
  area.addEventListener("keyup", check, { signal: context.signal() });
  return { area, check, message };
};
