import type { Fields, Value } from "@ownside/core/values";
import { isNumber, isText, textOf } from "@ownside/core/values";

import type { AdvanceOptions } from "./guide-deck.js";
import type { GuideHandle, HideOptions, StepHandle } from "./guide-handles.js";
import { isEmbedded } from "./guide-model.js";
import { matchesPage } from "./guide-places.js";
import type { StepRef, Guide, Step } from "./guide-types.js";
import { isGuideShown, isShown } from "./guide-types.js";
import type { Guides } from "./guides.js";
import { at, textAt } from "./paths.js";
import { findOne } from "./selectors.js";
import { isVisible } from "./visibility.js";

export interface ChannelOptions {
  /** `*` stands for every channel. Guides without one are in the default channel. */
  channel?: string | undefined;
}
export interface ActiveGuide {
  guide: GuideHandle;
  step: StepHandle | undefined;
  stepIndex: number;
  steps: StepHandle[];
}
export interface MoveOptions {
  action?: string;
  destinationStepId?: string;
  params?: { name: string; value: Value }[];
  skip?: boolean;
  step?: StepRef;
  steps?: number;
  until?: string;
}
/** What page code hands to these functions: the event of a click, a step or options. */
export type MoveSource = Event | MoveOptions | StepRef | null | undefined;

const isEvent = (source: MoveSource): source is Event =>
  source instanceof Event;
const isStepRef = (source: MoveSource): source is StepRef =>
  source instanceof Object && "guideId" in source && Boolean(source.guideId);
const optionsOf = (source: MoveSource): MoveOptions =>
  source instanceof Object && !isEvent(source) && !isStepRef(source)
    ? source
    : {};
/** Page code can pass anything. What is not a record says nothing. */
const recordOf = <Options extends object>(
  options: Options
): Options | Record<string, never> =>
  options instanceof Object ? options : {};

const showsOn = (rule: Value, address: string) => matchesPage(rule, address);
/** The functions for guides that a page finds on `window.pendo`. */
export const createGuideApi = (agent: () => { guides: Guides } | undefined) => {
  const system = () => agent()?.guides;
  const all = () => system()?.guides.all() ?? [];
  const inChannel = (options: ChannelOptions) => {
    const wanted = recordOf(options);
    if (!("channel" in wanted) || wanted.channel === "*") {
      return all();
    }
    const channel = wanted.channel === "default" ? undefined : wanted.channel;
    return all().filter((guide) => guide.channel === channel);
  };
  const defaults: ChannelOptions = { channel: undefined };
  const handle = (guide: Guide | undefined) =>
    (guide && system()?.handles.guide(guide)) ?? null;
  const find = (accept: (guide: Guide) => boolean) =>
    handle(all().find((guide) => accept(guide)));
  /** The step that a call means, or the one that shows now. */
  const resolve = (source: MoveSource, given?: StepRef): Step | undefined => {
    const guides = system();
    const named = given ?? (isStepRef(source) ? source : undefined);
    if (named) {
      return (
        guides?.handles.stepOf(named) ??
        guides?.guides
          .find(named.guideId)
          ?.steps.find(({ id }) => id === named.id)
      );
    }
    const shown = inChannel(defaults).find((guide) => isGuideShown(guide));
    const target = isEvent(source) ? source.target : undefined;
    return (
      shown?.steps.find(
        ({ view }) => target instanceof Node && view?.container.contains(target)
      ) ?? shown?.steps.find((step) => isShown(step))
    );
  };
  const act = (
    source: MoveSource,
    given: StepRef | undefined,
    task: (step: Step, guides: Guides) => void
  ) => {
    const guides = system();
    const step = resolve(source, given);
    if (guides && step) {
      task(step, guides);
    } else {
      guides?.deck.hideAll();
    }
  };
  const active = (options: ChannelOptions = defaults): ActiveGuide | null => {
    const guides = system();
    const shown = inChannel(options).find((guide) => isGuideShown(guide));
    const guide = shown?.isResourceCenterModule
      ? guides?.center.lists.home()
      : shown;
    if (!guides || !guide) {
      return null;
    }
    const open = guide.steps.filter((step) => isShown(step));
    const [step] = open;
    return {
      guide: guides.handles.guide(guide),
      step: step && guides.handles.step(step),
      stepIndex: step?.index ?? guide.steps.length - 1,
      steps: open.map((item) => guides.handles.step(item)),
    };
  };
  const advance = (source?: MoveSource, given?: StepRef) =>
    act(source, given, (step, { deck }) => {
      const shown = resolve(null);
      // From its first step, a guide cannot jump to its last one.
      const jumps =
        !given &&
        isStepRef(source) &&
        shown?.index === 0 &&
        shown.guide === step.guide &&
        step.guide.steps.at(-1) === step;
      const { skip, steps } = optionsOf(source);
      const options: AdvanceOptions = {
        ...(isNumber(steps) && { steps }),
        ...(skip === true && { skips: true }),
      };
      deck.advance(jumps ? shown : step, options);
    });
  const show = (guide: Guide | undefined, reason: string) => {
    const guides = system();
    return guides && guide ? guides.deck.show(guide, reason) : false;
  };
  const goToStep = (given: MoveOptions = {}) => {
    const options: MoveOptions = recordOf(given);
    const step = resolve(options, options.step);
    const wanted =
      options.destinationStepId ??
      textOf(options.params?.find(({ name }) => name === "goToStepId")?.value);
    if (step) {
      system()?.deck.goTo(step, wanted);
    }
  };
  const embedded = () =>
    all()
      .filter((guide) => isEmbedded(guide))
      .flatMap((guide) => handle(guide) ?? []);
  const api = {
    areGuidesDelayed: () => system()?.isDelayed() ?? false,
    areGuidesDisabled: () => system()?.isDisabled() ?? false,
    /** Without a path, a search for `undefined` finds the first guide. */
    findGuideBy: (path?: string | null, value?: Value) =>
      find((guide) => {
        const fields: Fields = {
          ...guide.data,
          attributes: guide.attributes,
          id: guide.id,
        };
        return (isText(path) ? at(fields, path) : undefined) === value;
      }),
    findGuideById: (id: string) => find((guide) => guide.id === id),
    findGuideByName: (name: string) => find((guide) => guide.name === name),
    findStepInGuide: (guide: { id?: string } | null | undefined, id: string) =>
      find((item) => item.id === guide?.id)?.findStepById(id) ?? null,
    getActiveEmbeddedGuides: () =>
      embedded().filter((guide) => guide.isShown()),
    getActiveGuide: active,
    getActiveGuides: (options: ChannelOptions = defaults) =>
      inChannel(options).flatMap((guide) => handle(guide) ?? []),
    getEmbeddedGuides: embedded,
    goToStep,
    guideDev: {
      /** Move on when the visitor uses an element of the page. */
      advanceOn(type: string, selector?: string) {
        const step = resolve(null);
        const element = findOne(
          selector ?? textAt(step?.data, "elementPathRule")
        );
        element?.addEventListener(type, () => advance(), {
          capture: true,
          once: true,
        });
      },
      getActiveGuide: active,
      renderStepPosition(
        template = "Step <%= currPos %> of <%= total %>",
        guide?: GuideHandle,
        step?: StepHandle
      ) {
        const current = active({});
        const owner = guide ?? current?.guide;
        const shown =
          step ??
          (guide
            ? guide.steps
                .toReversed()
                .find(({ seenState }) => seenState === "active")
            : current?.step);
        if (!owner) {
          return;
        }
        const values = new Map([
          ["currPos", shown ? owner.getPositionOfStep(shown) : 0],
          ["total", owner.getTotalSteps()],
        ]);
        return template.replaceAll(
          /<%=\s*(?<name>\w+)\s*%>/gu,
          (match, name: string) => String(values.get(name) ?? match)
        );
      },
      /** Skip ahead to the step whose page is open. */
      smartFirstStep() {
        const guides = system();
        const shown = resolve(null);
        const steps = shown?.guide.steps ?? [];
        const address = guides?.address() ?? "";
        const here = steps.findIndex(
          ({ data, index }) =>
            index > 0 && data.pageId && showsOn(data.regexUrlRule, address)
        );
        const before = steps[Math.max(0, here - 1)];
        if (here !== -1 && before) {
          guides?.deck.advance(before);
        }
      },
      /** Skip the next step when the element it points at is not there. */
      smartNextStep(delay = 0) {
        const step = resolve(null);
        const next = step?.guide.steps[step.index + 1];
        if (step && next) {
          system()?.after(delay, () => {
            const target = findOne(textAt(next.data, "elementPathRule"));
            system()?.deck.advance(isVisible(target) ? step : next);
          });
        }
      },
    },
    hideGuides(options: ChannelOptions & HideOptions = {}) {
      for (const guide of inChannel(options)) {
        system()?.deck.hideGuide(guide, recordOf(options).stayHidden);
      }
    },
    isGuideShown: (options: ChannelOptions = {}) =>
      inChannel(options).some((guide) => isGuideShown(guide)),
    /** Ends when the guides are there. It fails when they cannot be loaded. */
    loadGuides: async () => {
      await system()?.load();
    },
    onGuideAdvanced: advance,
    onGuideDismissed: (source?: MoveSource, given?: StepRef) =>
      act(source, given, (step, { deck }) =>
        deck.dismiss(step, { staysHidden: Boolean(optionsOf(source).until) })
      ),
    onGuidePrevious: (source?: MoveSource, given?: StepRef) =>
      act(source, given, (step, { deck }) => {
        const { steps } = optionsOf(source);
        deck.previous(step, isNumber(steps) ? { steps } : {});
      }),
    onGuideSnoozed: (
      source?: MoveSource,
      given?: StepRef | null,
      duration?: number
    ) =>
      act(source, given ?? undefined, (step, { deck }) =>
        deck.snooze(step, duration)
      ),
    /** Place the badge of a guide now, whatever launches the guide. */
    placeBadge(guide: { id?: string } | null | undefined) {
      const guides = system();
      const found = guides?.guides.find(guide?.id);
      if (guides && found) {
        guides.badges.placeOne(found, !found.isFrameProxy);
      }
    },
    /** Badges come back when Pendo looks at the page again. */
    removeAllBadges: () => system()?.badges.removeAll(),
    setGuidesDisabled: (disabled: boolean) => system()?.disable(disabled),
    showGuideById: (id: string, reason = "api") =>
      show(system()?.guides.find(id), reason),
    showGuideByName: (name: string, reason = "api") =>
      show(
        all().find((guide) => guide.name === name),
        reason
      ),
    startGuides: () => system()?.start(),
    stopGuides: () => system()?.stop(),
    testUrlForStep: (rule: Value, address?: string) =>
      showsOn(rule, address ?? system()?.address() ?? location.href),
  };
  return api;
};
