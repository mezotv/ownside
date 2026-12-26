import { pause } from "@ownside/core/async";
import { fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { patience } from "./protocol.js";
import type { Submitted, Wire } from "./wire.js";

const shortTurns = 3;
const shortWait = 200;
const longWait = 1000;

export interface Progress {
  isPending: boolean;
  polls: number;
  retries: number;
}
interface DeliveryOptions {
  /** Whether Default recognizes a submission that it received before. */
  canRepeat: () => boolean;
  progressed: (progress: Progress) => void;
  signal: AbortSignal;
  submissionId: string | undefined;
  wire: Wire;
}
const isLost = (answer: Submitted | null) => !answer || answer.isRefused;
const isPending = (answer: Submitted | null) =>
  answer?.body?.outcome === "pending";
const stamped = (payload: Fields, more: Fields): Fields => ({
  ...payload,
  metadata: { ...fieldsOf(payload.metadata), ...more },
});

/**
 * Send a submission. Default can answer that it is still working. Then the same
 * request asks for the result until it is there or the time is over.
 */
export const deliver = async (
  payload: Fields,
  { canRepeat, progressed, signal, submissionId, wire }: DeliveryOptions
) => {
  const started = performance.now();
  const left = () => patience - (performance.now() - started);
  const progress: Progress = { isPending: false, polls: 0, retries: 0 };
  const first = stamped(payload, { retry_supported: canRepeat() });
  let answer = await wire.submit(first);
  if (!signal.aborted && isLost(answer) && canRepeat() && left() > 0) {
    progress.retries = 1;
    progressed(progress);
    answer = await wire.submit(
      stamped(first, { retry_supported: true, transport_retried: true })
    );
  }
  let pending = isPending(answer) ? answer : null;
  progress.isPending = pending !== null;
  progressed(progress);
  const isOurs =
    submissionId !== undefined && pending?.body?.submission_id === submissionId;
  let waiting = isOurs ? pending : null;
  /* Each question has to wait for the answer to the one before. */
  /* oxlint-disable no-await-in-loop */
  while (waiting && left() > 0) {
    const wait = progress.polls < shortTurns ? shortWait : longWait;
    await pause(signal, Math.min(wait, left()));
    if (left() > 0) {
      progress.polls += 1;
      progressed(progress);
      const limit = AbortSignal.timeout(Math.ceil(left()));
      answer = await wire.submit(first, AbortSignal.any([signal, limit]));
      if (!isLost(answer)) {
        const isOther = answer?.body?.submission_id !== submissionId;
        const next = isOther ? waiting : answer;
        waiting = isPending(answer) ? next : null;
        pending = waiting;
      }
    }
  }
  /* oxlint-enable no-await-in-loop */
  const result = pending ?? answer;
  progress.isPending = isPending(result);
  progressed(progress);
  return result;
};
