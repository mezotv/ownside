const isInterfaceEvent = (event: Event): event is UIEvent => "view" in event;
const viewOf = (event: Event | undefined) =>
  (event && isInterfaceEvent(event) && event.view) || window;

/** Measure milliseconds from the start of a run. Events carry their own timestamps. */
export const createClock = () => {
  const start = performance.now() + performance.timeOrigin;
  return (event?: Event) => {
    const elapsed =
      event && event.timeStamp > 0 ? event.timeStamp : performance.now();
    // Events from an embedded document count from that document's own origin.
    const origin = viewOf(event).performance.timeOrigin;
    return Math.max(Math.round(elapsed + origin - start), 0);
  };
};
export type Clock = ReturnType<typeof createClock>;
