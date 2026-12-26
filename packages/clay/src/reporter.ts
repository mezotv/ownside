import type { Fields } from "@ownside/core/values";

const longestStack = 2000;
const mostReports = 5;
const mostKinds = 50;

const generalize = (message: string) =>
  message
    .replaceAll(/__react(?<kind>\w+)\$\w+/gu, "__react$1$<id>")
    .replaceAll(
      /[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}/giu,
      "<uuid>"
    )
    .replaceAll(/https?:\/\/\S+/gu, "<url>")
    .replaceAll(/\d{4}-\d{2}-\d{2}T[\d.:]+Z?/gu, "<ts>")
    .replaceAll(/\b0x[\da-f]{6,}\b/giu, "<n>")
    .replaceAll(/\b\d{4,}\b/gu, "<n>");

/** The frames of a stack, without the message that some browsers put first. */
const frames = (stack: string) => {
  const [first = "", ...rest] = stack.split("\n");
  const hasMessage =
    rest.length > 0 &&
    /^\s*[$A-Z_a-z][\w$]*(?::|$)/u.test(first) &&
    !first.trimStart().startsWith("at ");
  const text = hasMessage ? rest.join("\n") : stack;
  if (text.length <= longestStack) {
    return text;
  }
  const start = text.slice(0, longestStack);
  const end = start.lastIndexOf("\n");
  return end > 0 ? start.slice(0, end) : start;
};

type Send = (report: Fields) => void;

/** Report each kind of failure once, and the total number of repeats when the page closes. */
export const failureReporter = () => {
  let send: Send | undefined;
  const kinds = new Map<
    string,
    { count: number; report: Fields; sent: number }
  >();
  let reports = 0;
  let unlisted = 0;
  let suppressed = 0;
  let isBusy = false;
  // Sending a report can fail as well. That failure must not start another report.
  const exclusively = (task: () => void) => {
    if (isBusy) {
      return;
    }
    isBusy = true;
    try {
      task();
    } catch {
      // Reports are optional.
    } finally {
      isBusy = false;
    }
  };
  return {
    connect(next: Send) {
      send = next;
    },
    finish: () =>
      exclusively(() => {
        let hidden = 0;
        let total = unlisted;
        for (const kind of kinds.values()) {
          if (kind.sent === 0) {
            hidden += 1;
            total += kind.count;
          } else if (kind.count > kind.sent) {
            kind.sent = kind.count;
            send?.({ ...kind.report, count: kind.count });
          }
        }
        if (total > suppressed) {
          suppressed = total;
          const amount = unlisted > 0 ? `${hidden + 1}+` : String(hidden);
          send?.({
            context: "reporter.overflow",
            count: total,
            errorName: "SuppressedErrors",
            message: `${amount} signatures suppressed`,
            messageNorm: "signatures suppressed",
            stack: "",
          });
        }
      }),
    report: (error: Error, context: string) =>
      exclusively(() => {
        const message = error.message.slice(0, 500);
        const report = {
          context,
          errorName: error.name,
          message,
          messageNorm: generalize(message),
          stack: frames(error.stack ?? ""),
        };
        const key = `${report.errorName}|${report.messageNorm}|${context}`;
        const kind = kinds.get(key) ?? { count: 0, report, sent: 0 };
        if (kind.count === 0) {
          if (kinds.size >= mostKinds) {
            unlisted += 1;
            return;
          }
          kinds.set(key, kind);
        }
        kind.count += 1;
        if (kind.sent === 0 && reports < mostReports) {
          reports += 1;
          kind.sent = kind.count;
          send?.({ ...report, count: kind.count });
        }
      }),
  };
};

/** Count lost events and similar problems, and report them when the page closes. */
export const healthCounter = () => {
  let send: Send | undefined;
  const counts = new Map<string, number>();
  return {
    connect(next: Send) {
      send = next;
    },
    count(name: string, amount = 1) {
      counts.set(name, (counts.get(name) ?? 0) + amount);
    },
    finish() {
      if (counts.size > 0) {
        send?.({ counters: Object.fromEntries(counts) });
        counts.clear();
      }
    },
  };
};
