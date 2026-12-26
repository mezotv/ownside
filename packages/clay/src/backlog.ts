import type { Fields } from "@ownside/core/values";

const lifetime = 1_800_000;
const mostItems = 200;
const mostPerPriority = [0, 70, 50, 30, 20];

export interface Waiting {
  attempts: number;
  event: Fields;
  priority: number;
  since: number;
}
const priorityOf = ({ type }: Fields) => {
  if (type === "pageview") {
    return 1;
  }
  return type === "sdk_error" || type === "sdk_health" ? 4 : 2;
};

/** Events that wait while the service is unavailable. The newest page views survive longest. */
export const createBacklog = (dropped: (amount: number) => void) => {
  let items: Waiting[] = [];
  return {
    add(event: Fields, attempts = 0) {
      const now = Date.now();
      const all = [
        ...items,
        { attempts, event, priority: priorityOf(event), since: now },
      ];
      const recent = all.filter(({ since }) => now - since <= lifetime);
      items = mostPerPriority
        .flatMap((most, priority) =>
          recent
            .filter((item) => item.priority === priority)
            .toSorted((left, right) => right.since - left.since)
            .slice(0, most)
        )
        .slice(0, mostItems);
      if (all.length > items.length) {
        dropped(all.length - items.length);
      }
    },
    take: (amount = mostItems) => items.splice(0, amount),
  };
};
