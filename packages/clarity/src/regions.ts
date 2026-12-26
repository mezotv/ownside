import { Kind } from "./codes.js";
import type { Context } from "./context.js";
import { isElement } from "./nodes.js";

const steps = [0, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];
const Seen = { Hidden: 0, Scrolled: 13, Visible: 10 } as const;
const Interaction = { Clicked: 20, Input: 30, None: 16 } as const;

interface Region {
  id: number | undefined;
  interaction: number;
  name: string;
  visibility: number;
}
interface Report extends Region {
  time: number;
}

/** Follow which named parts of the page the visitor sees and uses. */
export const createRegions = (
  { clock, emit, signal }: Context,
  idOf: (node: Node) => number | undefined
) => {
  const names = new WeakMap<Node, string>();
  const known = new Map<number, Region>();
  let waiting: { node: Node; region: Region; report: Report }[] = [];
  let reports: Report[] = [];

  const send = () => {
    const ready = reports;
    reports = [];
    for (const { id, interaction, name, time, visibility } of ready) {
      emit([time, Kind.Region, id, interaction, visibility, name], false);
    }
  };
  const raise = (
    node: Node,
    region: Region,
    interaction: number,
    visibility: number
  ) => {
    const changed =
      interaction > region.interaction || visibility > region.visibility;
    region.interaction = Math.max(region.interaction, interaction);
    region.visibility = Math.max(region.visibility, visibility);
    const report = { ...region, time: clock() };
    if (region.id === undefined) {
      waiting.push({ node, region, report });
    } else if (changed || !known.has(region.id)) {
      known.set(region.id, region);
      reports.push(report);
    }
  };
  const find = (node: Node): Region => {
    const id = idOf(node);
    return (
      (id === undefined ? undefined : known.get(id)) ?? {
        id,
        interaction: Interaction.None,
        name: names.get(node) ?? "",
        visibility: Seen.Hidden,
      }
    );
  };
  const observer =
    "IntersectionObserver" in window
      ? new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              const { boundingClientRect: box, rootBounds: view } = entry;
              if (box.width + box.height > 0 && view?.width && view.height) {
                const { height, width } = entry.intersectionRect;
                const share = (width * height) / (view.width * view.height);
                const region = find(entry.target);
                const seen =
                  share > 0.05 ||
                  entry.intersectionRatio > 0.8 ||
                  region.visibility === Seen.Visible;
                const scrolled =
                  seen && Math.abs(box.top) + view.height > box.height;
                const visibility = seen ? Seen.Visible : Seen.Hidden;
                raise(
                  entry.target,
                  region,
                  region.interaction,
                  scrolled ? Seen.Scrolled : visibility
                );
                if (region.visibility >= Seen.Scrolled) {
                  observer?.unobserve(entry.target);
                }
              }
            }
            send();
          },
          { threshold: steps }
        )
      : undefined;
  signal.addEventListener("abort", () => observer?.disconnect(), {
    once: true,
  });

  return {
    add(node: Node, name: string) {
      if (!names.has(node)) {
        names.set(node, name);
        if (isElement(node)) {
          observer?.observe(node);
        }
      }
    },
    /** Send what is known, including regions that have just received an ID. */
    flush() {
      const held = waiting;
      waiting = [];
      for (const item of held) {
        const id = idOf(item.node);
        if (id === undefined) {
          waiting.push(item);
        } else {
          item.region.id = id;
          known.set(id, item.region);
          reports.push({ ...item.report, id });
        }
      }
      send();
    },
    has: (node: Node) => names.has(node),
    /** Note a click or input inside a region. */
    interact(node: Node, kind: number) {
      let interaction: number = Interaction.None;
      if (kind === Kind.Click) {
        interaction = Interaction.Clicked;
      } else if (kind === Kind.Input) {
        interaction = Interaction.Input;
      }
      const region = find(node);
      raise(node, region, interaction, region.visibility);
    },
  };
};
export type Regions = ReturnType<typeof createRegions>;
