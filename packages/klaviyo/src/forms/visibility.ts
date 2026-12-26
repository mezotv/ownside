import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isFields,
  isText,
  listOf,
  textOf,
} from "@ownside/core/values";

import type { Block } from "./data.js";
import { isMobile, showsOnDevice } from "./device.js";
import { placeCodes } from "./places.js";
import type { Place } from "./places.js";

const matchesPlace = ({ codes, operator }: Fields, place: Place) => {
  const listed = listOf(codes);
  if (
    !place.country ||
    !place.continent ||
    !Array.isArray(codes) ||
    !listed.every(isText)
  ) {
    return false;
  }
  const isListed = placeCodes(place).some((code) => listed.includes(code));
  switch (operator) {
    case "in": {
      return isListed;
    }
    case "nin": {
      return !isListed;
    }
    default: {
      return false;
    }
  }
};

/** Whether the conditions of a block hold. A condition that nobody knows hides it. */
export const meetsConditions = (conditions: Value, place: Place) => {
  if (!isFields(conditions) || conditions.stanzas === undefined) {
    return true;
  }
  return (
    Array.isArray(conditions.stanzas) &&
    conditions.stanzas.map(fieldsOf).every(({ criteria }) =>
      listOf(criteria)
        .map(fieldsOf)
        .some(
          (item) =>
            textOf(item.type) === "visitor-country" && matchesPlace(item, place)
        )
    )
  );
};

/** A computer cannot send the text message that the button opens. */
const needsPhone = ({ action, type }: Block) =>
  type === "BUTTON" && action?.type === "SUBSCRIBE_VIA_SMS";

export const isVisible = (block: Block, place: Place) =>
  showsOnDevice(block) &&
  !(needsPhone(block) && !isMobile()) &&
  meetsConditions(block.conditions, place);
