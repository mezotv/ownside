import type { Fields, Value } from "@ownside/core/values";

/** Consent platforms that another script may have put on the page. */
export interface ConsentHost extends Window {
  __gpp?: (
    command: string,
    callback?: (event: Fields, success?: boolean) => void,
    parameter?: string
  ) => Value;
  __tcfapi?: (
    command: string,
    version: number,
    callback: (data: Fields, success?: boolean) => void
  ) => void;
}
