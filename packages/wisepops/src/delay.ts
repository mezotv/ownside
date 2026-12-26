import type { Scope } from "@ownside/widget/scope";

const idle = () => false;

/** One timer that starts again with every new task. */
export const createDelay = (scope: Scope) => {
  let release = idle;
  const cancel = () => {
    release();
    release = idle;
  };
  return {
    cancel,
    set(task: () => void, time: number) {
      cancel();
      release = scope.timeout(task, time);
    },
  };
};
