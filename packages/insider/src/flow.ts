/** What the visitor agreed to: 1 essential, 2 analytics, 3 or none everything. */
export type ConsentFlow = 1 | 2 | 3;
export const FLOW = { analytics: 2, essential: 1, marketing: 3 } as const;

/** Insider reads the visitor's choice from `window.insiderFlow`. */
export const createFlow = (read: () => ConsentFlow | undefined) => ({
  get analyticsOnly() {
    return read() === FLOW.analytics;
  },
  get current() {
    return read();
  },
  get essentialOnly() {
    return read() === FLOW.essential;
  },
  /** Some features need full consent. Without a choice, everything is allowed. */
  get full() {
    return (read() ?? FLOW.marketing) === FLOW.marketing;
  },
});
export type Flow = ReturnType<typeof createFlow>;
