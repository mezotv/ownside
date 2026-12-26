import { fieldsOf, isNumber, listOf, numberOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** An event of the recording. Large ones are described only when they are sent. */
export interface RecordedEvent {
  Args: Value[];
  Kind: number;
  /** Values that are read later, at a moment that does not slow down the page. */
  resolve?: () => Value[];
  /** Milliseconds since the recording started. */
  When: number;
  /** The frame it happened in, and the frames around that one. */
  FId?: number;
  PIds?: number[];
}

export const frameKey = ({
  FId = 0,
  PIds = [],
}: Pick<RecordedEvent, "FId" | "PIds">) => [...PIds, FId].join("/");

export const writeEvent = ({ Args, FId, Kind, PIds, When }: RecordedEvent) =>
  ({ Args, FId, Kind, PIds, When }) satisfies Fields;

/** An event that the recorder in a frame sent as text. */
export const readEvent = (value: Value): RecordedEvent => {
  const { Args, FId, Kind, PIds, When } = fieldsOf(value);
  const frame = numberOf(FId);
  return {
    Args: listOf(Args),
    Kind: numberOf(Kind) ?? 0,
    When: numberOf(When) ?? 0,
    ...(frame !== undefined && { FId: frame }),
    ...(PIds !== undefined && { PIds: listOf(PIds).filter(isNumber) }),
  };
};
