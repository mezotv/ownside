import { fieldsOf, numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { blocksText } from "./blocks.js";
import { idOf, rowsOf } from "./data.js";
import type { Services } from "./services.js";
import { button, card, content, heading } from "./ui.js";

/** Number of the action that opens a link. Zero has no action, others start a tour. */
const taskAction = { url: 1 };

export const tasksOf = (checklist: Fields) =>
  rowsOf(checklist.task_groups).flatMap((group) => rowsOf(group.tasks));

const progressOf = (checklist: Fields) => ({
  checklist_progress_id: checklist.checklist_progress_id,
});
const post = (
  { session }: Services,
  checklist: Fields,
  path: string,
  extra = {}
) => {
  void session.read(`/checklists/${idOf(checklist.id)}/${path}`, {
    ...progressOf(checklist),
    ...extra,
  });
};

/** Report that a checklist is visible, as often as Intercom's own view does. */
export const reportChecklist = (
  services: Services,
  checklist: Fields,
  started: boolean
) => {
  const notices = started ? 2 : 1;
  for (let count = 0; count < notices + 2; count += 1) {
    post(services, checklist, "view");
  }
  for (let count = 0; count < notices; count += 1) {
    post(services, checklist, "update_notification_details");
    post(services, checklist, "dismiss_notification");
  }
};

/** Mark a task in the local copy. */
export const markTask = (checklist: Fields, id: string): Fields => ({
  ...checklist,
  task_groups: rowsOf(checklist.task_groups).map((group) => ({
    ...group,
    tasks: rowsOf(group.tasks).map((task) =>
      idOf(task.id) === id ? { ...task, is_complete: true } : task
    ),
  })),
});

export interface TaskHandlers {
  complete: (checklist: Fields, id: string) => void;
  startTour: (id: string) => void;
}

const drawTask = (
  services: Services,
  checklist: Fields,
  task: Fields,
  next: boolean,
  handlers: TaskHandlers
) => {
  const { labels, openLink } = services;
  const id = idOf(task.id);
  const minutes = numberOf(task.estimated_time);
  const run = () => {
    post(services, checklist, "action_click", { checklist_task_id: task.id });
    if (task.action_type === taskAction.url) {
      openLink(
        textOf(task.action_url) ?? "",
        task.open_action_url_in_new_tab !== true
      );
    } else {
      handlers.startTour(idOf(task.action_content_id));
    }
  };
  const node = element(
    "details",
    {},
    element("summary", {}, blocksText(task.title_blocks))
  );
  /** The content of a section appears when the section opens. */
  const fill = () => {
    if (node.children.length === 1) {
      // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
      node.append(...body().filter((child) => child !== null));
    }
  };
  const body = () => [
    content(task.body_blocks),
    minutes
      ? element("p", { class: "powered" }, labels.minutes(minutes))
      : null,
    numberOf(task.action_type)
      ? button(
          textOf(task.custom_action_button_text) ?? labels.open,
          run,
          "primary"
        )
      : null,
    task.can_be_manually_resolved && !task.is_complete
      ? button(labels.completeTask, () => handlers.complete(checklist, id))
      : null,
  ];
  node.addEventListener("toggle", fill);
  if (next) {
    node.open = true;
    fill();
  }
  node.classList.toggle("done", task.is_complete === true);
  return node;
};

/** Draw every checklist. The first task that is not done starts open. */
export const drawTasks = (
  services: Services,
  checklists: readonly Fields[],
  handlers: TaskHandlers
) => {
  const { labels } = services;
  if (!checklists.length) {
    return [element("p", {}, labels.empty)];
  }
  return checklists.map((checklist) => {
    const tasks = tasksOf(checklist);
    const done = tasks.filter((task) => task.is_complete).length;
    const next = tasks.find((task) => !task.is_complete);
    return card(
      heading(blocksText(checklist.title_blocks)),
      content(checklist.subtitle_blocks),
      element("p", {}, labels.checklistProgress(done, tasks.length)),
      element("progress", {
        "aria-label": labels.tasks,
        max: Math.max(tasks.length, 1),
        value: done,
      }),
      ...rowsOf(checklist.task_groups).flatMap((group) => [
        element("strong", {}, textOf(fieldsOf(group).title)),
        ...rowsOf(group.tasks).map((task) => {
          const node = drawTask(
            services,
            checklist,
            task,
            task === next,
            handlers
          );
          // Opening a section reports the task once per drawing.
          let reported = false;
          const view = () => {
            if (node.open && !reported) {
              reported = true;
              post(services, checklist, "view_task", {
                checklist_task_id: task.id,
              });
            }
          };
          node.addEventListener("toggle", view);
          return node;
        }),
      ])
    );
  });
};
