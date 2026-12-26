import { fieldsOf, isNumber, listOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { choose } from "./answers.js";
import type { Hub } from "./hub.js";
import { release } from "./settings.js";
import type { Transport } from "./transport.js";

const files = () =>
  performance
    .getEntriesByType("resource")
    .filter(({ name }) => name.includes("fast.appcues."))
    .map((entry) => fieldsOf(entry.toJSON()));
const hasFlows = (answer: Fields) => {
  const { contents } = choose(listOf(answer.content).map(fieldsOf));
  return contents.length > 0 || listOf(answer.contents).length > 0;
};
const whole = (value: number) => Math.round(value);

/** Tell Appcues how fast the first content of the page was. */
export const startMetrics = (hub: Hub, transport: Transport) => {
  const { notices, signal } = hub;
  const started = performance.now();
  const answered = async () => {
    const { requestId } = await notices.request.next();
    const asked = performance.now();
    const answer = await notices.answer.next(
      ({ request_id: id }) => id === requestId
    );
    const took = performance.now() - asked;
    const loading: Fields = {
      api_request_start: whole(asked - started),
      api_response_duration: whole(took),
      sdk_version: release,
      timing: files(),
    };
    // Appcues measures loading for one session in a hundred, also when nothing is shown.
    const isSampled = (hub.state.session?.timestamp ?? 1) % 100 === 0;
    if (isSampled) {
      transport.measure(loading);
    }
    if (!hasFlows(answer) || document.visibilityState !== "visible") {
      return;
    }
    const { metrics } = await notices.revealed.next();
    const { css_load_time: styled, step_type: type } = metrics;
    if (signal.aborted) {
      return;
    }
    transport.measure({
      content_type: type,
      css_load_time: isNumber(styled) ? whole(styled) : 0,
      render_time: whole(Number(metrics.time_to_render)),
      sdk_version: release,
      time_to_show: whole(performance.now() - started),
    });
    if (!isSampled) {
      transport.measure(loading);
    }
  };
  void answered();
};
