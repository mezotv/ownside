import type { Campaign } from "./site.js";

const byFlag = (left = false, right = false) => Number(right) - Number(left);
const byPriority = (left?: number | null, right?: number | null) => {
  if (left === right || !(left || right)) {
    return 0;
  }
  if (!left || !right) {
    return left ? -1 : 1;
  }
  return left - right;
};

/** Campaign ids in the order in which they may run. */
export const orderCampaigns = (campaigns: Record<string, Campaign>) =>
  Object.entries(campaigns)
    .toSorted(
      ([leftId, left], [rightId, right]) =>
        byFlag(left.isMultiTouch, right.isMultiTouch) ||
        byFlag(left.isTouchPoint, right.isTouchPoint) ||
        byPriority(left.priority, right.priority) ||
        Number(leftId) - Number(rightId)
    )
    .map(([id]) => id);

interface Overlay {
  free: boolean;
  owner?: string;
}
/** Which campaigns of a page view already had their turn. */
export const createRound = (
  campaigns: Record<string, Campaign>,
  ids: string[],
  settled: () => void
) => {
  let multiTouchLeft = ids.filter((id) => campaigns[id]?.isMultiTouch).length;
  const left = new Set<string>();
  const overlay: Overlay = { free: true };
  const executed = new Map<string, boolean>();
  const settle = () => {
    if (multiTouchLeft <= 0 && !left.size) {
      settled();
    }
  };
  return {
    /** Whether the campaigns that this one waits for had their turn. */
    canRun(id: string) {
      return (
        multiTouchLeft <= 0 &&
        !campaigns[id]?.campaignDeps?.some((dependency) => left.has(dependency))
      );
    },
    /** Finish a multi-touch campaign and say which touch points it starts. */
    finishMultiTouch(touchPoints: string[] = []) {
      for (const id of touchPoints) {
        executed.set(id, false);
        left.add(id);
      }
      multiTouchLeft -= 1;
      settle();
    },
    finishTouchPoint(id: string, ran = false) {
      if (campaigns[id]?.isTouchPoint) {
        left.delete(id);
        executed.set(id, ran);
        settle();
      }
    },
    /** One overlay may show on every page view. */
    overlay,
    /** Whether a campaign gives way to a touch point that ran. */
    yields: (id: string) =>
      campaigns[id]?.campaignDeps?.some((dependency) =>
        executed.get(dependency)
      ) ?? false,
  };
};
export type Round = ReturnType<typeof createRound>;
