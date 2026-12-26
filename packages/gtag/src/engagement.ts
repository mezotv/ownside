/** Measure how long the page is visible, focused and not in the back/forward cache. */
export const engagement = (signal: AbortSignal, now = () => Date.now()) => {
  const state = {
    active: true,
    focused: document.hasFocus(),
    visible: !document.hidden,
  };
  const engaged = () => state.active && state.focused && state.visible;
  let startedAt = now();
  // Time since the last hit, and time since the session began.
  let recent = 0;
  let total = 0;

  const measure = () => {
    const current = now();
    if (engaged()) {
      recent += current - startedAt;
    }
    startedAt = current;
  };
  const change = (next: Partial<typeof state>) => {
    measure();
    Object.assign(state, next);
  };
  const listen = (
    target: EventTarget,
    type: string,
    next: () => Partial<typeof state>
  ) => target.addEventListener(type, () => change(next()), { signal });
  listen(window, "focus", () => ({ focused: true }));
  listen(window, "blur", () => ({ focused: false }));
  listen(window, "pageshow", () => ({ active: true }));
  listen(window, "pagehide", () => ({ active: false }));
  listen(document, "visibilitychange", () => ({ visible: !document.hidden }));

  const lap = () => {
    measure();
    total += recent;
    recent = 0;
  };
  return {
    /** Start the next interval. */
    lap,
    get recent() {
      measure();
      return recent;
    },
    /** A new session starts counting at zero. */
    restart() {
      lap();
      total = 0;
    },
    get total() {
      measure();
      return total + recent;
    },
  };
};
export type Engagement = ReturnType<typeof engagement>;
