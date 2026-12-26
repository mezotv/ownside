import { eventNode } from "@ownside/replay/dom";

import type { Scope } from "../scope.js";

/** Tests of a site can mark their own events so that they count as input. */
export const isTrusted = (event: Event & { _fs_trust_event?: boolean }) =>
  event.isTrusted || event._fs_trust_event === true;

export const targetId = ({ tree }: Scope, event: Event) =>
  tree.id(eventNode(event));

/** Listen for what the visitor does with elements that are not hidden from the recording. */
export const onInput = (
  scope: Scope,
  types: readonly string[],
  handler: (event: Event) => void
) => {
  scope.listen(scope.view, types, (event) => {
    if (isTrusted(event) && scope.tree.openId(eventNode(event))) {
      handler(event);
    }
  });
};

/** Read something with the next layout, or earlier if the event is sent before that. */
export const readLater = <Result>({ page }: Scope, read: () => Result) => {
  let found: { value: Result } | undefined;
  const get = () => {
    found ??= { value: read() };
    return found.value;
  };
  page.measure.add(get);
  return get;
};

/** Ignore events that a script made up. */
export const onTrusted = (
  scope: Scope,
  target: EventTarget,
  types: readonly string[],
  handler: (event: Event) => void
) => {
  scope.listen(target, types, (event) => {
    if (isTrusted(event)) {
      handler(event);
    }
  });
};
