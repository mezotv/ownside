import { fieldsOf, numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import type { MessageCard } from "@ownside/widget/chat";

import { idOf, partsOf, rowsOf } from "./data.js";
import { actionKinds } from "./parts.js";
import type { Services } from "./services.js";

/** A second press this soon is a mistake. */
const pause = 2000;

export interface PlanHandlers {
  /** The open conversation. */
  conversation: () => Fields;
  draw: () => void;
  /** Ask the bot about a step. */
  send: (title: string, step: string) => void;
}

const isPlan = (part: Fields) => part.part_type === "generated_plan";
const versionOf = (plan: Fields) => numberOf(plan.updated_at);
const tasksOf = (phase: Fields) => rowsOf(phase.tasks);

/** A list of steps that the bot made for the visitor. */
export const createPlan = (
  { labels, session, signal }: Services,
  { conversation, draw, send }: PlanHandlers
) => {
  /** The newest plan that the service knows. */
  let newest: Fields | undefined;
  let state: "idle" | "loading" | "read" = "idle";
  const pressed = new Map<string, number>();

  const read = async (id: string) => {
    if (state === "loading" || newest) {
      return;
    }
    state = "loading";
    const answer = await session.read("/fin_success/onboarding_plan", {
      conversation_id: id,
    });
    state = "read";
    const plan = fieldsOf(answer?.plan_data);
    if (!signal.aborted) {
      newest = plan.phases ? plan : undefined;
      draw();
    }
  };
  const note = (description: string): MessageCard[] => [
    { description, title: labels.plan },
  ];

  return {
    /** Ask about a step of the plan. */
    act(step: string, label: string) {
      const task = rowsOf(newest?.phases)
        .flatMap(tasksOf)
        .find((item) => idOf(item.id) === step);
      if (Date.now() - (pressed.get(step) ?? 0) < pause) {
        return;
      }
      pressed.set(step, Date.now());
      send(textOf(task?.title) ?? label, step);
    },
    /** Draw the plan of one part. An older plan only says that it is old. */
    cards(part: Fields): MessageCard[] {
      const plan = fieldsOf(part.plan_data);
      if (!isPlan(part)) {
        return [];
      }
      if (!rowsOf(plan.phases).length) {
        return note(labels.planFailed);
      }
      if (!newest) {
        return note(state === "read" ? labels.planFailed : labels.loading);
      }
      if ((versionOf(plan) ?? Infinity) < (versionOf(newest) ?? 0)) {
        return note(labels.planOld);
      }
      return rowsOf(newest.phases).map((phase) => {
        const tasks = tasksOf(phase);
        const done = tasks.filter((task) => task.done).length;
        return {
          actions: tasks.map((task) => ({
            id: `${actionKinds.step}:${idOf(task.id)}`,
            label: `${task.done ? "✓ " : ""}${textOf(task.title) ?? ""}`,
          })),
          description: labels.planProgress(done, tasks.length),
          title: textOf(phase.name) ?? labels.plan,
        };
      });
    },
    /** Read the plan again when a conversation with one opens. */
    open() {
      const chat = conversation();
      if (partsOf(chat).some(isPlan)) {
        void read(idOf(chat.id));
      }
    },
  };
};
