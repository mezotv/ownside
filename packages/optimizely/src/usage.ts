import type { Fields } from "@ownside/core/values";

/** Count the features that a page uses, for the performance report. */
export const createUsage = () => {
  const calls: Record<string, number> = {};
  const observations: Record<string, number> = {};
  const needed: Record<string, Record<string, Set<string>>> = {};
  const extras: Fields = {};
  const report: Fields = { extras };
  const raise = (name: string, value: number) => {
    extras[name] = Math.max(Number(extras[name] ?? 0), value);
  };
  return {
    call(name: string) {
      calls[name] = (calls[name] ?? 0) + 1;
    },
    calls,
    extras,
    feature(kind: string, names: string[], id: string) {
      const group = needed[kind] ?? {};
      needed[kind] = group;
      for (const name of names) {
        group[name] = new Set([...(group[name] ?? []), id]);
      }
    },
    features() {
      return Object.fromEntries(
        Object.entries(needed)
          .filter(([, group]) => Object.keys(group).length)
          .map(([kind, group]) => [
            kind,
            Object.fromEntries(
              Object.entries(group).map(([name, ids]) => [name, ids.size])
            ),
          ])
      );
    },
    observations,
    observe(name: string) {
      observations[name] = (observations[name] ?? 0) + 1;
    },
    overheated() {
      extras["numOverheatedChanges"] =
        Number(extras["numOverheatedChanges"] ?? 0) + 1;
    },
    raise,
    report,
  };
};
export type Usage = ReturnType<typeof createUsage>;
