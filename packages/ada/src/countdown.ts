import type { Text } from "./labels.js";

export const leftText = (text: Text, count: number) => {
  if (count === 0) {
    return text("CHARACTER_LIMIT_REACHED");
  }
  return text(
    count === 1 ? "CHARACTERS_LEFT_SINGULAR" : "CHARACTERS_LEFT_PLURAL",
    { count }
  );
};

/** Tell screen readers now and then how many characters are left. */
export const createCountdown = (
  node: HTMLElement,
  text: Text,
  marks: readonly number[]
) => {
  let before = Number.POSITIVE_INFINITY;
  return (length: number, limit: number) => {
    const left = Math.max(0, limit - length);
    if (marks.some((mark) => before > mark && left <= mark)) {
      node.textContent = leftText(text, left);
    } else if (left > before) {
      node.textContent = "";
    }
    before = left;
  };
};
