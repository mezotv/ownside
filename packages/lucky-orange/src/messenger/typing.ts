import type { Fields, Value } from "@ownside/core/values";

/** Say which words differ. A word that is gone becomes null. */
const compareWords = (before: readonly string[], after: readonly string[]) => {
  const changes: Fields = {};
  for (
    let index = 0;
    index < Math.max(before.length, after.length);
    index += 1
  ) {
    const word = after[index];
    if (word !== before[index]) {
      changes[index] = word ?? null;
    }
  }
  return changes;
};

/** Report that the visitor types and, with a preview, each finished word. */
export const createTyping = (
  tell: (payload: Value) => void,
  hasPreview: boolean
) => {
  let words: string[] = [];
  let isTyping = false;
  return {
    change(text: string) {
      const current = text.match(/\S+/gu) ?? [];
      if (!text) {
        tell(false);
      } else if (hasPreview && current.length > 1) {
        const finished = current.slice(0, -1);
        const changes = compareWords(words, finished);
        if (Object.keys(changes).length > 0) {
          tell(changes);
        }
        words = finished;
      } else if (!hasPreview && !isTyping) {
        tell(true);
      }
      isTyping = Boolean(text);
    },
    /** The draft became a message. */
    sent(text: string) {
      const current = text.match(/\S+/gu) ?? [];
      tell("sent");
      if (hasPreview && current.length > 1) {
        words = current;
        tell(false);
      }
      isTyping = false;
    },
  };
};
