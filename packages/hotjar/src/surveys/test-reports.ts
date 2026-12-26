import { request } from "@ownside/core/request";
import { isFields, listOf, parseFields, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { isAccepted } from "../http.js";
import type { SurveyContext } from "./context.js";
import { testState } from "./test-state.js";

const load = async (signal: AbortSignal, url: string) => {
  const { status, text } = await request({ method: "GET", signal, url });
  return isAccepted(status) ? parseFields(text) : undefined;
};

/** Load the project and the survey of the current task as data. */
export const loadTask = async (
  signal: AbortSignal,
  { hosts }: SurveyContext
) => {
  const projectId = testState.parameter("project_uuid");
  if (!projectId) {
    return;
  }
  const participation = testState.parameter("participation_uuid");
  const query =
    participation && testState.parameter("is_preview") !== "1"
      ? `?participation_short_uuid=${participation}`
      : "";
  const project = await load(
    signal,
    `https://${hosts.insights}/engage/api/v1/public/projects/${projectId}/details${query}`
  );
  if (!project || signal.aborted) {
    return;
  }
  if (!testState.values.task_uuid) {
    testState.update({ task_uuid: project.next_task_uuid });
  }
  const taskId = textOf(testState.values.task_uuid);
  const tasks = listOf(project.tasks).filter(isFields);
  const position = tasks.findIndex(({ task_uuid: uuid }) => uuid === taskId);
  const task = tasks[position];
  if (!task || !taskId) {
    return;
  }
  testState.update({
    is_preview: testState.values.is_preview ?? !participation,
    project_uuid: project.project_uuid,
    response_uuid: task.response_uuid,
  });
  const survey = await load(
    signal,
    `https://${hosts.answers}/api/ask/v1/client/survey-info/${taskId}`
  );
  return survey && !signal.aborted
    ? { count: tasks.length, position, survey, taskId }
    : undefined;
};
export type TestTask = NonNullable<Awaited<ReturnType<typeof loadTask>>>;

type TestEvent =
  | "ut_finished"
  | "ut_started"
  | "ut_task_done"
  | "ut_task_given_up"
  | "ut_task_started";

const sentEvents = () =>
  listOf(testState.values.eventsSent).flatMap((name) => textOf(name) ?? []);

/** Report the progress of a participant. A preview reports nothing. */
export const createTestReports = (
  { hosts, responses }: SurveyContext,
  taskId: string
) => {
  const isPreview = testState.values.is_preview === true;
  const post = async (body: Fields) => {
    const responseId = textOf(testState.values.response_uuid);
    if (!isPreview && responseId) {
      await responses.post(
        `https://${hosts.answers}/api/ask/v2/client/survey/${taskId}/response/${responseId}`,
        body
      );
    }
  };
  return {
    /** Hotjar receives each event once, and the events of a task once for each task. */
    async event(name: TestEvent) {
      const isTask = name.includes("_task_");
      const mark = isTask ? `${name}-${taskId}` : name;
      if (sentEvents().includes(mark)) {
        return;
      }
      testState.update({ eventsSent: [...sentEvents(), mark] });
      const participation = testState.parameter("participation_uuid");
      if (isPreview || !participation) {
        return;
      }
      const reply = await responses.post(
        `https://${hosts.insights}/engage/api/v1/public/participations/${participation}/events_log`,
        { event_type: name, ...(isTask && { metadata: { task_uuid: taskId } }) }
      );
      if (!reply) {
        testState.update({
          eventsSent: sentEvents().filter((item) => item !== mark),
        });
      }
    },
    finish: (times: Fields) =>
      post({ action: "finish_poll_response", ...times }),
    isPreview,
    save: (answers: Fields[], seen: string[]) =>
      post({
        action: "create_or_update_poll_response",
        questions_seen: [...seen],
        response_content: JSON.stringify(
          Object.fromEntries([
            ["version", 4],
            ["answers", answers],
          ])
        ),
      }),
    settled: responses.settled,
  };
};
export type TestReports = ReturnType<typeof createTestReports>;
