import type { ListedEvents, Mutation, SingleEvents } from "./events.js";
import type { NodeRecord } from "./tree.js";

const holdTime = 5000;

type Lists = { [Name in keyof ListedEvents]?: ListedEvents[Name][] };
interface Frame {
  events: Partial<SingleEvents>;
  lists: Lists;
  page: string;
}

/** Animations repeat the same style. Leave out repeats and empty mutations. */
const withoutRepeats = (mutations: readonly Mutation[]) => {
  let last = "";
  const isNew = ({ attributes, id }: NodeRecord) => {
    const style = attributes?.style;
    if (!style) {
      return true;
    }
    const previous = last;
    last = `${id} ${JSON.stringify(style)}`;
    return last !== previous;
  };
  return mutations
    .map(({ c: attributes, ...mutation }): Mutation => {
      const kept = attributes?.filter(isNew);
      return kept?.length ? { ...mutation, c: kept } : mutation;
    })
    .filter((mutation) => mutation.a || mutation.b || mutation.c || mutation.d);
};

const isRageClick = ({ events }: Frame) =>
  events.autotag_recording?.some(({ name }) => name === "rageclick") ?? false;
const isHeld = ({ events }: Frame, now: number) =>
  now - (events.autotag_recording?.[0]?.timestamp ?? 0) < holdTime;

export type SentFrame = object & {
  page_visit_key: string;
  viewport_id: string;
};
const seal = (
  { events, lists, page }: Frame,
  viewportId: string
): SentFrame => ({
  ...events,
  ...lists,
  ...(events.recording_helo && { recording_helo: events.recording_helo() }),
  ...(lists.mutation && { mutation: withoutRepeats(lists.mutation) }),
  page_visit_key: page,
  viewport_id: viewportId,
});

/** Collect events into frames. Hotjar receives the events of one frame together. */
export const createFrames = (viewportId: string) => {
  let page = "";
  let frames: Frame[] = [];
  const open = (key = page) => {
    const frame: Frame = { events: {}, lists: {}, page: key };
    frames.push(frame);
    return frame;
  };
  const last = () => frames.at(-1) ?? open();
  return {
    append<Name extends keyof ListedEvents>(
      name: Name,
      value: ListedEvents[Name]
    ) {
      const lists: { [Key in Name]?: ListedEvents[Key][] } = last().lists;
      const list = lists[name] ?? [];
      list.push(value);
      lists[name] = list;
    },
    clear() {
      frames = [];
    },
    /** Keep one event in a frame of its own. */
    isolate<Name extends keyof SingleEvents>(
      name: Name,
      value: SingleEvents[Name],
      key: string
    ) {
      open(key).events[name] = value;
      open();
    },
    set<Name extends keyof SingleEvents>(
      name: Name,
      value: SingleEvents[Name]
    ) {
      last().events[name] = value;
    },
    /** Attach later events to another page view. */
    setPage(key: string) {
      if (key !== page) {
        page = key;
        open();
      }
    },
    /** Close the current frame, so that a later value cannot replace one in it. */
    split() {
      const { events, lists } = last();
      if (Object.keys(events).length + Object.keys(lists).length > 0) {
        open();
      }
    },
    /**
     * Take the frames that can go out. Rage clicks wait, because copying text also
     * takes several quick clicks. A copy within five seconds cancels them.
     */
    take() {
      const now = Date.now();
      const copies = frames
        .map(({ events }) => events.clipboard)
        .filter((event) => event?.action === "copy" || event?.action === "cut");
      const filled = frames.filter(
        ({ events, lists }) =>
          Object.keys(events).length + Object.keys(lists).length > 0
      );
      const normal = filled.filter((frame) => !isRageClick(frame));
      const rage = filled.filter(
        (frame) =>
          isRageClick(frame) &&
          copies.every(
            (copy) =>
              copy &&
              copy.time - (frame.events.autotag_recording?.[0]?.time ?? 0) >
                holdTime
          )
      );
      frames = rage.filter((frame) => isHeld(frame, now));
      open();
      return [...normal, ...rage.filter((frame) => !isHeld(frame, now))].map(
        (frame) => ({
          frame: seal(frame, viewportId),
          names: [...Object.keys(frame.events), ...Object.keys(frame.lists)],
        })
      );
    },
  };
};
export type Frames = ReturnType<typeof createFrames>;
