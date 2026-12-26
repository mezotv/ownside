import type { Runtime } from "./runtime.js";
import { isSessionFrequency, nowInSeconds } from "./session.js";

const year = 31_536_000;
interface Seen {
  /** Set when the campaign may show once in every session. */
  session?: string | undefined;
  time: number;
}

/** The older form of the stored text: `tag.object.time.session*...`. */
const readOlder = (text: string) =>
  text.split("*").flatMap((item): [string, Seen][] => {
    const [, id = "", time, session] = item.split(".");
    return time ? [[id, { session, time: Number(time) }]] : [];
  });
const readCurrent = (text: string) => {
  const [base = "", lasting = "", visit = ""] = text.split("!");
  const [session, seen = ""] = visit.split("~");
  const list = (part: string, owner?: string) =>
    part.split("'").flatMap((item): [string, Seen][] => {
      const [id, delta] = item.split(".");
      return id && delta
        ? [[id, { session: owner, time: Number(base) + Number(delta) }]]
        : [];
    });
  return [...list(lasting), ...list(seen, session)];
};

/** Remember when the visitor last saw each campaign experience. */
export const createFrequency = ({ data, session, storage }: Runtime) => {
  let seen: Map<string, Seen> | undefined;
  const all = () => {
    const text = storage.read("_dy_soct") ?? "";
    seen ??= new Map(text.includes("!") ? readCurrent(text) : readOlder(text));
    return seen;
  };
  const save = () => {
    const now = nowInSeconds();
    const entries = [...all()].toSorted(
      ([left], [right]) => Number(left) - Number(right)
    );
    const list = (perSession: boolean) =>
      entries
        .filter(([, item]) => Boolean(item.session) === perSession)
        .map(([id, { time }]) => `${id}.${time - now}`)
        .join("'");
    const visit = list(true);
    storage.write(
      "_dy_soct",
      [now, list(false), visit ? `${session.id}~${visit}` : ""].join("!")
    );
  };
  return {
    allows(id: number, frequency: number) {
      const last = all().get(String(id));
      return (
        Number.isNaN(frequency) ||
        !last ||
        (isSessionFrequency(frequency) && last.session !== session.id) ||
        last.time + frequency <= Date.now() / 1000
      );
    },
    /** Forget campaigns that no longer run and visits that ended. */
    clean() {
      const known = new Set(
        Object.values(data.otags ?? {}).flatMap(({ rules }) =>
          rules.map(({ smartObject }) => String(smartObject.id))
        )
      );
      for (const [id, item] of all()) {
        if (
          !known.has(id) ||
          (item.session && item.session !== session.id) ||
          item.time + year <= nowInSeconds()
        ) {
          all().delete(id);
        }
      }
      save();
    },
    mark(id: number, frequency: number) {
      all().set(String(id), {
        session: isSessionFrequency(frequency) ? session.id : undefined,
        time: nowInSeconds(),
      });
      save();
    },
  };
};
export type Frequency = ReturnType<typeof createFrequency>;
