import { later } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isText,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";

import type { Context } from "./context.js";
import { describeGuide, guidesIn, noteProgress } from "./frame-guides.js";
import type { FrameMessage } from "./frame-line.js";
import { leaveAction, openFrameLine, requestIdFor } from "./frame-line.js";
import type { ThrottleName } from "./guide-state.js";
import type { Guide, LastStep, Step } from "./guide-types.js";
import type { TrackedEvent } from "./topics.js";
import { isVisible } from "./visibility.js";

const electionRest = 50;
const visibilities = new Set(["unknown", "hidden", "visible"]);
/** A frame of this tab, in the fields that frames tell each other. */
interface Frame extends Fields {
  guides: Fields;
  id: string;
  shown?: Fields;
}
export interface FrameActions {
  /** Hide these guides, or all of them without a list. */
  hideGuides: (ids: string[]) => void;
  hideStep: (guideId: string, stepId: string) => void;
  onGuides: (guides: Fields[]) => void;
  /** This frame leads, and a frame joined. */
  onJoined: () => void;
  onLastStep: (seen: LastStep) => void;
  onMessage: (name: string, message: Fields, isSameApp: boolean) => void;
  /** Steps show or hide in another frame. */
  onShown: () => void;
  onThrottle: (fields: Fields) => void;
  showStep: (
    guideId: string,
    stepId: string,
    reason: string
  ) => Promise<boolean>;
}
/**
 * Pendo can run in several frames of a page. They choose one that shows guides by
 * themselves, and it asks the others to show the guides that only they have.
 */
export const createFrames = (context: Context, actions: FrameActions) => {
  const { apiKey, config, hub, signal, tracer } = context;
  const frameId = tracer.frameId();
  const isTop = window.top === window;
  const frames = new Map<string, Frame>();
  const requests = new Map<string, (isShown: boolean) => void>();
  let leaderId: string | undefined;
  let hasGuides = false;
  let checksVisibility = !isTop;
  let cancelElection: (() => void) | undefined;
  let hasLeft = false;
  const own = () => frames.get(frameId);
  const others = () => [...frames.values()].filter(({ id }) => id !== frameId);
  const share = (action: string, message: Fields = {}) =>
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    line.post({ action: `frames/${action}`, ...message });
  const describeSelf = (): FrameMessage => ({
    action: "frames/receiveFrame",
    frame: { ...own() },
    "pendo-preview": null,
  });
  const isShownIn = (frame: Frame | undefined, stepId: string) =>
    Boolean(fieldsOf(frame?.shown)[stepId]);
  const setShown = (id: string, stepId: string, isShown: boolean) => {
    const frame = frames.get(id);
    if (frame) {
      frame.shown = { ...frame.shown, [stepId]: isShown };
    }
  };
  /** Take over guides of other frames that this one does not have. */
  const merge = () => {
    const known = new Set<string>();
    const found: Fields[] = [];
    for (const { guides } of others()) {
      for (const [id, guide] of Object.entries(guides)) {
        if (!known.has(id)) {
          known.add(id);
          found.push(fieldsOf(structuredClone(guide)));
        }
      }
    }
    actions.onGuides(found);
    actions.onShown();
  };
  const oldest = (list: Frame[]) =>
    list.toSorted(
      (first, second) =>
        (numberOf(first.joinedAt) ?? 0) - (numberOf(second.joinedAt) ?? 0)
    )[0];
  /** The first frame that asked to lead, else the top one, else the oldest one. */
  const headOf = (list: Frame[]) => {
    const forced = list.filter(({ forcedLeader }) => forcedLeader);
    const wanted = forced.length > 0 ? forced : list;
    return wanted.find((frame) => frame.isTop) ?? oldest(wanted);
  };
  /** The apps that should lead, when every frame that names some agrees on them. */
  const wantedKeys = () => {
    const wishes = [...frames.values()]
      .map(({ leaderKey }) => listOf(leaderKey).map(String))
      .filter((keys) => keys.length > 0);
    return new Set(wishes.map((keys) => keys.join(","))).size === 1
      ? (wishes[0] ?? [])
      : [];
  };
  const elect = () => {
    const all = [...frames.values()];
    const preferred = wantedKeys()
      .map((key) => all.filter((frame) => frame.apiKey === key))
      .find((list) => list.length > 0);
    leaderId = headOf(preferred ?? all)?.id;
    merge();
    if (leaderId === frameId) {
      actions.onJoined();
    }
  };
  const electSoon = () => {
    cancelElection?.();
    cancelElection = later(signal, electionRest, elect);
  };
  const add = (value: Value) => {
    const fields = fieldsOf(value);
    const id = textOf(fields.id);
    if (!id || frames.has(id)) {
      return;
    }
    frames.set(id, { ...fields, guides: guidesIn(fields.guides), id });
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    line.post(describeSelf());
    electSoon();
  };
  const join = () => {
    if (hasLeft) {
      return;
    }
    const before = own();
    frames.delete(frameId);
    add({
      agentInstallType: config.text("installType") ?? "native",
      apiKey,
      forcedLeader: config.flag("forcedLeader"),
      guides: {},
      id: frameId,
      isTop,
      joinedAt: Date.now(),
      leaderKey: [config.value("leaderKey") ?? []].flat(),
      visibility: isTop ? "visible" : "unknown",
      ...before,
    });
  };
  const remove = (id: string) => {
    if (!frames.delete(id)) {
      return;
    }
    for (const [name, answer] of requests) {
      if (name.startsWith(`${id}/`)) {
        requests.delete(name);
        answer(false);
      }
    }
    elect();
  };
  const reportShown = (
    guideId: string,
    stepId: string,
    isShown: boolean,
    requestId?: string
  ) => {
    setShown(frameId, stepId, isShown);
    share("receiveGuideStepShownInFrame", {
      frameId,
      guideId,
      isShown,
      stepId,
      ...(requestId && { requestId }),
    });
  };
  type Receiver = (message: Fields, sender: string) => void;
  /** What only other frames can tell. */
  const receivers = new Map<string, Receiver>([
    [
      "receiveGuideStepHiddenInFrame",
      ({ stepId }, sender) => {
        setShown(sender, String(stepId), false);
        actions.onShown();
      },
    ],
    [
      "receiveHideGuides",
      ({ guideIds }) => {
        actions.hideGuides(listOf(guideIds).map(String));
        for (const frame of frames.values()) {
          frame.shown = {};
        }
        actions.onShown();
      },
    ],
    [
      "receiveLastGuideStepSeen",
      ({ lastGuideStepSeen }, sender) => {
        const frame = frames.get(sender);
        const seen: LastStep = { ...fieldsOf(lastGuideStepSeen) };
        if (
          (frame?.apiKey && frame.apiKey !== apiKey) ||
          (frame?.agentInstallType &&
            frame.agentInstallType !== own()?.agentInstallType)
        ) {
          delete seen.visitorId;
        }
        for (const { guides } of frames.values()) {
          noteProgress(guides, seen);
        }
        actions.onLastStep(seen);
      },
    ],
    ["receiveThrottlingState", (message) => actions.onThrottle(message)],
  ]);
  const answerRequest = async ({
    guideId,
    reason,
    requestId,
    stepId,
  }: Fields) => {
    const names = [String(guideId), String(stepId)] as const;
    const isShown = await actions.showStep(...names, textOf(reason) ?? "auto");
    reportShown(...names, isShown, textOf(requestId));
  };
  const receiveShown = ({ isShown, requestId, stepId }: Fields, id: string) => {
    const name = String(requestId);
    const answer = requests.get(name);
    if (isShownIn(frames.get(id), String(stepId)) !== isShown) {
      setShown(id, String(stepId), isShown === true);
      actions.onShown();
    }
    requests.delete(name);
    answer?.(isShown === true);
  };
  const receive = (message: FrameMessage) => {
    const name = message.action.replace("frames/", "");
    const sender = String(message.frameId);
    const frame = frames.get(sender);
    switch (name) {
      case "receiveFrame": {
        add(message.frame);
        break;
      }
      case "removeFrame": {
        remove(sender);
        break;
      }
      case "receiveGuideList": {
        frames.set(sender, {
          ...frame,
          autoOrdering: message.autoOrdering,
          guides: guidesIn(message.guides),
          id: sender,
        });
        hasGuides ||= sender === frameId;
        merge();
        break;
      }
      case "receiveFrameVisibility": {
        if (frame) {
          frame.visibility = message.visibility;
        }
        break;
      }
      case "receiveGuideStepShownInFrame": {
        receiveShown(message, sender);
        break;
      }
      case "showGuideStepInFrame": {
        if (sender === frameId) {
          answerRequest(message);
        }
        break;
      }
      case "receiveHideGuideInFrame": {
        if (sender === frameId) {
          actions.hideStep(String(message.guideId), String(message.stepId));
        }
        break;
      }
      default: {
        if (sender !== frameId) {
          receivers.get(name)?.(message, sender);
          actions.onMessage(name, message, message.apiKey === apiKey);
        }
      }
    }
  };
  const line = openFrameLine({
    context,
    frameId,
    onConnect: join,
    onMessage: receive,
    welcome: describeSelf,
  });
  const leave = () => {
    if (!hasLeft) {
      hasLeft = true;
      line.post({ action: leaveAction, frameId });
      frames.clear();
      line.close();
    }
  };
  const setVisibility = (visibility: Value) => {
    const frame = own();
    if (
      !isText(visibility) ||
      !visibilities.has(visibility) ||
      (frame?.visibility ?? "unknown") === visibility
    ) {
      return;
    }
    if (frame) {
      frame.visibility = visibility;
    }
    share("receiveFrameVisibility", { frameId, visibility });
  };
  /** Frames that have a guide and can show it. */
  const holders = ({ id }: Guide) =>
    others().filter(({ guides }) => guides[id] !== undefined);
  const ask = async (id: string, step: Step, reason: string) => {
    const answer = Promise.withResolvers<boolean>();
    const requestId = requestIdFor(id);
    requests.set(requestId, answer.resolve);
    share("showGuideStepInFrame", {
      frameId: id,
      guideId: step.guide.id,
      reason,
      requestId,
      stepId: step.id,
    });
    return await answer.promise;
  };
  hub.on("appUnloaded", leave);
  hub.on("tabChanged", join);
  // Events that came from another frame carry its ID and are not passed on again.
  hub.on("guideEvent", (guideSeen: TrackedEvent) => {
    if (guideSeen.type === "guideSeen" && guideSeen.frameId === frameId) {
      share("receiveGuideSeen", { frameId, guideSeen });
    }
  });
  signal.addEventListener("abort", leave, { once: true });
  join();
  return {
    /** The badge of a resource center shows in one frame of each app. */
    allowsBadge() {
      const lead = leaderId && frames.get(leaderId);
      return lead && lead.apiKey === apiKey
        ? leaderId === frameId
        : headOf(
            [...frames.values()].filter((frame) => frame.apiKey === apiKey)
          )?.id === frameId;
    },
    /** Tell others about guides when the server or a setting changed them. */
    changeGuides(
      guides: Guide[],
      offers: (guide: Guide) => { center: boolean; launcher: boolean },
      autoOrdering: Value
    ) {
      share("receiveGuideList", {
        autoOrdering: listOf(autoOrdering),
        frameId,
        guides: guides.map((guide) => describeGuide(guide, offers(guide))),
      });
    },
    /** A page in a frame of the same origin knows whether people can see it. */
    checkVisibility() {
      if (!checksVisibility) {
        return;
      }
      let element: Element | null = null;
      try {
        element = window.frameElement;
      } catch {
        // The page around this frame has another origin.
      }
      if (element) {
        setVisibility(isVisible(element) ? "visible" : "hidden");
      } else {
        checksVisibility = false;
      }
    },
    hasGuides: () => hasGuides,
    hidden({ guide, id }: Step) {
      const wasShown = isShownIn(own(), id);
      setShown(frameId, id, false);
      const names = { guideId: guide.id, stepId: id };
      share("receiveGuideStepHiddenInFrame", { frameId, ...names });
      if (wasShown) {
        for (const frame of others()) {
          if (isShownIn(frame, id)) {
            share("receiveHideGuideInFrame", { frameId: frame.id, ...names });
          }
        }
      }
    },
    hideOthers(guideIds: string[] = []) {
      share("receiveHideGuides", { frameId, guideIds });
      for (const frame of frames.values()) {
        frame.shown = {};
      }
    },
    /** Another frame leads. */
    isFollower: () => leaderId !== undefined && leaderId !== frameId,
    isHeldElsewhere: (guide: Guide) => holders(guide).length > 0,
    isLeader: () => leaderId === frameId,
    isShownElsewhere: ({ id }: Step) =>
      others().some((frame) => isShownIn(frame, id)),
    /** Another frame offers the guide to the resource center. */
    offers(guide: Guide) {
      return holders(guide).some(
        (frame) =>
          frame.apiKey === apiKey &&
          frame.visibility !== "hidden" &&
          fieldsOf(frame.guides[guide.id])._shouldBeAddedToResourceCenter ===
            true
      );
    },
    /** The order of guides, starting with those of the apps that lead. */
    ordering(order: Value) {
      const keys = listOf(
        config.value("appAutoOrdering") ??
          [config.value("leaderKey") ?? []].flat()
      );
      const orders = new Map(
        [...frames.values()].map((frame) => [frame.apiKey, frame.autoOrdering])
      );
      return [
        ...new Set([
          ...keys.flatMap((key) => listOf(orders.get(key))),
          ...listOf(order),
        ]),
      ];
    },
    recorded(lastGuideStepSeen: LastStep) {
      share("receiveLastGuideStepSeen", { frameId, lastGuideStepSeen });
      for (const { guides } of frames.values()) {
        noteProgress(guides, lastGuideStepSeen);
      }
    },
    setVisibility,
    share: (name: string, message: Fields) =>
      share(name, { frameId, ...message }),
    /** Ask the other frames one by one, until one of them shows the step. */
    async show(step: Step, reason: string) {
      for (const frame of holders(step.guide)) {
        if (
          frame.visibility !== "hidden" &&
          // Only one frame may show the step, so each has to answer first.
          // oxlint-disable-next-line no-await-in-loop -- See the line above.
          (await ask(frame.id, step, reason))
        ) {
          return true;
        }
      }
      return false;
    },
    shown: ({ guide, id }: Step) => reportShown(guide.id, id, true),
    throttled: (name: ThrottleName, time: number) =>
      share("receiveThrottlingState", { frameId, [name]: time }),
  };
};
export type Frames = ReturnType<typeof createFrames>;
