const day = 86_400_000;
const burst = 20;
const daily = 5000;
const perSecond = 5;

/** Allow short bursts of events and a fixed number per day. */
export const rateLimit = (now = () => Date.now()) => {
  let checkedAt = now();
  let resetsAt = checkedAt + day;
  let available = burst;
  let remaining = daily;
  /** Returns the limits that this event reaches, or undefined when it is dropped. */
  return () => {
    const current = now();
    if (current >= resetsAt) {
      resetsAt = current + day;
      remaining = daily;
    }
    available = Math.min(
      available + ((current - checkedAt) / 1000) * perSecond,
      burst
    );
    checkedAt = current;
    if (remaining < 1 || available < 1) {
      return;
    }
    available -= 1;
    remaining -= 1;
    return { burst: available === 0, daily: remaining === 0 };
  };
};
