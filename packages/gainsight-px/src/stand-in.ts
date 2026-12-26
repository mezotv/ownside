/** What stands in the page for an element inside of a frame. */
export interface StandIn {
  /** The frame in this page that the element is in. */
  readonly holder: Element;
  /** Bring the element into view inside of its frame. */
  scroll: () => void;
  /** Tell when people use the element. */
  watch: (trigger: string, onUsed: () => void, signal: AbortSignal) => void;
}
const known = new WeakMap<Element, StandIn>();
export const standInOf = (element: Element) => known.get(element);
export const useStandIn = (element: Element, standIn: StandIn) => {
  known.set(element, standIn);
};
