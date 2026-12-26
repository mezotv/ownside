import { element } from "@ownside/widget/dom";

import type { TaskList } from "./kc-content.js";
import { drawing } from "./kc-drawings.js";
import { viewAll } from "./kc-items.js";
import type { Screen, Stage } from "./kc-stage.js";
import { headerOf, onPress, subtitleOf, titleOf } from "./kc-stage.js";

const shownAtHome = 3;
/** Tasks in the order of the list. Of sequential ones, only the next is open. */
const taskItems = (
  { entries, isSequential }: TaskList,
  shown: TaskList["entries"],
  stage: Stage
) => {
  const next = entries.find(({ isDone }) => !isDone);
  return element(
    "ol",
    { class: "items" },
    ...shown.map((entry, index) => {
      const { id, isDone, name } = entry;
      const number = String(index + 1);
      const button = element(
        "button",
        {
          class: isDone ? "item done" : "item",
          disabled: isSequential && !isDone && id !== next?.id,
          type: "button",
        },
        element(
          "span",
          {
            "aria-label": isDone ? "Done" : null,
            class: isSequential ? "mark round" : "mark",
          },
          isDone ? drawing("check") : null,
          isSequential && !isDone ? number : null
        ),
        element("strong", {}, name)
      );
      onPress(button, () => {
        // A press on text inside a disabled button still arrives here.
        if (!button.disabled) {
          stage.openEntry(entry);
        }
      });
      return element("li", {}, button);
    })
  );
};
export const progressOf = (value: number, max: number) => {
  const progress = document.createElement("progress");
  progress.max = max;
  progress.value = value;
  progress.ariaLabel = "Progress";
  return progress;
};
const taskScreen = (stage: Stage, id: string): Screen => {
  const node = element("section", { class: "screen" });
  const update = () => {
    const tasks = stage.content.taskLists.find((item) => item.id === id);
    if (!tasks) {
      return;
    }
    const { entries, subtitle, title } = tasks;
    const done = entries.filter(({ isDone }) => isDone).length;
    const stats = `${done} done, ${entries.length - done} to do`;
    const name = titleOf(title);
    name.append(element("span", { class: "subtitle" }, stats));
    node.replaceChildren(
      headerOf(stage, name),
      element(
        "div",
        { class: "scroll" },
        subtitleOf(subtitle),
        progressOf(done, entries.length),
        taskItems(tasks, entries, stage)
      )
    );
  };
  update();
  return { kind: "tasks", node, update };
};
/** Draw the next tasks for the home screen. */
export const taskPart = (stage: Stage, viewAllText: string) => {
  const { content, taskList } = stage;
  if (!taskList) {
    return content.taskLists.length === 0
      ? [titleOf("Tasks To Do"), element("p", {}, "Setup using editor")]
      : [];
  }
  const { entries, id, subtitle, title } = taskList;
  const waiting = entries.filter(({ isDone }) => !isDone);
  const shown = waiting.slice(0, shownAtHome);
  return [
    titleOf(title),
    subtitleOf(subtitle),
    progressOf(entries.length - waiting.length, entries.length),
    taskItems(taskList, shown, stage),
    entries.length > shown.length
      ? viewAll(viewAllText, entries.length, () =>
          stage.push(taskScreen(stage, id))
        )
      : null,
  ].filter((part) => part !== null);
};
