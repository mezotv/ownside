import type { Exception, StackFrame } from "./events.js";
import type { Integration } from "./options.js";

export interface RewriteFramesOptions {
  /** The start of each file name to replace. */
  root?: string;
  /** What to put in its place. */
  prefix?: string;
  /** Rewrite each frame yourself. */
  iteratee?: (frame: StackFrame) => StackFrame;
}

/** Rename files in stack traces, so that they match the uploaded source maps. */
export const rewriteFramesIntegration = (
  options: RewriteFramesOptions = {}
): Integration => {
  const { prefix = "app:///", root } = options;
  const rename = (frame: StackFrame) => {
    if (root && frame.filename?.startsWith(root)) {
      frame.filename = `${prefix || "app:///"}${frame.filename.slice(root.length)}`;
    }
    return frame;
  };
  const rewrite = options.iteratee ?? rename;
  const rewriteException = (exception: Exception): Exception => {
    const { stacktrace } = exception;
    if (!stacktrace) {
      return exception;
    }
    // The page may keep an index argument in mind, so pass the frame alone.
    const frames = stacktrace.frames?.map((frame) => rewrite(frame));
    return {
      ...exception,
      stacktrace: frames ? { ...stacktrace, frames } : stacktrace,
    };
  };
  return {
    name: "RewriteFrames",
    processEvent(event) {
      const values = event.exception?.values;
      if (!values) {
        return event;
      }
      try {
        return {
          ...event,
          exception: {
            ...event.exception,
            values: values.map(rewriteException),
          },
        };
      } catch {
        return event;
      }
    },
  };
};
