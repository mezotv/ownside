const limits = { failures: 5, memory: 120_000, pause: 60_000, successes: 3 };

/** Stop calling a service that keeps failing, and try again after a minute. */
export const circuitBreaker = () => {
  let failures = 0;
  let successes = 0;
  let lastFailure = 0;
  let opensAt = 0;
  let state: "closed" | "open" | "trial" = "closed";
  const close = () => {
    failures = 0;
    successes = 0;
    lastFailure = 0;
    state = "closed";
  };
  const open = () => {
    opensAt = Date.now() + limits.pause;
    successes = 0;
    state = "open";
  };
  return {
    allows() {
      if (lastFailure && Date.now() - lastFailure > limits.memory) {
        close();
      }
      if (state === "open" && Date.now() >= opensAt) {
        state = "trial";
      }
      return state !== "open";
    },
    failed() {
      failures += 1;
      lastFailure = Date.now();
      if (state === "trial" || failures >= limits.failures) {
        open();
      }
    },
    worked() {
      if (state === "trial") {
        successes += 1;
        if (successes >= limits.successes) {
          close();
        }
      } else if (state === "closed") {
        failures = 0;
      }
    },
  };
};
