import { writeStorage } from "@ownside/core/storage";

const name = "ada:consent";

/** Tell the other tabs that the visitor withdrew consent. Nothing stays stored. */
export const announceWithdrawal = () => {
  writeStorage("localStorage", name, "denied");
  writeStorage("localStorage", name, null);
};

/**
 * Hear about a withdrawal in another tab. A session that is gone says nothing,
 * because a reset deletes it too.
 */
export const followWithdrawal = (follow: () => void) => {
  const listener = ({ key, newValue }: StorageEvent) => {
    if (key === name && newValue) {
      follow();
    }
  };
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
};
