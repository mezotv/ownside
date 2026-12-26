import {
  fieldsOf,
  listOf,
  isFields,
  isText,
  textOf,
} from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { formRoutes } from "./protocol.js";
import type { Wire } from "./wire.js";

/** The account's colors and logo, and the forms that open its schedulers. */
export interface SchedulerStyle {
  colors: Fields | undefined;
  formIds: string[];
  logo: string | undefined;
}
export const loadStyle = async (
  wire: Wire,
  style: SchedulerStyle,
  isExplicit: boolean
) => {
  const answer = await wire.ask(formRoutes.style, {}, { explicit: isExplicit });
  if (!answer || answer.status !== 200) {
    return;
  }
  const { logoUrl, schedulerFormIds, schedulerStyle } = fieldsOf(answer.body);
  style.colors = isFields(schedulerStyle) ? schedulerStyle : undefined;
  style.logo = textOf(logoUrl);
  style.formIds = listOf(schedulerFormIds).filter(isText);
};
