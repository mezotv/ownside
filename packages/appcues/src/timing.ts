import type { Fields } from "@ownside/core/values";

type Moment =
  | "attempt"
  | "render"
  | "request"
  | "response"
  | "shown"
  | "styled";

/** Measure how long content takes from the request until it is visible. */
export const createTiming = () => {
  let started: number | undefined = performance.now();
  const requests = new Map<string, Map<Moment, number>>();
  return {
    mark(requestId: string | undefined, moment: Moment) {
      if (!requestId || document.visibilityState !== "visible") {
        return;
      }
      const moments = requests.get(requestId) ?? new Map<Moment, number>();
      requests.set(requestId, moments.set(moment, performance.now()));
    },
    /** The measurements, or nothing when one of them is missing. */
    report(requestId: string | undefined, type: string): Fields | undefined {
      const moments = requestId ? requests.get(requestId) : undefined;
      if (!requestId || !moments) {
        return;
      }
      requests.delete(requestId);
      // Only the first report tells how long the page took to start.
      const startedAt = started;
      started = undefined;
      const between = (from: Moment, to: Moment) =>
        (moments.get(to) ?? Number.NaN) - (moments.get(from) ?? Number.NaN);
      const durations = {
        api_response_duration: between("request", "response"),
        css_load_time: between("render", "styled"),
        time_to_attempt: between("response", "attempt"),
        time_to_render: between("attempt", "render"),
        time_to_reveal: between("styled", "shown"),
        time_to_show: between("request", "shown"),
      };
      if (Object.values(durations).some((value) => !(value >= 0))) {
        return;
      }
      return {
        ...(startedAt === undefined ? null : { init_time: startedAt }),
        ...durations,
        request_id: requestId,
        step_type: type,
      };
    },
  };
};
export type Timing = ReturnType<typeof createTiming>;
