import { isCallable } from "@ownside/core/callable";
import { isFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { hostsOf } from "./extensions.js";
import type { HostApi, HostMethod } from "./extensions.js";

/** A function of the page. Each command documents what it receives. */
export type ZendeskCallback = (...values: never[]) => void;
/** Settings that hold files or functions besides plain data. */
export interface ZendeskRequest {
  attachments?: readonly File[];
  content?: Fields;
  displayName?: string;
  iconUrl?: string;
  message?: Fields;
  metadata?: Fields;
}
/** Functions by name, and `allowedExtensionHosts` with the hosts whose panels may call them. */
export type ZendeskExtensionApi = Readonly<
  Record<string, HostMethod | readonly string[]>
>;
export type ZendeskArgument =
  | Value
  | ZendeskCallback
  | ZendeskExtensionApi
  | ZendeskRequest;
export type ZendeskCommand = [
  first: string | ZendeskCallback,
  ...rest: ZendeskArgument[],
];

type Result = Error | Value | ((value: string) => void);
/** Call a function of the page. An error in it cannot stop the messenger. */
export const callPage = (
  target: ZendeskCallback,
  ...values: Result[]
): Value => {
  // SAFETY: Each command documents its values, and page code decides what it reads.
  const run = target as (...given: Result[]) => Value;
  try {
    return run(...values);
  } catch (error) {
    globalThis.reportError?.(error);
  }
};
export const callbackOf = (value: ZendeskArgument) => {
  if (isCallable(value)) {
    // SAFETY: isCallable only accepts functions, and page functions take what the command documents.
    return value as ZendeskCallback;
  }
};
export const dataOf = (value: ZendeskArgument): Value => {
  if (!isCallable(value)) {
    // SAFETY: Everything that is not a function is read as untrusted data.
    return value as Value;
  }
};

const hostsName = "allowedExtensionHosts";
/** Read the functions that the page offers to panels. */
export const hostApiOf = (value: ZendeskArgument): HostApi | undefined => {
  const data = dataOf(value);
  if (!isFields(data)) {
    return;
  }
  const { [hostsName]: hosts, ...members } = data;
  const methods = new Map<string, HostMethod>();
  // SAFETY: Page code writes functions here, and every one is checked below.
  for (const [name, method] of Object.entries(members as ZendeskExtensionApi)) {
    if (isCallable(method)) {
      methods.set(name, method);
    }
  }
  return { hosts: hostsOf(hosts), methods };
};
