import type { FailCode } from "./vendor.js";

export interface Issue<Name extends string = string> {
  code:
    | FailCode
    | "field_removed"
    | "loaded_twice"
    | "queue_full"
    | "withdraw_failed"
    | "dispose_failed";
  message: string;
  vendor?: Name;
  event?: string;
  field?: string;
}
export type Status =
  | "running"
  | "waiting"
  | "denied"
  | "failed"
  | "unavailable"
  | "disposed";

const maxIssues = 100;

/** Report each distinct problem once, in order, when the caller flushes. */
export const createReporter = (
  onIssue: (issue: Issue) => void,
  onNew: (issue: Issue) => void
) => {
  const seen = new Set<string>();
  const waiting: Issue[] = [];
  let reporting = false;
  return {
    flush() {
      if (reporting) {
        return;
      }
      reporting = true;
      for (let issue = waiting.shift(); issue; issue = waiting.shift()) {
        try {
          onIssue(issue);
        } catch {
          // A reporter must not break the page.
        }
      }
      reporting = false;
    },
    report(issue: Issue) {
      const key = [issue.code, issue.vendor, issue.event, issue.field].join(
        "|"
      );
      if (seen.has(key) || seen.size >= maxIssues) {
        return;
      }
      seen.add(key);
      waiting.push(issue);
      onNew(issue);
    },
  };
};
